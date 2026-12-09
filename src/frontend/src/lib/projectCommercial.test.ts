// Run: npx tsx src/lib/projectCommercial.test.ts
import type { Invoice, MasterPO, Quotation } from "../types";
import {
  invoiceReferenceSummary,
  projectCommercial,
} from "./projectCommercial";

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
const q = (id: string, projectId?: string) =>
  ({ id, projectId }) as unknown as Quotation;
const inv = (id: string, o: Partial<Invoice> = {}) =>
  ({ id, lineItems: [], purchaseOrders: [], ...o }) as unknown as Invoice;
const po = (id: string, o: Partial<MasterPO> = {}) =>
  ({ id, sharedPoId: `s-${id}`, ...o }) as unknown as MasterPO;
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

const all = {
  quotations: [q("q1", "P"), q("q2", "OTHER"), q("q3")],
  invoices: [
    inv("i-header", { projectId: "P" }),
    inv("i-line", { lineItems: [{ projectId: "P" }] as never }),
    inv("i-both", { projectId: "P", lineItems: [{ projectId: "P" }] as never }),
    inv("i-other", { projectId: "OTHER" }),
    inv("i-poref", {
      projectId: "P",
      purchaseOrders: [
        { id: "r", poNumber: "X", masterPoId: "po-ref" },
      ] as never,
    }),
  ],
  masterPOs: [
    po("po-shared", { quotationId: "q3" }),
    po("po-direct", { projectId: "P" }),
    po("po-ref"),
    po("po-other", { projectId: "OTHER" }),
  ],
};
const r = projectCommercial(
  "P",
  { pos: [{ sharedPoId: "s-po-shared" }] as never },
  all,
);
eq(
  "invoices: header, line-level, both once, PO-ref one; other project excluded",
  ids(r.invoices),
  ["i-header", "i-line", "i-both", "i-poref"],
);
eq(
  "customer POs: via project link, via own project_id, via invoice ref; none duplicated",
  ids(r.customerPOs),
  ["po-shared", "po-direct", "po-ref"],
);
eq(
  "quotations: own project_id + the one a linked PO was recorded against",
  ids(r.quotations),
  ["q1", "q3"],
);
eq(
  "no quotation needed for a direct PO to appear",
  ids(r.customerPOs).includes("po-direct"),
  true,
);
const empty = projectCommercial("Z", undefined, all);
eq(
  "project with nothing linked is empty",
  [empty.quotations.length, empty.invoices.length, empty.customerPOs.length],
  [0, 0, 0],
);
eq(
  "reference summary uses type labels and exact values",
  invoiceReferenceSummary(
    inv("x", {
      purchaseOrders: [
        { id: "1", poNumber: "4500-012/A" },
        { id: "2", poNumber: "WO-7", refType: "Work Order" },
        { id: "3", poNumber: "K9", refType: "Other", refLabel: "Indent" },
        { id: "4", poNumber: "  " },
      ] as never,
    }),
  ),
  "PO No: 4500-012/A · Work Order: WO-7 · Indent: K9",
);
if (fail) process.exit(1);
console.log("all passed");
