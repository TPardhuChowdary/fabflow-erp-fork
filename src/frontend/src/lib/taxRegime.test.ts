// Run: npx tsx src/lib/taxRegime.test.ts   (any TZ)
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  configuredGstRate,
  placeOfSupply,
  rateRegime,
  ratesFor,
  stateCodeOf,
  suggestRegime,
  suggestTax,
  supplierState,
  taxBasis,
  taxWarnings,
} from "./taxRegime";

let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    fail++;
    console.error(
      `FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`,
    );
  } else console.log(`ok   ${name}`);
};

// ---- state codes
eq("explicit code wins over GSTIN", stateCodeOf("36", "37AAAAA0000A1Z5"), "36");
eq("code is trimmed", stateCodeOf(" 36 "), "36");
eq("GSTIN prefix is the fallback", stateCodeOf("", "37AAAAA0000A1Z5"), "37");
eq("GSTIN with spaces", stateCodeOf(undefined, " 37AAAAA0000A1Z5"), "37");
eq(
  "not a code: names, one digit, three digits, empty",
  [
    stateCodeOf("TS"),
    stateCodeOf("9"),
    stateCodeOf("123"),
    stateCodeOf(""),
    stateCodeOf(null, null),
  ],
  [undefined, undefined, undefined, undefined, undefined],
);
eq(
  "GSTIN that does not start with two digits is ignored",
  stateCodeOf("", "AB12345"),
  undefined,
);
eq(
  "supplier state from settings (code, then GSTIN)",
  [
    supplierState({ companyStateCode: "36" }),
    supplierState({ companyGstin: "36ABCDE1234F1Z5" }),
    supplierState({}),
  ],
  ["36", "36", undefined],
);
eq(
  "place of supply: explicit, else buyer code, else buyer GSTIN",
  [
    placeOfSupply({ placeOfSupplyStateCode: "27", buyerStateCode: "36" }),
    placeOfSupply({ buyerStateCode: "36" }),
    placeOfSupply({ buyerGstin: "37ABCDE1234F1Z5" }),
    placeOfSupply({ placeOfSupplyStateCode: "bad", buyerStateCode: "36" }),
    placeOfSupply({}),
  ],
  ["27", "36", "37", "36", undefined],
);
eq(
  "regime: same state intra, different inter, unknown when either is missing",
  [
    suggestRegime("36", "36"),
    suggestRegime("36", "37"),
    suggestRegime(undefined, "37"),
    suggestRegime("36", undefined),
  ],
  ["intra", "inter", undefined, undefined],
);

// ---- the configured standard rate (never assumed)
eq(
  "blank, spaces, text, zero, negative and >100 are not a rate",
  ["", "  ", "abc", "0", "-5", "101", "1e9", undefined].map((v) =>
    configuredGstRate({ defaultGstRate: v }),
  ),
  [
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
  ],
);
eq(
  "real rates are accepted, including fractions and 100",
  ["18", "12", "5", "28", "2.5", " 18 ", "100"].map((v) =>
    configuredGstRate({ defaultGstRate: v }),
  ),
  [18, 12, 5, 28, 2.5, 18, 100],
);
eq(
  "no setting at all is simply not configured",
  configuredGstRate({}),
  undefined,
);

// ---- rates: the SAME rule gives the right split for ANY configured rate
eq(
  "intra splits evenly into CGST + SGST",
  [18, 12, 5, 28, 2.5].map((g) => ratesFor("intra", g)),
  [
    { cgstRate: 9, sgstRate: 9, igstRate: 0 },
    { cgstRate: 6, sgstRate: 6, igstRate: 0 },
    { cgstRate: 2.5, sgstRate: 2.5, igstRate: 0 },
    { cgstRate: 14, sgstRate: 14, igstRate: 0 },
    { cgstRate: 1.25, sgstRate: 1.25, igstRate: 0 },
  ],
);
eq(
  "inter is all IGST at the configured rate",
  [18, 12, 5].map((g) => ratesFor("inter", g)),
  [
    { cgstRate: 0, sgstRate: 0, igstRate: 18 },
    { cgstRate: 0, sgstRate: 0, igstRate: 12 },
    { cgstRate: 0, sgstRate: 0, igstRate: 5 },
  ],
);

// ---- suggestion = regime + configured rate, and names what is missing
const co = {
  companyStateCode: "36",
  companyGstin: "36ABCDE1234F1Z5",
  defaultGstRate: "18",
};
eq(
  "same state: CGST+SGST at half the configured rate",
  suggestTax(co, { buyerStateCode: "36" }).rates,
  { cgstRate: 9, sgstRate: 9, igstRate: 0 },
);
eq(
  "other state: IGST at the configured rate",
  suggestTax(co, { buyerStateCode: "37" }).rates,
  { cgstRate: 0, sgstRate: 0, igstRate: 18 },
);
eq(
  "a place of supply different from the billing state decides",
  suggestTax(co, { buyerStateCode: "36", placeOfSupplyStateCode: "27" }).regime,
  "inter",
);
eq(
  "a different configured rate changes the numbers, not the logic",
  suggestTax({ ...co, defaultGstRate: "12" }, { buyerStateCode: "37" }).rates,
  { cgstRate: 0, sgstRate: 0, igstRate: 12 },
);
eq(
  "no configured rate: regime known, no rates, says so",
  [
    suggestTax({ ...co, defaultGstRate: "" }, { buyerStateCode: "36" }).regime,
    suggestTax({ ...co, defaultGstRate: "" }, { buyerStateCode: "36" }).rates,
    suggestTax({ ...co, defaultGstRate: "" }, { buyerStateCode: "36" }).missing,
  ],
  ["intra", undefined, ["the default GST rate (Settings)"]],
);
eq(
  "unknown customer state: no regime, no rates",
  [
    suggestTax(co, {}).regime,
    suggestTax(co, {}).rates,
    suggestTax(co, {}).missing,
  ],
  [undefined, undefined, ["the customer's state or place of supply"]],
);
eq(
  "unknown company state",
  suggestTax({ defaultGstRate: "18" }, { buyerStateCode: "36" }).missing,
  ["your company state (Settings)"],
);
eq(
  "nothing configured at all lists all three",
  suggestTax({}, {}).missing.length,
  3,
);

// ---- what a set of rates is
const R = (c: number, s: number, i: number) => ({
  cgstRate: c,
  sgstRate: s,
  igstRate: i,
});
eq(
  "rate regimes",
  [R(9, 9, 0), R(0, 0, 18), R(0, 0, 0), R(9, 9, 18), R(5, 0, 0)].map(
    rateRegime,
  ),
  ["intra", "inter", "none", "mixed", "intra"],
);

// ---- warnings
const none: string[] = [];
eq(
  "consistent intra-state: no warning",
  taxWarnings(R(9, 9, 0), co, { buyerStateCode: "36" }),
  none,
);
eq(
  "consistent inter-state: no warning",
  taxWarnings(R(0, 0, 18), co, { buyerStateCode: "37" }),
  none,
);
eq(
  "the production INV-2026-214 shape (buyer state 37 billed CGST+SGST) is flagged",
  taxWarnings(R(9, 9, 0), co, { buyerStateCode: "37" }).map((w) =>
    w.startsWith(
      "CGST+SGST is applied but your state (36) and the place of supply (37) differ",
    ),
  ),
  [true],
);
eq(
  "IGST inside the home state is flagged",
  taxWarnings(R(0, 0, 18), co, { buyerStateCode: "36" }).length,
  1,
);
eq(
  "a place of supply in another state turns a CGST+SGST bill into a conflict",
  taxWarnings(R(9, 9, 0), co, {
    buyerStateCode: "36",
    placeOfSupplyStateCode: "27",
  }).length,
  1,
);
eq(
  "and makes IGST correct again",
  taxWarnings(R(0, 0, 18), co, {
    buyerStateCode: "36",
    placeOfSupplyStateCode: "27",
  }),
  none,
);
eq(
  "no tax at all, rate configured: asks to enter rates",
  taxWarnings(R(0, 0, 0), co, { buyerStateCode: "36" }).map((w) =>
    w.startsWith("No GST is applied."),
  ),
  [true],
);
eq(
  "no tax and no configured rate: says the default is missing",
  /none could be suggested: the customer's state or place of supply, the default GST rate \(Settings\) not set/.test(
    taxWarnings(R(0, 0, 0), { ...co, defaultGstRate: "" }, {})[0],
  ),
  true,
);
eq(
  "no tax but a suggestion was possible: just asks to enter rates",
  taxWarnings(R(0, 0, 0), co, { buyerStateCode: "36" })[0].startsWith(
    "No GST is applied. Enter the rates",
  ),
  true,
);
eq(
  "undeterminable regime is stated, not guessed",
  taxWarnings(R(9, 9, 0), co, {}).map((w) => /not set/.test(w)),
  [true],
);
eq(
  "missing company state is named",
  /company state/.test(
    taxWarnings(
      R(9, 9, 0),
      { defaultGstRate: "18" },
      { buyerStateCode: "36" },
    )[0],
  ),
  true,
);
eq(
  "mixed and unequal are flagged",
  [
    taxWarnings(R(9, 9, 18), co, { buyerStateCode: "36" }).length,
    taxWarnings(R(9, 5, 0), co, { buyerStateCode: "36" }).length,
  ],
  [1, 1],
); // mixed is neither regime, so only the 'both set' warning; unequal is one warning
eq(
  "a missing default rate alone is not a warning when tax is already entered",
  taxWarnings(
    R(9, 9, 0),
    { ...co, defaultGstRate: "" },
    { buyerStateCode: "36" },
  ),
  none,
);

// ---- nothing in this module assumes a rate
const here = dirname(fileURLToPath(import.meta.url));
// ---- where the tax came from, and what must be confirmed before a zero-tax invoice is saved
{
  const full = { companyStateCode: "36", defaultGstRate: "12" };
  const none = { cgstRate: 0, sgstRate: 0, igstRate: 0 };
  const six = { cgstRate: 6, sgstRate: 6, igstRate: 0 };
  const flags = (
    o: Partial<{
      auto: boolean;
      fromQuotation: boolean;
      zeroConfirmed: boolean;
    }> = {},
  ) => ({
    auto: false,
    fromQuotation: false,
    zeroConfirmed: false,
    ...o,
  });
  const k = (b: ReturnType<typeof taxBasis>) => [b.kind, b.needsConfirmation];
  eq(
    "settings blank + 0 tax = not configured, needs confirmation",
    k(taxBasis(none, flags(), {}, { buyerStateCode: "36" })),
    ["zero_not_configured", true],
  );
  eq(
    "the text names what is missing",
    /not set/.test(taxBasis(none, flags(), {}, { buyerStateCode: "36" }).text),
    true,
  );
  eq(
    "settings complete but rates typed as 0 = unconfirmed zero",
    k(taxBasis(none, flags(), full, { buyerStateCode: "36" })),
    ["zero_unconfirmed", true],
  );
  eq(
    "a confirmed zero no longer blocks",
    k(taxBasis(none, flags({ zeroConfirmed: true }), {}, {})),
    ["zero_confirmed", false],
  );
  eq(
    "suggested rates",
    k(taxBasis(six, flags({ auto: true }), full, { buyerStateCode: "36" })),
    ["suggested", false],
  );
  eq(
    "quotation's own rates",
    k(
      taxBasis(six, flags({ fromQuotation: true }), full, {
        buyerStateCode: "36",
      }),
    ),
    ["quotation", false],
  );
  eq("manual rates", k(taxBasis(six, flags(), {}, {})), ["manual", false]);
  eq(
    "manual IGST is manual too",
    k(taxBasis({ cgstRate: 0, sgstRate: 0, igstRate: 5 }, flags(), {}, {})),
    ["manual", false],
  );
  eq(
    "customer state missing counts as not configured",
    k(taxBasis(none, flags(), full, {})),
    ["zero_not_configured", true],
  );
}

const code = readFileSync(join(here, "taxRegime.ts"), "utf8")
  .replace(/\/\/.*$/gm, "")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/"[^"]*"|`[^`]*`/g, '""');
eq(
  "taxRegime.ts contains no 9 or 18 (or any other GST rate) as a number",
  /\b(?:5|9|12|18|28)(?:\.\d+)?\b/.test(code),
  false,
);

if (fail) process.exit(1);
console.log("all passed");
