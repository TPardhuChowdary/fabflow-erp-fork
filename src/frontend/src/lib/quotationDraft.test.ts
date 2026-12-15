// Run: npx tsx src/lib/quotationDraft.test.ts
import { quotationBilledQty, quotationDraftFields } from "./quotationDraft";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(
    `${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` -> got ${JSON.stringify(got)}`}`,
  );
};
const base = {
  cgstRate: 9,
  sgstRate: 9,
  igstRate: 18,
  projectId: undefined,
  notes: undefined,
};

eq(
  "GST quotation -> CGST/SGST carried, IGST 0",
  quotationDraftFields({ ...base, applyGST: true, applyIGST: false }),
  { cgstRate: 9, sgstRate: 9, igstRate: 0, projectId: "", notes: "" },
);
eq(
  "IGST quotation -> IGST carried, CGST/SGST 0",
  quotationDraftFields({ ...base, applyGST: false, applyIGST: true }),
  { cgstRate: 0, sgstRate: 0, igstRate: 18, projectId: "", notes: "" },
);
eq(
  "no tax quoted -> 0/0/0 (stored default rates are NOT applied)",
  quotationDraftFields({ ...base, applyGST: false, applyIGST: false }),
  { cgstRate: 0, sgstRate: 0, igstRate: 0, projectId: "", notes: "" },
);
eq(
  "both flags set (invalid) -> IGST wins, never double tax",
  quotationDraftFields({ ...base, applyGST: true, applyIGST: true }),
  { cgstRate: 0, sgstRate: 0, igstRate: 18, projectId: "", notes: "" },
);
eq(
  "header project and note carried",
  quotationDraftFields({
    ...base,
    applyGST: false,
    applyIGST: false,
    projectId: "p1",
    notes: "Pack in crates",
  }).notes,
  "Pack in crates",
);
eq(
  "header project carried",
  quotationDraftFields({
    ...base,
    applyGST: false,
    applyIGST: false,
    projectId: "p1",
  }).projectId,
  "p1",
);

eq(
  "billed qty defaults to the sum of line quantities",
  quotationBilledQty([{ qty: 40 }, { qty: 20 }], null),
  60,
);
eq(
  "blank override falls back to the sum",
  quotationBilledQty([{ qty: 40 }], "  "),
  40,
);
eq("override wins", quotationBilledQty([{ qty: 40 }, { qty: 20 }], "35"), 35);
eq(
  "non-numeric qty counts as 0",
  quotationBilledQty([{ qty: Number.NaN }, { qty: 5 }], null),
  5,
);

console.log(fail ? `${fail} FAILED` : "all passed");
process.exit(fail ? 1 : 0);
