// Open/editing state of the Invoices create/edit dialog, in ONE reducer so a
// closed or "new" dialog can never keep a previous invoice as its editing
// target (that stale target made "Cancel -> New Invoice -> Save" overwrite the
// previously edited invoice). Every way of closing maps to the same "close".

export type InvoiceDialogState<I> = { open: boolean; editing: I | null };

export type InvoiceDialogAction<I> =
  | { type: "new" }
  | { type: "edit"; invoice: I }
  // The open edit dialog got a fresher copy of its own invoice (E-Way attach).
  | { type: "refresh"; invoice: I }
  | { type: "close" };

export const closedInvoiceDialog = { open: false, editing: null };

export function invoiceDialogReducer<I>(
  state: InvoiceDialogState<I>,
  action: InvoiceDialogAction<I>,
): InvoiceDialogState<I> {
  switch (action.type) {
    case "new":
      return { open: true, editing: null };
    case "edit":
      return { open: true, editing: action.invoice };
    case "refresh":
      // A late async callback must never re-open a dialog the user closed.
      return state.open ? { open: true, editing: action.invoice } : state;
    case "close":
      return { open: false, editing: null };
  }
}
