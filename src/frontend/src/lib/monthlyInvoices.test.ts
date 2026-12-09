// Run: npx tsx src/lib/monthlyInvoices.test.ts
import type { Invoice } from "../types";
import {
  consolidatedPrintHtml,
  invoiceYears,
  invoicesInMonth,
  totalsOf,
} from "./monthlyInvoices";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) {
    fail++;
    console.error(
      `FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`,
    );
  } else console.log(`ok   ${name}`);
};
const inv = (invNo: string, invoiceDate: string, o: Partial<Invoice> = {}) =>
  ({
    id: invNo,
    invNo,
    invoiceDate,
    subtotal: 100,
    cgstAmt: 9,
    sgstAmt: 9,
    igstAmt: 0,
    totalAmount: 118,
    ...o,
  }) as unknown as Invoice;

const all = [
  inv("INV-10", "2026-03-05"),
  inv("INV-2", "2026-03-05"),
  inv("INV-3", "2026-03-31"),
  inv("INV-4", "2026-04-01"),
  inv("INV-5", "2026-02-28"),
  inv("PF-1", "2026-03-10", { invoiceType: "proforma" }),
  inv("IGST-1", "2026-03-12", { cgstAmt: 0, sgstAmt: 0, igstAmt: 18 }),
];
eq(
  "month boundaries exact; proforma excluded; same-day sorted naturally",
  invoicesInMonth(all, 2026, 3).map((i) => i.invNo),
  ["INV-2", "INV-10", "IGST-1", "INV-3"],
);
eq("empty month", invoicesInMonth(all, 2026, 7), []);
eq(
  "totals sum taxable, CGST+SGST+IGST, total",
  totalsOf(invoicesInMonth(all, 2026, 3)),
  { taxable: 400, gst: 72, total: 472 },
);
eq("totals of nothing", totalsOf([]), { taxable: 0, gst: 0, total: 0 });
eq(
  "years: invoice years + current, newest first",
  invoiceYears(all, 2027),
  [2027, 2026],
);
const html = consolidatedPrintHtml(["<p>A</p>", "<p>B</p>", "<p>C</p>"], "t");
eq(
  "one section per invoice, in order",
  html.match(/<section class="inv">/g)?.length,
  3,
);
eq(
  "order preserved",
  html.indexOf("<p>A</p>") < html.indexOf("<p>B</p>") &&
    html.indexOf("<p>B</p>") < html.indexOf("<p>C</p>"),
  true,
);
eq(
  "page break between invoices, none after the last",
  html.includes(".inv{break-after:page") &&
    html.includes(".inv:last-child{break-after:auto"),
  true,
);
eq("original markup untouched", html.includes("<p>B</p></section>"), true);
if (fail) process.exit(1);
console.log("all passed");
