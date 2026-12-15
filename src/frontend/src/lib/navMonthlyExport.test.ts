// Run: npx tsx src/lib/navMonthlyExport.test.ts
// Monthly Export moved into Ledger; nobody who could open it may lose the way in.
import { readFileSync } from "node:fs";

let fail = 0;
const has = (name: string, ok: boolean) => {
  if (!ok) fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
};
const src = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
const nav = src("../components/navGroups.ts");
const entry = nav.slice(nav.indexOf('label: "Monthly Export"'));
const item = entry.slice(0, entry.indexOf("},"));

has(
  'sidebar entry is gated by "invoices" (its original rule)',
  /moduleKey: "invoices"/.test(item),
);
has(
  'entry is hidden for anyone who can view "ledger" (they use the Ledger tab)',
  /unlessModuleKey: "ledger"/.test(item),
);
has(
  "Ledger is findable by 'monthly invoice export'",
  /keywords: "monthly invoice export"/.test(nav),
);
has(
  "sidebar applies the hide rule",
  /unlessModuleKey[\s\S]{0,80}return false/.test(
    src("../components/Layout.tsx"),
  ),
);
has(
  "command palette applies the same rule",
  /unlessModuleKey/.test(src("../components/CommandPalette.tsx")),
);
const app = src("../App.tsx");
has(
  "old route still works: Ledger tab for Ledger viewers, standalone page otherwise",
  /case "monthly-invoice-export":[\s\S]{0,400}canView\(currentUser, "ledger"\)[\s\S]{0,60}<Ledger initialView="monthly" \/>[\s\S]{0,40}<MonthlyInvoiceExport \/>/.test(
    app,
  ),
);
has(
  "Ledger tab itself needs invoices.view",
  /canMonthly = canView\(currentUser, "invoices"\)/.test(
    src("../pages/Ledger.tsx"),
  ),
);

console.log(fail ? `${fail} FAILED` : "all passed");
process.exit(fail ? 1 : 0);
