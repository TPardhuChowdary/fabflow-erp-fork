// Run: npx tsx src/lib/projectDefaults.test.ts
import { readFileSync } from "node:fs";
import { resolveHsn } from "./defaultHsn";
import { DEFAULT_WORK_CATEGORIES, workCategoryOptions } from "./workCategories";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fail++;
  console.log(
    `${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` -> got ${JSON.stringify(got)}`}`,
  );
};

// HSN resolution: project override > company default > blank
eq(
  "no default configured -> blank (nothing hardcoded)",
  resolveHsn(undefined, {}),
  "",
);
eq("company default used", resolveHsn({}, { defaultHsn: "9988" }), "9988");
eq(
  "project override wins",
  resolveHsn({ defaultHsn: "7308" }, { defaultHsn: "9988" }),
  "7308",
);
eq(
  "blank/whitespace override falls back to company",
  resolveHsn({ defaultHsn: "  " }, { defaultHsn: " 9988 " }),
  "9988",
);
eq(
  "project override without company default",
  resolveHsn({ defaultHsn: "7308" }, {}),
  "7308",
);
eq("null project", resolveHsn(null, { defaultHsn: "9988" }), "9988");

// Work categories
eq(
  "unconfigured -> the 10 built-in categories",
  workCategoryOptions(undefined),
  DEFAULT_WORK_CATEGORIES,
);
eq(
  "blank text -> built-ins",
  workCategoryOptions("  \n \n"),
  DEFAULT_WORK_CATEGORIES,
);
eq(
  "configured list trimmed, de-duplicated (case-insensitive), blanks dropped",
  workCategoryOptions(" Job Work \n\njob work\nBending Only"),
  ["Job Work", "Bending Only"],
);
eq(
  "built-ins: every requested example except Custom, plus Powder Coating",
  [
    DEFAULT_WORK_CATEGORIES.length,
    DEFAULT_WORK_CATEGORIES.includes("Powder Coating"),
  ],
  [11, true],
);

// Work Category is INTERNAL: no customer-facing renderer may read it.
for (const f of [
  "lib/documentRenderers.tsx",
  "components/InvoicePrintView.tsx",
  "components/QuotationPrintView.tsx",
  "components/CompanyPOPrintView.tsx",
  "components/DeliveryChallanPrintView.tsx",
  "pages/MonthlyInvoiceExport.tsx",
]) {
  const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  eq(
    `${f} never references workCategory`,
    /workCategory|work_category/.test(src),
    false,
  );
}

console.log(fail ? `${fail} FAILED` : "all passed");
process.exit(fail ? 1 : 0);
