// Run: npx tsx src/lib/businessDate.test.ts   (also under TZ=UTC, TZ=America/Los_Angeles, TZ=Asia/Kolkata)
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { nowIST, todayIST } from "./businessDate";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  if (got !== want) {
    fail++;
    console.error(`FAIL ${name}\n  got  ${got}\n  want ${want}`);
  } else console.log(`ok   ${name}`);
};
const at = (iso: string) => new Date(iso);

// The reported bug: 03:36 IST on 10 Dec is 22:06 UTC on 9 Dec.
eq(
  "03:36 IST is still 10 Dec in India (UTC says 9 Dec)",
  todayIST(at("2026-12-09T22:06:00Z")),
  "2026-12-10",
);
eq(
  "UTC date would have been wrong",
  at("2026-12-09T22:06:00Z").toISOString().slice(0, 10),
  "2026-12-09",
);
eq(
  "00:00 IST starts the new business day",
  todayIST(at("2026-12-09T18:30:00Z")),
  "2026-12-10",
);
eq(
  "23:59:59 IST is still the same day",
  todayIST(at("2026-12-10T18:29:59Z")),
  "2026-12-10",
);
eq(
  "00:00:00 next IST day rolls over",
  todayIST(at("2026-12-10T18:30:00Z")),
  "2026-12-11",
);
eq("midday", todayIST(at("2026-12-10T06:00:00Z")), "2026-12-10");
eq(
  "year rollover (1 Jan 00:30 IST)",
  todayIST(at("2026-12-31T19:00:00Z")),
  "2027-01-01",
);
eq("leap day", todayIST(at("2028-02-28T19:00:00Z")), "2028-02-29");
eq("month end", todayIST(at("2026-11-30T19:00:00Z")), "2026-12-01");
eq("zero-padded", todayIST(at("2026-01-04T10:00:00Z")), "2026-01-04");
eq(
  "datetime-local default at 03:36 IST",
  nowIST(at("2026-12-09T22:06:00Z")),
  "2026-12-10T03:36",
);
eq(
  "datetime-local at IST midnight uses 00, never 24",
  nowIST(at("2026-12-09T18:30:00Z")),
  "2026-12-10T00:00",
);
eq(
  "datetime-local is zero-padded",
  nowIST(at("2026-12-10T03:35:00Z")),
  "2026-12-10T09:05",
);
eq(
  "default argument is now (shape)",
  /^\d{4}-\d{2}-\d{2}$/.test(todayIST()),
  true,
);

// ---- no form may fall back to the UTC date again
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    return statSync(p).isDirectory()
      ? walk(p)
      : /\.(ts|tsx)$/.test(f) && !/\.test\./.test(f)
        ? [p]
        : [];
  });
const src = new URL("..", import.meta.url).pathname;
// File names / storage keys (not business dates) and QMS (out of scope here).
const allowed = [
  "pages/ExportEngine.tsx",
  "pages/Ledger.tsx",
  "pages/Settings.tsx",
  "lib/tenderPackApi.ts",
  "lib/companyDocumentsApi.ts",
  "qms/pages/InspectorDashboard.tsx",
  "agent/queries.ts",
  "lib/businessDate.ts",
  // Protected file, left untouched: its default `date` (when the AI omits one)
  // is still the UTC day. Reported for approval, not changed.
  "pages/AgentPage.tsx",
];
const utcNow =
  /new Date\(\)\s*\.toISOString\(\)\s*\.(split\("T"\)\[0\]|slice\(0,\s*(10|16)\))/g;
const offenders = walk(src)
  .filter((f) => !f.includes("uxlab") && !f.includes("design-lab"))
  .flatMap((f) =>
    (readFileSync(f, "utf8").match(utcNow) ?? []).map(() => relative(src, f)),
  )
  .filter((f) => !allowed.includes(f));
eq(
  "no new Date().toISOString() date default outside the file-name allow-list",
  offenders.join(", "),
  "",
);
eq(
  "agent/queries.ts keeps only its file-name stamp",
  (readFileSync(join(src, "agent/queries.ts"), "utf8").match(utcNow) ?? [])
    .length,
  1,
);

eq(
  "the DC convert-to-invoice flow sends the IST date (the RPC would otherwise stamp the UTC current_date)",
  (
    readFileSync(join(src, "components/ConversionDialogs.tsx"), "utf8").match(
      /invoiceDate: todayIST\(\)/g,
    ) ?? []
  ).length,
  1,
);
// Quotation -> invoice is now a draft on the normal form, whose date comes from
// the form's todayStr() (IST) — no RPC default involved.
eq(
  "the invoice form's date default is IST (quotation drafts use it)",
  /const todayStr = \(\) => todayIST\(\)/.test(
    readFileSync(join(src, "pages/Invoices.tsx"), "utf8"),
  ),
  true,
);

if (fail) process.exit(1);
console.log("all passed");
