// Which GST applies to an invoice: CGST + SGST (supplier and place of supply in the same state) or IGST
// (different states). One helper for every way an invoice starts (form, quotation draft, delivery-challan
// conversion, AI Agent) so none of them invents its own default.
//
// Nothing here knows a rate. The standard rate is `defaultGstRate` in Settings, blank until an admin sets
// it; a state comparison only SUGGESTS rates, the user can always change them. A "state" is the two-digit
// GST state code; the first two digits of a GSTIN carry the same code and are the fallback.

export type Regime = "intra" | "inter";

export interface Rates {
  cgstRate: number;
  sgstRate: number;
  igstRate: number;
}

/** The two-digit state code in `v`, else undefined. */
const code = (v?: string | null) => {
  const t = (v ?? "").trim();
  return /^\d{2}$/.test(t) ? t : undefined;
};

/** State code from an explicit code, else the GSTIN prefix. */
export const stateCodeOf = (stateCode?: string | null, gstin?: string | null) =>
  code(stateCode) ?? code((gstin ?? "").trim().slice(0, 2));

export const supplierState = (s: {
  companyStateCode?: string;
  companyGstin?: string;
}) => stateCodeOf(s.companyStateCode, s.companyGstin);

/** Where the supply is made: an explicit place of supply, else the buyer's state. */
export interface PlaceInput {
  placeOfSupplyStateCode?: string | null;
  buyerStateCode?: string | null;
  buyerGstin?: string | null;
}
export const placeOfSupply = (p: PlaceInput) =>
  code(p.placeOfSupplyStateCode) ?? stateCodeOf(p.buyerStateCode, p.buyerGstin);

export const suggestRegime = (
  supplier?: string,
  place?: string,
): Regime | undefined =>
  supplier && place ? (supplier === place ? "intra" : "inter") : undefined;

/** The standard GST % an admin configured; undefined when blank or not a sensible percentage. */
export function configuredGstRate(s: {
  defaultGstRate?: string;
}): number | undefined {
  const t = (s.defaultGstRate ?? "").trim();
  const n = Number(t);
  return t !== "" && Number.isFinite(n) && n > 0 && n <= 100 ? n : undefined;
}

/** Intra-state splits the rate evenly into CGST + SGST; inter-state is all IGST. */
export const ratesFor = (regime: Regime, gst: number): Rates =>
  regime === "intra"
    ? { cgstRate: gst / 2, sgstRate: gst / 2, igstRate: 0 }
    : { cgstRate: 0, sgstRate: 0, igstRate: gst };

type TaxSettings = {
  companyStateCode?: string;
  companyGstin?: string;
  defaultGstRate?: string;
};

export interface TaxSuggestion {
  supplier?: string;
  place?: string;
  regime?: Regime;
  /** Present only when the regime AND a configured rate are both known. */
  rates?: Rates;
  /** What is missing, in words, when no rates could be suggested. */
  missing: string[];
}

export function suggestTax(s: TaxSettings, p: PlaceInput): TaxSuggestion {
  const supplier = supplierState(s);
  const place = placeOfSupply(p);
  const regime = suggestRegime(supplier, place);
  const gst = configuredGstRate(s);
  const missing: string[] = [];
  if (!supplier) missing.push("your company state (Settings)");
  if (!place) missing.push("the customer's state or place of supply");
  if (gst === undefined) missing.push("the default GST rate (Settings)");
  return {
    supplier,
    place,
    regime,
    rates: regime && gst !== undefined ? ratesFor(regime, gst) : undefined,
    missing,
  };
}

/** What a set of rates is: CGST+SGST, IGST, nothing, or an inconsistent mix. */
export function rateRegime(r: Rates): Regime | "none" | "mixed" {
  const intra = r.cgstRate > 0 || r.sgstRate > 0;
  if (intra && r.igstRate > 0) return "mixed";
  if (r.igstRate > 0) return "inter";
  return intra ? "intra" : "none";
}

/** Plain-language warnings for the rates on an invoice. Empty = nothing to flag. */
export function taxWarnings(r: Rates, s: TaxSettings, p: PlaceInput): string[] {
  const sug = suggestTax(s, p);
  const have = rateRegime(r);
  const out: string[] = [];
  if (have === "mixed")
    out.push(
      "CGST/SGST and IGST are both set; GST is normally one or the other.",
    );
  if (have === "intra" && r.cgstRate !== r.sgstRate)
    out.push(
      `CGST (${r.cgstRate}%) and SGST (${r.sgstRate}%) differ; they are normally equal.`,
    );
  if (have === "none") {
    out.push(
      sug.rates === undefined && sug.missing.length
        ? `No GST is applied, and none could be suggested: ${sug.missing.join(", ")} not set. Enter the rates, or confirm at Save that this is an exempt or export supply.`
        : "No GST is applied. Enter the rates, or confirm at Save that this is an exempt or export supply.",
    );
  }
  if (have === "intra" || have === "inter") {
    if (!sug.regime) {
      const miss = sug.missing.filter((m) => !m.includes("GST rate"));
      if (miss.length)
        out.push(
          `Cannot check CGST+SGST against IGST: ${miss.join(" and ")} is not set.`,
        );
    } else if (sug.regime !== have) {
      out.push(
        have === "intra"
          ? `CGST+SGST is applied but your state (${sug.supplier}) and the place of supply (${sug.place}) differ, so IGST is expected.`
          : `IGST is applied but your state and the place of supply are both ${sug.place}, so CGST+SGST is expected.`,
      );
    }
  }
  return out;
}

export type TaxBasisKind =
  | "suggested"
  | "quotation"
  | "manual"
  | "zero_confirmed"
  | "zero_not_configured"
  | "zero_unconfirmed";

/**
 * Where the tax on a new invoice came from. A tax invoice of no GST is only allowed when someone has
 * said so: `zero_not_configured` (settings incomplete) and `zero_unconfirmed` (rates are 0 although the
 * settings are complete) must be confirmed before Save; `zero_confirmed` is that confirmation.
 */
export function taxBasis(
  r: Rates,
  o: { auto: boolean; fromQuotation: boolean; zeroConfirmed: boolean },
  s: TaxSettings,
  p: PlaceInput,
): { kind: TaxBasisKind; text: string; needsConfirmation: boolean } {
  if (rateRegime(r) !== "none") {
    const kind: TaxBasisKind = o.fromQuotation
      ? "quotation"
      : o.auto
        ? "suggested"
        : "manual";
    const text = {
      quotation: "Rates carried over from the quotation.",
      suggested:
        "Rates suggested from your state, the place of supply and the standard rate in Settings.",
      manual: "Rates entered manually.",
    }[kind as "quotation" | "suggested" | "manual"];
    return { kind, text, needsConfirmation: false };
  }
  if (o.zeroConfirmed)
    return {
      kind: "zero_confirmed",
      text: "No GST: you confirmed this supply is zero-rated or exempt.",
      needsConfirmation: false,
    };
  const { missing } = suggestTax(s, p);
  return missing.length
    ? {
        kind: "zero_not_configured",
        text: `GST is not configured: ${missing.join(", ")} not set. This invoice would carry no GST.`,
        needsConfirmation: true,
      }
    : {
        kind: "zero_unconfirmed",
        text: "GST is 0% although your settings say GST applies here.",
        needsConfirmation: true,
      };
}
