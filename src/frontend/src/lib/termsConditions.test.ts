// Run: npx tsx src/lib/termsConditions.test.ts
import {
  DEFAULT_INVOICE_TERMS,
  buildTermsLibrary,
  dedupeTerms,
  effectiveInvoiceTerms,
  effectiveQuotationTerms,
  highlightedNotes,
  parseTerms,
  serializeTerms,
} from "./termsConditions";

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

eq("parse numbered", parseTerms("1. A\n2. B"), ["A", "B"]);
eq("parse unnumbered lines", parseTerms("A\nB"), ["A", "B"]);
eq("parse continuation", parseTerms("1. A\nmore\n2. B"), ["A\nmore", "B"]);
eq("parse empty/null", [parseTerms(""), parseTerms(null)], [[], []]);
eq("round trip", parseTerms(serializeTerms(["A", "B C"])), ["A", "B C"]);
eq("order preserved", serializeTerms(["B", "A"]), "1. B\n2. A");
eq("dedupe case/space", dedupeTerms(["A  b", "a B", "C", " "]), ["A  b", "C"]);

// Q4 regression: NULL-stored invoice prints defaults; the edit form must seed
// the same text, so adding one condition keeps the existing ones.
const seed = effectiveInvoiceTerms(null, "");
eq("seed equals printed fallback", seed, DEFAULT_INVOICE_TERMS);
const after = serializeTerms([...parseTerms(seed), "Delivery ex-works"]);
eq("adding a condition keeps existing + preserves order", parseTerms(after), [
  ...parseTerms(DEFAULT_INVOICE_TERMS),
  "Delivery ex-works",
]);
eq(
  "stored wins over company default",
  effectiveInvoiceTerms("1. X", "1. Y"),
  "1. X",
);
eq(
  "company default wins over hard default",
  effectiveInvoiceTerms("", "1. Y"),
  "1. Y",
);
eq(
  "quotation falls back",
  effectiveQuotationTerms("").startsWith("1. Quotation valid"),
  true,
);

// library
const lib = buildTermsLibrary({
  termsLibrary: "Own cond\nSubject to local jurisdiction.",
  companyTerms: "",
  quotationTerms: "GST at 18% extra",
});
eq(
  "library has stored+quotation+defaults, no dupes",
  lib.filter((t) => t === "Subject to local jurisdiction.").length,
  1,
);
eq(
  "library contains custom",
  lib.includes("Own cond") && lib.includes("GST at 18% extra"),
  true,
);
// snapshot independence: library change cannot touch a stored snapshot string
const snapshot = serializeTerms(["Own cond"]);
buildTermsLibrary({ termsLibrary: "Different" });
eq("snapshot untouched by library rebuild", snapshot, "1. Own cond");

// notes
eq(
  "notes: legacy duplicate of terms hidden",
  highlightedNotes("1. A", "1. A"),
  "",
);
eq(
  "notes: real note shown",
  highlightedNotes("Deliver before 5pm", "1. A"),
  "Deliver before 5pm",
);
eq("notes: blank hidden", highlightedNotes("  ", "x"), "");

if (fail) process.exit(1);
console.log("all passed");
