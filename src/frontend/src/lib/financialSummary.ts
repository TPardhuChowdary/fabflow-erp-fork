import type { Invoice } from "../types";
import { todayIST } from "./businessDate";
import {
  type Money,
  allocateInvoice,
  invoiceMetrics,
  isOpenInvoice,
  isOverdueInvoice,
  isTaxInvoice,
  overdueDays,
  paymentStatus,
  sumMoney,
} from "./invoiceFinancials";

// Organisation-wide / period / customer / project / status money, for the AI Agent. It is a
// reader over lib/invoiceFinancials.ts - every figure comes from invoiceMetrics / allocateInvoice /
// sumMoney, so the Agent, Dashboard, Ledger, Project Details and Export Engine cannot disagree.
//
// Definitions (identical to the rest of the app):
//   taxable = revenue excluding GST | gst | gross = invoice value | paid = received | outstanding = gross - paid (GST included)
//   Only tax invoices count; a proforma is listed separately and is never revenue or a receivable.
//   A date range filters on the invoice date (the IST business date). Overdue is measured today (IST),
//   inside the same filter: an open tax invoice whose due date has passed.

export type Period =
  | "all"
  | "this_month"
  | "last_month"
  | "this_year"
  | "last_year"
  | "this_fy"
  | "last_fy";
export type GroupBy = "none" | "customer" | "project" | "month" | "status";
/** Open invoices split by how much is paid; settled ones are Paid; a zero-value invoice owes nothing (NoBalance). */
export type StatusKey = "Unpaid" | "PartiallyPaid" | "Paid" | "NoBalance";
const STATUS_ORDER: StatusKey[] = [
  "Unpaid",
  "PartiallyPaid",
  "Paid",
  "NoBalance",
];

export interface DateRange {
  from?: string;
  to?: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y: number, m: number) =>
  new Date(Date.UTC(y, m, 0)).getUTCDate();
const monthRange = (y: number, m: number): DateRange => ({
  from: ymd(y, m, 1),
  to: ymd(y, m, lastDay(y, m)),
});

/** A named period as an inclusive IST date range. India's fiscal year runs 1 April - 31 March. */
export function periodRange(
  period: Period,
  today: string = todayIST(),
): DateRange {
  const [y, m] = today.split("-").map(Number);
  const fyStart = m >= 4 ? y : y - 1;
  switch (period) {
    case "this_month":
      return monthRange(y, m);
    case "last_month":
      return m === 1 ? monthRange(y - 1, 12) : monthRange(y, m - 1);
    case "this_year":
      return { from: ymd(y, 1, 1), to: ymd(y, 12, 31) };
    case "last_year":
      return { from: ymd(y - 1, 1, 1), to: ymd(y - 1, 12, 31) };
    case "this_fy":
      return { from: ymd(fyStart, 4, 1), to: ymd(fyStart + 1, 3, 31) };
    case "last_fy":
      return { from: ymd(fyStart - 1, 4, 1), to: ymd(fyStart, 3, 31) };
    default:
      return {};
  }
}

export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  // Date.parse rolls 2026-02-30 over to 2 March, so the value must survive a round trip
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}

const inRange = (inv: Invoice, r: DateRange) => {
  if (!r.from && !r.to) return true;
  const d = (inv.invoiceDate ?? "").slice(0, 10);
  if (!d) return false; // undated invoices cannot be placed in a period (counted in `undatedExcluded`)
  return (!r.from || d >= r.from) && (!r.to || d <= r.to);
};

/** Which bucket an invoice's money falls in, from the money itself (never a stored status). */
export const statusKey = (inv: Invoice): StatusKey => {
  const st = paymentStatus(inv.totalAmount, inv.paidAmount);
  if (isOpenInvoice(inv))
    return st === "PartiallyPaid" ? "PartiallyPaid" : "Unpaid";
  return st === "Paid" ? "Paid" : "NoBalance";
};

export interface Scope extends DateRange {
  customerId?: string;
  /** Only this project's share of each invoice (see allocateInvoice). */
  projectId?: string;
}

export interface GroupRow extends Money {
  key: string;
  invoices: number;
}
export interface FinancialSummary {
  range: DateRange;
  asOf: string;
  /** Tax invoices counted in `totals`. */
  invoicesCounted: number;
  /** Proforma invoices in the same scope: shown, never included in any figure. */
  proformaExcluded: { count: number; gross: number };
  /** Invoices dropped only because a date range was asked for and they have no invoice date. */
  undatedExcluded: number;
  totals: Money;
  byStatus: Record<StatusKey, Money & { invoices: number }>;
  overdue: { invoices: number; outstanding: number };
  groups?: {
    by: GroupBy;
    rows: GroupRow[];
    /** The rest, when the list was cut to topN: rows + others always add up to the totals. */
    others?: GroupRow;
    groupCount: number;
  };
}

export interface SummaryOptions extends Scope {
  groupBy?: GroupBy;
  /** Money field to rank customers/projects by (default outstanding). */
  sortBy?: keyof Money;
  topN?: number;
  today?: string;
}

interface Row {
  inv: Invoice;
  m: Money;
}

/** The invoices in scope as (invoice, money-that-counts) pairs. Proforma never appears. */
function scopedRows(all: Invoice[], o: Scope) {
  const base = all.filter(
    (i) => !o.customerId || i.customerId === o.customerId,
  );
  const dated = base.filter((i) => inRange(i, o));
  const undatedExcluded = base.length - dated.length;
  const proforma = dated.filter((i) => !isTaxInvoice(i));
  const rows: Row[] = dated.filter(isTaxInvoice).flatMap((inv) => {
    if (!o.projectId) return [{ inv, m: invoiceMetrics(inv) }];
    const share = allocateInvoice(inv).get(o.projectId);
    return share ? [{ inv, m: share }] : [];
  });
  return { rows, proforma, undatedExcluded };
}

export function summariseInvoices(
  all: Invoice[],
  o: SummaryOptions = {},
): FinancialSummary {
  const today = o.today ?? todayIST();
  const { rows, proforma, undatedExcluded } = scopedRows(all, o);

  const byStatus = Object.fromEntries(
    STATUS_ORDER.map((k) => {
      const mine = rows.filter((r) => statusKey(r.inv) === k);
      return [k, { ...sumMoney(mine.map((r) => r.m)), invoices: mine.length }];
    }),
  ) as FinancialSummary["byStatus"];
  const late = rows.filter((r) => isOverdueInvoice(r.inv, today));

  const out: FinancialSummary = {
    range: { from: o.from, to: o.to },
    asOf: today,
    invoicesCounted: rows.length,
    proformaExcluded: {
      count: proforma.length,
      gross: sumMoney(proforma.map(invoiceMetrics)).gross,
    },
    undatedExcluded,
    totals: sumMoney(rows.map((r) => r.m)),
    byStatus,
    overdue: {
      invoices: late.length,
      outstanding: sumMoney(late.map((r) => r.m)).outstanding,
    },
  };
  if (o.groupBy && o.groupBy !== "none") out.groups = group(rows, o);
  return out;
}

function group(
  rows: Row[],
  o: SummaryOptions,
): NonNullable<FinancialSummary["groups"]> {
  const by = o.groupBy as GroupBy;
  const acc = new Map<string, { ms: Money[]; ids: Set<string> }>();
  const add = (key: string, inv: Invoice, m: Money) => {
    const a = acc.get(key) ?? { ms: [], ids: new Set<string>() };
    a.ms.push(m);
    a.ids.add(inv.id);
    acc.set(key, a);
  };
  for (const { inv, m } of rows) {
    if (by === "customer") add(inv.customerId, inv, m);
    else if (by === "month")
      add((inv.invoiceDate ?? "").slice(0, 7) || "undated", inv, m);
    else if (by === "status") add(statusKey(inv), inv, m);
    else if (o.projectId) add(o.projectId, inv, m);
    else for (const [k, share] of allocateInvoice(inv)) add(k, inv, share); // project (UNALLOCATED = no project)
  }
  let list: GroupRow[] = [...acc].map(([key, a]) => ({
    key,
    invoices: a.ids.size,
    ...sumMoney(a.ms),
  }));

  const sortBy = o.sortBy ?? "outstanding";
  if (by === "month") list.sort((a, b) => (a.key < b.key ? -1 : 1));
  else if (by === "status")
    list.sort(
      (a, b) =>
        STATUS_ORDER.indexOf(a.key as StatusKey) -
        STATUS_ORDER.indexOf(b.key as StatusKey),
    );
  else list.sort((a, b) => b[sortBy] - a[sortBy] || (a.key < b.key ? -1 : 1));

  const groupCount = list.length;
  const cap =
    by === "status"
      ? 4
      : Math.min(Math.max(o.topN ?? (by === "month" ? 60 : 10), 1), 60);
  let others: GroupRow | undefined;
  if (list.length > cap) {
    const rest = list.slice(cap);
    const ids = new Set<string>();
    for (const g of rest) for (const id of acc.get(g.key)!.ids) ids.add(id);
    others = { key: "others", invoices: ids.size, ...sumMoney(rest) };
    list = list.slice(0, cap);
  }
  return { by, rows: list, others, groupCount };
}

// ---- invoice lists -------------------------------------------------------------------------

// A row is ~270 characters as JSON; the Agent truncates a tool result at 20,000 characters (broken JSON), so 50 rows stays safely under it.
export const MAX_LIST_ROWS = 50;

export type ListStatus =
  | "open"
  | "unpaid"
  | "partially_paid"
  | "paid"
  | "overdue";

export interface InvoiceListRow {
  id: string;
  invNo: string;
  customerId: string;
  invoiceDate: string;
  dueDate: string;
  status: Invoice["status"];
  overdue: boolean;
  daysOverdue: number;
  gross: number;
  paid: number;
  outstanding: number;
}
export interface InvoiceList {
  matched: number;
  rows: InvoiceListRow[];
  /** Sum of every matched invoice (not only the rows shown). */
  totals: Money;
}

const LIST_MATCH: Record<ListStatus, (i: Invoice, today: string) => boolean> = {
  open: (i) => isOpenInvoice(i),
  unpaid: (i) => statusKey(i) === "Unpaid",
  partially_paid: (i) => statusKey(i) === "PartiallyPaid",
  paid: (i) => statusKey(i) === "Paid",
  overdue: (i, today) => isOverdueInvoice(i, today),
};

export function listInvoices(
  all: Invoice[],
  o: Scope & { status: ListStatus; limit?: number; today?: string },
): InvoiceList {
  const today = o.today ?? todayIST();
  const match = LIST_MATCH[o.status];
  const hit = scopedRows(all, o).rows.filter((r) => match(r.inv, today));
  // overdue first by how late, then by what is still owed; settled ones newest first
  hit.sort((a, b) =>
    o.status === "paid"
      ? (b.inv.invoiceDate ?? "").localeCompare(a.inv.invoiceDate ?? "") ||
        (a.inv.invNo < b.inv.invNo ? -1 : 1)
      : overdueDays(b.inv, today) - overdueDays(a.inv, today) ||
        b.m.outstanding - a.m.outstanding ||
        (a.inv.invNo < b.inv.invNo ? -1 : 1),
  );
  const limit = Math.min(Math.max(o.limit ?? 25, 1), MAX_LIST_ROWS);
  return {
    matched: hit.length,
    totals: sumMoney(hit.map((r) => r.m)),
    rows: hit.slice(0, limit).map(({ inv, m }) => ({
      id: inv.id,
      invNo: inv.invNo,
      customerId: inv.customerId,
      invoiceDate: inv.invoiceDate ?? "",
      dueDate: inv.dueDate ?? "",
      status: paymentStatus(inv.totalAmount, inv.paidAmount),
      overdue: isOverdueInvoice(inv, today),
      daysOverdue: overdueDays(inv, today),
      gross: m.gross,
      paid: m.paid,
      outstanding: m.outstanding,
    })),
  };
}
