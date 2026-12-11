// Run: npx tsx src/lib/amountInWords.test.tsx
// Regression for "TWo Lakh" / "ELeven" / "ZEro": ONE implementation for every document.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import type { CompanyPO, Customer, Invoice, Quotation } from "../types";
import { amountInWords } from "./amountInWords";
import {
  CompanyPODocContent,
  InvoiceDocContent,
  QuotationDocContent,
} from "./documentRenderers";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = got === want;
  if (!ok) {
    fail++;
    console.error(`FAIL ${name}\n  got  ${got}\n  want ${want}`);
  } else console.log(`ok   ${name}`);
};

// ---- the function: Indian grouping, Title Case words, paise
const table: [number, string][] = [
  [0, "Zero Only"],
  [1, "One Only"],
  [11, "Eleven Only"],
  [19, "Nineteen Only"],
  [20, "Twenty Only"],
  [21, "Twenty One Only"],
  [100, "One Hundred Only"],
  [105, "One Hundred Five Only"],
  [1000, "One Thousand Only"],
  [15000, "Fifteen Thousand Only"],
  [100000, "One Lakh Only"],
  [200000, "Two Lakh Only"],
  [643974, "Six Lakh Forty Three Thousand Nine Hundred Seventy Four Only"],
  [1394750, "Thirteen Lakh Ninety Four Thousand Seven Hundred Fifty Only"],
  [10000000, "One Crore Only"],
  [
    123456789,
    "Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine Only",
  ],
  [0.5, "Zero and Fifty Paise Only"],
  [17346.05, "Seventeen Thousand Three Hundred Forty Six and Five Paise Only"],
  [1.999, "Two Only"], // paise carry into rupees, never "One and One Hundred Paise"
  [Number.NaN, "Zero Only"], // never recurse forever
];
for (const [n, want] of table)
  eq(`amountInWords(${n})`, amountInWords(n), want);
eq(
  "no letter is ever upper-case inside a word",
  /[A-Z]{2}|[a-z][A-Z]/.test(table.map(([n]) => amountInWords(n)).join(" ")),
  false,
);

// ---- the real document renderers use it (invoice, quotation, company PO)
const customer = { id: "c1", name: "Acme", address: "A" } as Customer;
const invoice = {
  id: "i1",
  invNo: "INV-X",
  invoiceDate: "2026-12-01",
  lineItems: [],
  totalAmount: 200000,
} as unknown as Invoice;
const inv = renderToStaticMarkup(
  <InvoiceDocContent
    id="t"
    invoice={invoice}
    customer={customer}
    settings={{}}
  />,
);
eq("invoice prints 'Two Lakh Only'", inv.includes("Two Lakh Only"), true);
eq("invoice never prints 'TWo'", inv.includes("TWo"), false);
const quotation = {
  id: "q1",
  quotationNumber: "QT-1",
  lineItems: [{ desc: "x", qty: 1, rate: 11, amount: 11 }],
  subtotal: 11,
} as unknown as Quotation;
const qt = renderToStaticMarkup(
  <QuotationDocContent
    id="t"
    quotation={quotation}
    customer={customer}
    settings={{}}
  />,
);
eq("quotation prints 'Eleven Only'", qt.includes("Eleven Only"), true);
eq("quotation never prints 'ELeven'", qt.includes("ELeven"), false);
const po = {
  id: "p1",
  poNumber: "PO-1",
  lineItems: [],
  grandTotal: 643974,
} as unknown as CompanyPO;
const cpo = renderToStaticMarkup(
  <CompanyPODocContent id="t" po={po} settings={{}} />,
);
eq(
  "company PO prints 'Six Lakh …'",
  cpo.includes("Six Lakh Forty Three Thousand Nine Hundred Seventy Four Only"),
  true,
);
eq("company PO never prints 'SIx'", cpo.includes("SIx"), false);

// ---- no second copy can come back: every document imports the shared one
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    return statSync(p).isDirectory()
      ? walk(p)
      : /\.(ts|tsx)$/.test(f)
        ? [p]
        : [];
  });
const src = new URL("..", import.meta.url).pathname;
const copies = walk(src).filter(
  (f) =>
    !f.endsWith("amountInWords.ts") &&
    !f.endsWith("amountInWords.test.tsx") &&
    /function (amountToWords|toWords)\b/.test(readFileSync(f, "utf8")),
);
eq("no file defines its own amountToWords/toWords", copies.join(","), "");
for (const f of [
  "lib/documentRenderers.tsx",
  "components/InvoicePrintView.tsx",
  "components/QuotationPrintView.tsx",
  "components/CompanyPOPrintView.tsx",
])
  eq(
    `${f} uses the shared function`,
    /import \{ amountInWords \} from "\.{1,2}\/(lib\/)?amountInWords";/.test(
      readFileSync(join(src, f), "utf8"),
    ),
    true,
  );

if (fail) process.exit(1);
console.log("all passed");
