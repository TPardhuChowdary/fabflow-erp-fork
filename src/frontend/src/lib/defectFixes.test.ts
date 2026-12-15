// Run: npx tsx src/lib/defectFixes.test.ts
// Regression for three small, separate defects:
//  F1  Export Engine said "8 of 7 selected" (the default picks included a section this view does not offer)
//  F2  Export Engine: clicking the checkbox square toggled twice (net: nothing)
//  F3  Dashboard "Pending Invoices" ignored outstanding invoices whose stored status was stale
import { readFileSync } from "node:fs";
import type { Invoice } from "../types";
import { invoiceMetrics, isTaxInvoice } from "./invoiceFinancials";

let fail = 0;
const check = (name: string, ok: boolean) => {
  if (!ok) fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
};
const src = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");

// ---- F3: the rule the Dashboard now uses, on real-shaped invoices
const inv = (o: Partial<Invoice>) =>
  ({
    invoiceType: "tax",
    status: "Unpaid",
    subtotal: 1000,
    totalAmount: 1180,
    paidAmount: 0,
    lineItems: [],
    ...o,
  }) as unknown as Invoice;
const pending = (list: Invoice[]) =>
  list.filter((i) => isTaxInvoice(i) && invoiceMetrics(i).outstanding > 0)
    .length;

check("F3 unpaid tax invoice counts", pending([inv({})]) === 1);
check(
  "F3 stale PartiallyPaid with nothing received still counts (INV-2026-001 case)",
  pending([inv({ status: "PartiallyPaid", paidAmount: 0 })]) === 1,
);
check(
  "F3 genuinely part-paid invoice counts",
  pending([inv({ status: "PartiallyPaid", paidAmount: 500 })]) === 1,
);
check(
  "F3 fully paid invoice does not count",
  pending([inv({ status: "Paid", paidAmount: 1180 })]) === 0,
);
check(
  "F3 stale Unpaid status but fully received does not count",
  pending([inv({ status: "Unpaid", paidAmount: 1180 })]) === 0,
);
check(
  "F3 proforma is never pending",
  pending([inv({ invoiceType: "proforma" })]) === 0,
);
const dash = src("../pages/Dashboard.tsx");
check(
  "F3 Dashboard uses the shared rule, not the status string",
  dash.includes("isTaxInvoice(i) && invoiceMetrics(i).outstanding > 0") &&
    !dash.includes('i.status === "Unpaid"'),
);

// ---- F1/F2: Export Engine wiring
const ee = src("../pages/ExportEngine.tsx");
check(
  "F1 selection is limited to the sections this view offers",
  ee.includes("const offered = new Set(availableSections.map((s) => s.id));") &&
    ee.includes("[...pickedSections].filter((id) => offered.has(id))"),
);
check(
  "F1 the count, the report and the buttons read the limited selection",
  !ee.includes("pickedSections.size") &&
    !ee.includes("pickedSections.has(") &&
    ee.includes(
      "{selectedSections.size} of {availableSections.length} selected",
    ),
);
check(
  "F2 the box is display-only: no handler of its own, the card owns the click",
  !ee.includes("onCheckedChange") &&
    ee.includes('className="pointer-events-none mt-0.5 shrink-0"') &&
    ee.includes("onClick={() => toggleSection(section.id)}"),
);

if (fail) {
  console.log(`\n${fail} check(s) failed`);
  process.exit(1);
}
console.log("\nall ok");
