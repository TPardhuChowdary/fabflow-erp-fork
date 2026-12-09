// Ship To is stored in invoices.delivery_destination (no extra column);
// "Ship to same address as Bill To" is derived, never persisted separately.
// Both are invoice-level snapshots — the customer's own address is never written.

/** Edit-restore: toggle is ON when no separate Ship To was saved or it equals Bill To. */
export const isShipSameAsBill = (bill?: string, ship?: string): boolean =>
  !ship?.trim() || ship.trim() === (bill ?? "").trim();

/** Value to persist/print as Ship To. */
export const resolveShipTo = (
  sameAsBill: boolean,
  bill: string,
  ship: string,
): string => (sameAsBill ? bill : ship);
