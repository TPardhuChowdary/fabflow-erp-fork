import type { Invoice, InvoiceStatus } from "../types";
import { todayIST } from "./businessDate";

// ONE place for invoice money. Every screen, export and agent answer that
// reports revenue, GST, receivables or a project's share of them goes through
// here, so they cannot disagree.
//
// The five metrics (rupees), straight from the stored invoice — no tax is
// recomputed and no payment is touched:
//   taxable      revenue excluding GST         invoice.subtotal
//   gst          GST                           gross - taxable
//   gross        invoice value including GST   invoice.totalAmount
//   paid         payments received             invoice.paidAmount (the database keeps it equal to SUM(payments))
//   outstanding  receivable, GST included      gross - paid
//
// Which metric where:  project profitability -> taxable   |   receivables / what a
// customer owes -> outstanding (GST included)   |   cash received -> paid.
// Proforma invoices are not a confirmed sale: never revenue, never a receivable.
//
// A multi-project invoice is split across its projects by line value (ex-GST):
//   - a line belongs to its own project; a line with none belongs to the
//     invoice's header project; with neither it is UNALLOCATED.
//   - all five metrics are split in whole paise (largest remainder), and paid is
//     split pro-rata to each project's gross. So projects + UNALLOCATED always
//     add up to the invoice exactly: nothing lost, nothing counted twice.
//   - ties on a leftover paisa go to the lower project id, UNALLOCATED last, so the
//     result never depends on the order of the lines.

export interface Money {
  taxable: number;
  gst: number;
  gross: number;
  paid: number;
  outstanding: number;
}

/** Key for the part of an invoice no project owns (no line project and no header project). */
export const UNALLOCATED = "";

export const isTaxInvoice = (inv: Pick<Invoice, "invoiceType">) =>
  (inv.invoiceType ?? "tax") !== "proforma";

const paise = (rupees: number) => Math.round((rupees || 0) * 100);
const rupees = (p: number) => p / 100;
const FIELDS = ["taxable", "gst", "gross", "paid", "outstanding"] as const;

/** Payment status is derived from the money, never chosen by hand. The same rule as
 *  public.invoice_payment_status() in the database (2-decimal comparison):
 *  nothing received -> Unpaid; received >= total -> Paid; otherwise PartiallyPaid.
 *  A zero-value invoice with no payment stays Unpaid but is never "open" (nothing outstanding).
 *  "Overdue" is not a payment status - see isOverdueInvoice. */
// ponytail: float paise rounding (the module's one convention); it can differ from the
// database's numeric rounding only at an exact half-paisa, which 2-decimal stored amounts cannot hold.
export function paymentStatus(total: number, paid: number): InvoiceStatus {
  const p = paise(paid);
  if (p <= 0) return "Unpaid";
  return p >= paise(total) ? "Paid" : "PartiallyPaid";
}

/** A receivable: a confirmed (tax) invoice with money still to collect. Proforma is never open. */
export const isOpenInvoice = (inv: Invoice) =>
  isTaxInvoice(inv) && invoiceMetrics(inv).outstanding > 0;

/** Open AND past its due date, on the IST calendar (the due date itself is not overdue). */
export const isOverdueInvoice = (inv: Invoice, today: string = todayIST()) =>
  isOpenInvoice(inv) && !!inv.dueDate && inv.dueDate.slice(0, 10) < today;

/** Whole calendar days past the due date (0 unless overdue). Date parts only, so no clock or time zone creeps in. */
export function overdueDays(inv: Invoice, today: string = todayIST()): number {
  if (!isOverdueInvoice(inv, today)) return 0;
  const day = (d: string) => Date.parse(`${d.slice(0, 10)}T00:00:00Z`);
  return Math.round((day(today) - day(inv.dueDate)) / 86_400_000);
}

/** Exact sum of money amounts (in paise, so no float drift). */
export function sumMoney(list: Money[]): Money {
  const t = { taxable: 0, gst: 0, gross: 0, paid: 0, outstanding: 0 };
  for (const m of list) for (const f of FIELDS) t[f] += paise(m[f]);
  return Object.fromEntries(
    FIELDS.map((f) => [f, rupees(t[f])]),
  ) as unknown as Money;
}

/** The whole invoice, unsplit. */
export function invoiceMetrics(inv: Invoice): Money {
  const lines = (inv.lineItems ?? []).reduce(
    (a, li) => a + (li.amount ?? 0),
    0,
  );
  const taxable = paise(inv.subtotal) > 0 ? inv.subtotal : lines; // legacy rows without a subtotal
  return {
    taxable: rupees(paise(taxable)),
    gst: rupees(paise(inv.totalAmount) - paise(taxable)),
    gross: rupees(paise(inv.totalAmount)),
    paid: rupees(paise(inv.paidAmount)),
    outstanding: rupees(paise(inv.totalAmount) - paise(inv.paidAmount)),
  };
}

// Largest-remainder split of `total` paise over integer weights (negative
// weights allowed: a discount line). BigInt keeps it exact for any invoice size.
function split(
  total: number,
  weights: [string, number][],
): Map<string, number> {
  const out = new Map(weights.map(([k]) => [k, 0]));
  const sum = weights.reduce((a, [, w]) => a + w, 0);
  if (total === 0 || !(sum > 0)) return out;
  const sign = total < 0 ? -1 : 1;
  const t = BigInt(Math.abs(total));
  const d = BigInt(sum);
  const parts = weights.map(([key, w]) => {
    const n = t * BigInt(w);
    let whole = n / d;
    let rem = n % d;
    if (rem < BigInt(0)) {
      whole -= BigInt(1); // floor, so the leftovers below are always >= 0
      rem += d;
    }
    return { key, whole: Number(whole), rem };
  });
  const left = Math.abs(total) - parts.reduce((a, p) => a + p.whole, 0);
  parts.sort((a, b) =>
    a.rem !== b.rem
      ? a.rem > b.rem
        ? -1
        : 1
      : a.key === b.key
        ? 0
        : a.key === UNALLOCATED
          ? 1
          : b.key === UNALLOCATED || a.key < b.key
            ? -1
            : 1,
  );
  parts.forEach((p, i) =>
    out.set(p.key, sign * (p.whole + (i < left ? 1 : 0))),
  );
  return out;
}

/** How one invoice divides between projects (and UNALLOCATED). Keys with no line and no header are absent. */
export function allocateInvoice(inv: Invoice): Map<string, Money> {
  const m = invoiceMetrics(inv);
  const byKey = new Map<string, number>();
  for (const li of inv.lineItems ?? []) {
    const key = li.projectId || inv.projectId || UNALLOCATED;
    byKey.set(key, (byKey.get(key) ?? 0) + paise(li.amount));
  }
  let weights = [...byKey];
  if (!(weights.reduce((a, [, w]) => a + w, 0) > 0))
    weights = [[inv.projectId || UNALLOCATED, 1]]; // no usable line values: the header decides

  const taxable = split(paise(m.taxable), weights);
  const gst = split(paise(m.gst), weights);
  const gross = new Map(
    weights.map(([k]) => [k, taxable.get(k)! + gst.get(k)!]),
  );
  const grossWeights = weights.map(
    ([k]) => [k, gross.get(k)!] as [string, number],
  );
  const paid = split(
    paise(m.paid),
    grossWeights.reduce((a, [, w]) => a + w, 0) > 0 ? grossWeights : weights,
  );
  return new Map(
    weights.map(([k]) => [
      k,
      {
        taxable: rupees(taxable.get(k)!),
        gst: rupees(gst.get(k)!),
        gross: rupees(gross.get(k)!),
        paid: rupees(paid.get(k)!),
        outstanding: rupees(gross.get(k)! - paid.get(k)!),
      },
    ]),
  );
}

/** One project's share of one invoice; undefined when the invoice gives it none. */
export const projectShare = (
  inv: Invoice,
  projectId: string,
): Money | undefined => allocateInvoice(inv).get(projectId);

export interface ProjectFinancials {
  /** Sum of the shares below. */
  totals: Money;
  /** Counted invoices: tax (non-proforma) invoices that carry a share of this project. */
  invoices: { invoice: Invoice; share: Money }[];
}

/** One project's money from any list of invoices. */
export function projectFinancials(
  invoices: Invoice[],
  projectId: string,
): ProjectFinancials {
  const rows = invoices.filter(isTaxInvoice).flatMap((invoice) => {
    const share = projectShare(invoice, projectId);
    return share ? [{ invoice, share }] : [];
  });
  return { totals: sumMoney(rows.map((r) => r.share)), invoices: rows };
}

/** Whole-invoice totals of any list of invoices (a customer, an order, everything): tax invoices only. */
export const invoiceTotals = (invoices: Invoice[]): Money =>
  sumMoney(invoices.filter(isTaxInvoice).map(invoiceMetrics));
