import type { Invoice, InvoicePurchaseOrder } from "../types";

// External customer references (PO / order no. / work order / …). They live
// beside — and never replace or alter — FabFlow's own invoice number.

/** Printed/listed label for a reference. "Purchase Order" keeps the familiar "PO No". */
export function referenceLabel(r: InvoicePurchaseOrder): string {
  if (r.refType === "Other") return r.refLabel?.trim() || "Reference";
  if (!r.refType || r.refType === "Purchase Order") return "PO No";
  return r.refType;
}

export function referenceDateLabel(r: InvoicePurchaseOrder): string {
  const l = referenceLabel(r);
  return l === "PO No" ? "PO Date" : `${l} Date`;
}

/** Search match over every reference value + label (case-insensitive, exact
 * characters preserved — no normalisation of the customer's format). */
export function invoiceMatchesReference(inv: Invoice, q: string): boolean {
  const needle = q.toLowerCase();
  const refs = inv.purchaseOrders ?? [];
  return (
    (inv.poNumber?.toLowerCase().includes(needle) ?? false) ||
    refs.some(
      (r) =>
        r.poNumber.toLowerCase().includes(needle) ||
        (r.refLabel?.toLowerCase().includes(needle) ?? false),
    )
  );
}
