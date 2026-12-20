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
  terms: "",
};
const pick = (d: ReturnType<typeof quotationDraftFields>) => ({
  cgstRate: d.cgstRate,
  sgstRate: d.sgstRate,
  igstRate: d.igstRate,
  taxSource: d.taxSource,
});

// ---- a quotation that CHOSE a tax keeps it (its own rates, whatever they are)
eq(
  "GST quotation -> CGST/SGST carried, IGST 0",
  pick(quotationDraftFields({ ...base, applyGST: true, applyIGST: false })),
  { cgstRate: 9, sgstRate: 9, igstRate: 0, taxSource: "quotation" },
);
eq(
  "IGST quotation -> IGST carried, CGST/SGST 0",
  pick(quotationDraftFields({ ...base, applyGST: false, applyIGST: true })),
  { cgstRate: 0, sgstRate: 0, igstRate: 18, taxSource: "quotation" },
);
eq(
  "both flags set (invalid) -> IGST wins, never double tax",
  pick(quotationDraftFields({ ...base, applyGST: true, applyIGST: true })),
  { cgstRate: 0, sgstRate: 0, igstRate: 18, taxSource: "quotation" },
);
eq(
  "the quotation's own rates are used as stored, not a fixed 9/18",
  pick(
    quotationDraftFields({
      ...base,
      cgstRate: 6,
      sgstRate: 6,
      applyGST: true,
      applyIGST: false,
    }),
  ),
  { cgstRate: 6, sgstRate: 6, igstRate: 0, taxSource: "quotation" },
);

// ---- a quotation with NO tax: rates are suggested from the states and the Settings rate, never assumed
const co = { companyStateCode: "36", defaultGstRate: "18" };
const noTax = { ...base, applyGST: false, applyIGST: false };
eq(
  "no tax and no context -> 0/0/0, flagged 'none' (no 9% fallback)",
  pick(quotationDraftFields(noTax)),
  { cgstRate: 0, sgstRate: 0, igstRate: 0, taxSource: "none" },
);
eq(
  "no tax, customer in the same state -> CGST+SGST from the configured rate",
  pick(
    quotationDraftFields(noTax, {
      settings: co,
      place: { buyerStateCode: "36" },
    }),
  ),
  { cgstRate: 9, sgstRate: 9, igstRate: 0, taxSource: "suggested" },
);
eq(
  "no tax, customer in another state -> IGST",
  pick(
    quotationDraftFields(noTax, {
      settings: co,
      place: { buyerStateCode: "37" },
    }),
  ),
  { cgstRate: 0, sgstRate: 0, igstRate: 18, taxSource: "suggested" },
);
eq(
  "no tax, billing state same but place of supply elsewhere -> IGST (not the billing address)",
  pick(
    quotationDraftFields(noTax, {
      settings: co,
      place: { buyerStateCode: "36", placeOfSupplyStateCode: "27" },
    }),
  ),
  { cgstRate: 0, sgstRate: 0, igstRate: 18, taxSource: "suggested" },
);
eq(
  "the configured rate drives the numbers (12%)",
  pick(
    quotationDraftFields(noTax, {
      settings: { ...co, defaultGstRate: "12" },
      place: { buyerStateCode: "36" },
    }),
  ),
  { cgstRate: 6, sgstRate: 6, igstRate: 0, taxSource: "suggested" },
);
eq(
  "no configured rate -> nothing suggested, says what is missing",
  (() => {
    const d = quotationDraftFields(noTax, {
      settings: { companyStateCode: "36" },
      place: { buyerStateCode: "36" },
    });
    return [pick(d), d.taxSuggestion?.missing];
  })(),
  [
    { cgstRate: 0, sgstRate: 0, igstRate: 0, taxSource: "none" },
    ["the default GST rate (Settings)"],
  ],
);
eq(
  "unknown customer state -> nothing suggested",
  pick(quotationDraftFields(noTax, { settings: co, place: {} })),
  { cgstRate: 0, sgstRate: 0, igstRate: 0, taxSource: "none" },
);

// ---- project and notes
eq(
  "header project carried",
  quotationDraftFields({ ...noTax, projectId: "p1" }).projectId,
  "p1",
);
eq(
  "a genuine note is carried",
  quotationDraftFields({ ...noTax, notes: "Pack in crates" }).notes,
  "Pack in crates",
);
eq(
  "notes that are only a copy of the quotation's terms are NOT carried",
  quotationDraftFields({
    ...noTax,
    notes: " 1. Payment 30 days\n2. Prices ex-works ",
    terms: "1. Payment 30 days\n2. Prices ex-works",
  }).notes,
  "",
);
eq(
  "a note that differs from the terms is kept even when terms exist",
  quotationDraftFields({
    ...noTax,
    notes: "Deliver to gate 2",
    terms: "1. Payment 30 days",
  }).notes,
  "Deliver to gate 2",
);
eq(
  "blank or missing notes give an empty note",
  [
    quotationDraftFields({ ...noTax, notes: "   " }).notes,
    quotationDraftFields({ ...noTax, notes: undefined }).notes,
  ],
  ["", ""],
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
