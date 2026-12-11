// Run: npx tsx src/lib/pluralLabels.test.ts
// "1 invoices" regression: every count label below must handle exactly one.
import { readFileSync } from "node:fs";
import { join } from "node:path";

let fail = 0;
const src = new URL("..", import.meta.url).pathname;
const read = (f: string) => readFileSync(join(src, f), "utf8");
const check = (name: string, ok: boolean) => {
  if (!ok) fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
};

// [file, the old fixed-plural text that must be gone, the singular-aware fix that must be there]
const labels: [string, string, string][] = [
  [
    "pages/Invoices.tsx",
    "} invoices\n",
    'invoice{(invoices || []).length !== 1 ? "s" : ""}',
  ],
  [
    "pages/Quotations.tsx",
    "} quotations\n",
    'quotation{(quotations || []).length !== 1 ? "s" : ""}',
  ],
  [
    "pages/PurchaseOrders.tsx",
    "} customer POs",
    'customer PO{sorted.length !== 1 ? "s" : ""}',
  ],
  [
    "pages/Payments.tsx",
    "} payments recorded",
    'payment{payments.length !== 1 ? "s" : ""} recorded',
  ],
  [
    "pages/Customers.tsx",
    "} registered customers",
    'registered customer{customers.length !== 1 ? "s" : ""}',
  ],
  [
    "pages/ScrapManagement.tsx",
    "} records",
    'record{scrapRecords.length !== 1 ? "s" : ""}',
  ],
  [
    "pages/MonthlyInvoiceExport.tsx",
    "{rows.length} invoices",
    'invoice{rows.length !== 1 ? "s" : ""}',
  ],
  [
    "pages/MonthlyInvoiceExport.tsx",
    "${parts.length} invoices combined",
    'invoice${parts.length === 1 ? "" : "s"} combined',
  ],
  [
    "components/InvoiceReferences.tsx",
    "} lines`",
    'line${po.items.length === 1 ? "" : "s"}',
  ],
  [
    "pages/ExportEngine.tsx",
    "|| 0} items</td>",
    'item${q.lineItems?.length === 1 ? "" : "s"}</td>',
  ],
];
const squash = (t: string) => t.replace(/\s+/g, "");
for (const [file, old, fixed] of labels) {
  check(
    `${file}: "${fixed.slice(0, 38)}…" present`,
    squash(read(file)).includes(squash(fixed)),
  );
  check(
    `${file}: fixed-plural "${old.trim().slice(0, 26)}" gone`,
    !read(file).includes(old),
  );
}
// Petty cash header was reformatted onto two lines
check(
  "pages/PettyExpenses.tsx: record count handles one",
  /\} record\s*\{\(pettyExpenses \|\| \[\]\)\.length !== 1 \? "s" : ""\}/.test(
    read("pages/PettyExpenses.tsx"),
  ),
);

if (fail) process.exit(1);
console.log("all passed");
