// Project Work Category — an INTERNAL classification shown as muted text
// under a project's name. Separate from `workType` (which drives quantity
// rules and filters). Never rendered by any customer-facing document.

/** Offered when the company has not configured its own list. "Custom" is
 * always available in the picker and is not part of the list itself. */
export const DEFAULT_WORK_CATEGORIES = [
  "Complete Manufacturing",
  "Job Work",
  "Job Work + Powder Coating",
  "Powder Coating",
  "Powder Coating Only",
  "Development Only",
  "Sample Manufacturing",
  "Prototype Development",
  "Assembly Only",
  "Laser Cutting Only",
  "Bending Only",
];

/** The configurable list (Settings, one category per line): trimmed, de-duplicated,
 * blank lines dropped; falls back to the defaults when nothing is configured. */
export function workCategoryOptions(configured?: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of (configured ?? "").split("\n")) {
    const v = raw.trim();
    if (v && !seen.has(v.toLowerCase())) {
      seen.add(v.toLowerCase());
      out.push(v);
    }
  }
  return out.length > 0 ? out : DEFAULT_WORK_CATEGORIES;
}
