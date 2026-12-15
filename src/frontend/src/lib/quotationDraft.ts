import type { Quotation } from "../types";

/** What a quotation seeds into a new invoice draft besides its lines. Tax
 * follows the quotation's own GST/IGST switches (a quotation with neither
 * quoted no tax), and the header project/notes carry over. The draft stays
 * fully editable; this is only the starting point. */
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
  >,
) {
  const gst = !q.applyIGST && q.applyGST;
  return {
    cgstRate: gst ? q.cgstRate : 0,
    sgstRate: gst ? q.sgstRate : 0,
    igstRate: q.applyIGST ? q.igstRate : 0,
    projectId: q.projectId ?? "",
    notes: q.notes ?? "",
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
