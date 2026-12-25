/** "PO/77" and "po-77" are the same order. Same rule as the email monitor. */
export const poNumberKey = (poNumber: string) =>
  poNumber.toUpperCase().replace(/[^A-Z0-9]/g, "");
