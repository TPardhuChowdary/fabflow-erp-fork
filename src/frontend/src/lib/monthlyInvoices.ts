import type { Invoice } from "../types";

// Month listing + totals + the single combined print document for the
// Monthly Invoice Export page. Pure, so it can be checked without a browser.

/** Tax invoices dated in the given month (month is 1–12). Proformas are not
 * supplies, so they stay out of GST totals and the export. */
export function invoicesInMonth(
  invoices: Invoice[],
  year: number,
  month: number,
): Invoice[] {
  const prefix = `${year}-${String(month).padStart(2, "0")}-`;
  return invoices
    .filter(
      (i) =>
        i.invoiceType !== "proforma" &&
        (i.invoiceDate ?? "").startsWith(prefix),
    )
    .sort(
      (a, b) =>
        (a.invoiceDate ?? "").localeCompare(b.invoiceDate ?? "") ||
        (a.invNo ?? "").localeCompare(b.invNo ?? "", undefined, {
          numeric: true,
        }),
    );
}

export const invoiceGst = (i: Invoice): number =>
  (i.cgstAmt ?? 0) + (i.sgstAmt ?? 0) + (i.igstAmt ?? 0);

export function totalsOf(invoices: Invoice[]) {
  return invoices.reduce(
    (t, i) => ({
      taxable: t.taxable + (i.subtotal ?? 0),
      gst: t.gst + invoiceGst(i),
      total: t.total + (i.totalAmount ?? 0),
    }),
    { taxable: 0, gst: 0, total: 0 },
  );
}

/** Years worth offering: every year that has an invoice, plus this one. */
export function invoiceYears(invoices: Invoice[], thisYear: number): number[] {
  const ys = new Set<number>([thisYear]);
  for (const i of invoices) {
    const y = Number((i.invoiceDate ?? "").slice(0, 4));
    if (y > 1990 && y < 3000) ys.add(y);
  }
  return [...ys].sort((a, b) => b - a);
}

/** One print document: each invoice's own rendered markup, one per page. */
export function consolidatedPrintHtml(parts: string[], title: string): string {
  const pages = parts
    .map((p) => `<section class="inv">${p}</section>`)
    .join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title><style>
body{font-family:Arial,sans-serif;color:#000;background:#fff;margin:0;padding:20px}
table{border-collapse:collapse;width:100%}
img{max-width:100%;height:auto}
.inv{break-after:page;page-break-after:always}
.inv:last-child{break-after:auto;page-break-after:auto}
@page{size:A4;margin:15mm}
@media print{body{padding:0}}
</style></head><body>${pages}</body></html>`;
}
