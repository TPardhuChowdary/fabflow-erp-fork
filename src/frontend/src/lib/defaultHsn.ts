// Default HSN/SAC for NEW document lines. Resolution order: the project's own
// override, then the company default, else blank. Nothing is hardcoded — the
// company default is empty until an admin sets it in Settings. Only ever used
// to pre-fill an empty line, so a manual entry or a saved invoice is never
// overwritten.
export function resolveHsn(
  project: { defaultHsn?: string } | null | undefined,
  settings: { defaultHsn?: string },
): string {
  return project?.defaultHsn?.trim() || settings.defaultHsn?.trim() || "";
}
