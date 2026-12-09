// Customer-PO line quantity maths for the invoice form. The database is the
// authority (check_po_item_remaining); this only mirrors it so the user sees
// Ordered / Previously invoiced / Remaining / This invoice before saving.

export interface PoLineView {
  ordered: number;
  /** Invoiced on OTHER invoices (this invoice's own saved quantity excluded). */
  previous: number;
  remaining: number;
  /** Quantity on the invoice being edited right now. */
  current: number;
  over: boolean;
}

/** @param invoicedTotal  DB-derived invoiced quantity across ALL invoices
 * @param ownSaved        what THIS invoice already has saved for the line
 * @param current         what the form currently holds for the line */
export function poLineView(
  ordered: number,
  invoicedTotal: number,
  ownSaved: number,
  current: number,
): PoLineView {
  const previous = Math.max(0, invoicedTotal - ownSaved);
  const remaining = Math.max(0, ordered - previous);
  return { ordered, previous, remaining, current, over: current > remaining };
}

export const sumByPoItem = (
  items: { masterPoItemId?: string; qty: number }[] | undefined,
): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const i of items ?? [])
    if (i.masterPoItemId)
      out[i.masterPoItemId] =
        (out[i.masterPoItemId] ?? 0) + (Number(i.qty) || 0);
  return out;
};
