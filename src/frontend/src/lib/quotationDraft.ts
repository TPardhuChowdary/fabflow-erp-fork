import type { Quotation } from "../types";
import {
  type PlaceInput,
  type Rates,
  type TaxSuggestion,
  suggestTax,
} from "./taxRegime";
import { highlightedNotes } from "./termsConditions";

export type TaxSource = "quotation" | "suggested" | "none";

/** What a quotation seeds into a new invoice draft besides its lines. The draft stays fully editable;
 * this is only the starting point.
 *  - Tax: a quotation that chose GST or IGST keeps its own rates. One that chose neither carries no tax
 *    to copy, so rates are SUGGESTED from the supplier state, the place of supply and the standard rate
 *    in Settings (lib/taxRegime.ts), or left at 0 with `taxSource: "none"` when that cannot be worked out.
 *    No rate is ever assumed here.
 *  - Notes: carried over only when they are a genuine note, not a copy of the quotation's own terms
 *    (highlightedNotes). Invoice T&C are the company's invoice terms, never the quotation's. */
export function quotationDraftFields(
  q: Pick<
    Quotation,
    | "applyGST"
    | "applyIGST"
    | "cgstRate"
    | "sgstRate"
    | "igstRate"
    | "projectId"
    | "notes"
    | "terms"
  >,
  ctx?: {
    settings: {
      companyStateCode?: string;
      companyGstin?: string;
      defaultGstRate?: string;
    };
    place: PlaceInput;
  },
): Rates & {
  projectId: string;
  notes: string;
  taxSource: TaxSource;
  taxSuggestion?: TaxSuggestion;
} {
  const quoted = q.applyIGST || q.applyGST;
  const gst = !q.applyIGST && q.applyGST;
  const base = {
    projectId: q.projectId ?? "",
    notes: highlightedNotes(q.notes, q.terms),
  };
  if (quoted)
    return {
      ...base,
      cgstRate: gst ? q.cgstRate : 0,
      sgstRate: gst ? q.sgstRate : 0,
      igstRate: q.applyIGST ? q.igstRate : 0,
      taxSource: "quotation",
    };
  const taxSuggestion = ctx ? suggestTax(ctx.settings, ctx.place) : undefined;
  const r = taxSuggestion?.rates;
  return {
    ...base,
    cgstRate: r?.cgstRate ?? 0,
    sgstRate: r?.sgstRate ?? 0,
    igstRate: r?.igstRate ?? 0,
    taxSource: r ? "suggested" : "none",
    taxSuggestion,
  };
}

/** Quantity an invoice bills against its quotation: the override when the user
 * typed one, else the total of the draft's line quantities. */
export function quotationBilledQty(
  lineItems: { qty: number }[],
  override: string | null,
): number {
  if (override !== null && override.trim() !== "") return Number(override);
  return lineItems.reduce((s, li) => s + (Number(li.qty) || 0), 0);
}
