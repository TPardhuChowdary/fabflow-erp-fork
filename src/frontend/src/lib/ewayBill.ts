import type { EwayBillDocument, PurchaseAttachment } from "../types";

// E-Way Bill document helpers. The document is jsonb on invoices.eway_bill_document
// (no Storage object, so replacing/removing it can never orphan a file). The
// government E-Way Bill number lives inside that same object, so it can only
// change when the user edits it — replacing the file keeps it.

export const MAX_EWAY_FILE_BYTES = 5 * 1024 * 1024;

/** Government EWB numbers are 12 digits. Spaces/dashes the user typed are not part of it. */
export const normalizeEwayNo = (s: string): string => s.replace(/[\s-]/g, "");
export const isValidEwayNo = (s: string): boolean =>
  /^\d{12}$/.test(normalizeEwayNo(s));

export interface EwayDetails {
  ewayBillNo?: string;
  validUpto?: string;
  notes?: string;
}

/** Build the next document. `file` replaces the attachment itself; `details`
 * replaces only the fields it names. Anything not named is preserved. */
export function buildEwayDoc(
  existing: EwayBillDocument | undefined,
  file: PurchaseAttachment | undefined,
  details: EwayDetails,
): EwayBillDocument {
  const base = file ?? existing;
  if (!base) throw new Error("An E-Way Bill needs a file");
  const next: EwayBillDocument = {
    ...(existing ?? {}),
    ...base,
    ewayBillNo: existing?.ewayBillNo,
    validUpto: existing?.validUpto,
    notes: existing?.notes,
  };
  if (details.ewayBillNo !== undefined)
    next.ewayBillNo = normalizeEwayNo(details.ewayBillNo) || undefined;
  if (details.validUpto !== undefined)
    next.validUpto = details.validUpto || undefined;
  if (details.notes !== undefined)
    next.notes = details.notes.trim() || undefined;
  return next;
}
