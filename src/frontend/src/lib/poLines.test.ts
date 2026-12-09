// Run: npx tsx src/lib/poLines.test.ts
import type { Invoice, InvoicePurchaseOrder } from "../types";
import {
  invoiceMatchesReference,
  referenceDateLabel,
  referenceLabel,
} from "./invoiceReferences";
import { poLineView, sumByPoItem } from "./poLines";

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

// ordered 10; others invoiced 4; this invoice has saved 3 (so DB total = 7)
eq("editing: previous excludes own saved qty", poLineView(10, 7, 3, 3), {
  ordered: 10,
  previous: 4,
  remaining: 6,
  current: 3,
  over: false,
});
eq("raising to remaining is allowed", poLineView(10, 7, 3, 6).over, false);
eq("one over remaining is blocked", poLineView(10, 7, 3, 7).over, true);
eq("new invoice: nothing own-saved", poLineView(10, 4, 0, 6), {
  ordered: 10,
  previous: 4,
  remaining: 6,
  current: 6,
  over: false,
});
eq(
  "fully invoiced -> remaining 0, any qty over",
  poLineView(10, 10, 0, 1).over,
  true,
);
eq("never negative remaining", poLineView(5, 9, 0, 0).remaining, 0);
eq(
  "sumByPoItem groups + ignores unlinked",
  sumByPoItem([
    { masterPoItemId: "a", qty: 2 },
    { masterPoItemId: "a", qty: 3 },
    { qty: 9 },
    { masterPoItemId: "b", qty: 1 },
  ]),
  { a: 5, b: 1 },
);

const ref = (o: Partial<InvoicePurchaseOrder>): InvoicePurchaseOrder => ({
  id: "1",
  poNumber: "X",
  ...o,
});
eq("default label", referenceLabel(ref({})), "PO No");
eq(
  "PO date label",
  referenceDateLabel(ref({ refType: "Purchase Order" })),
  "PO Date",
);
eq("typed label", referenceLabel(ref({ refType: "Work Order" })), "Work Order");
eq(
  "typed date label",
  referenceDateLabel(ref({ refType: "Work Order" })),
  "Work Order Date",
);
eq(
  "Other uses custom label",
  referenceLabel(ref({ refType: "Other", refLabel: "Indent No." })),
  "Indent No.",
);
eq(
  "Other without label",
  referenceLabel(ref({ refType: "Other" })),
  "Reference",
);

const inv = {
  poNumber: "LEG-1",
  purchaseOrders: [
    ref({ poNumber: "EFF/26-27/P/O/04329" }),
    ref({ poNumber: "WO#77-A", refType: "Work Order" }),
  ],
} as unknown as Invoice;
eq(
  "search exact customer format",
  invoiceMatchesReference(inv, "eff/26-27/p/o/04329"),
  true,
);
eq("search second reference", invoiceMatchesReference(inv, "wo#77"), true);
eq("search legacy po", invoiceMatchesReference(inv, "leg-1"), true);
eq("search miss", invoiceMatchesReference(inv, "zzz"), false);

if (fail) process.exit(1);
console.log("all passed");
