// Multiple work categories per project, each with optional free text.
// `workCategory` (the single older field) stays readable and mirrors the first.
import type { Project, WorkSpec } from "../types";

export function effectiveWorkSpecs(
  p: Pick<Project, "workSpecs" | "workCategory">,
): WorkSpec[] {
  if (p.workSpecs?.length) return p.workSpecs;
  return p.workCategory ? [{ category: p.workCategory, specs: [] }] : [];
}

/** The free text beside a category (stored as `specs`, kept for old rows). */
export const detailText = (w: WorkSpec): string =>
  w.specs
    .map((s) =>
      s.label && s.value ? `${s.label}: ${s.value}` : s.label || s.value,
    )
    .join(", ");

/** Typing a detail replaces any legacy internal one, so the flag goes too. */
export const withDetail = (w: WorkSpec, text: string): WorkSpec => ({
  category: w.category,
  specs: text ? [{ label: "", value: text }] : [],
});

export function cleanWorkSpecs(list: WorkSpec[]): WorkSpec[] {
  return list
    .map((w) => ({
      category: w.category.trim(),
      ...(w.customerVisible === false && { customerVisible: false }),
      specs: w.specs
        .map((s) => ({ label: s.label.trim(), value: s.value.trim() }))
        .filter((s) => s.label || s.value),
    }))
    .filter((w) => w.category);
}

/** "Job Work + Powder Coating {RAL 7022}": shown under a project name and
 * copied onto a document line when the project is added. */
export const categoryLabel = (
  p: Pick<Project, "workSpecs" | "workCategory">,
): string =>
  effectiveWorkSpecs(p)
    .map((w) => {
      // saved as internal by the earlier release: never shown or printed
      const d = w.customerVisible === false ? "" : detailText(w);
      if (!d) return w.category;
      return `${w.category} ${/^\{[\s\S]*\}$/.test(d) ? d : `{${d}}`}`;
    })
    .join(" + ");

/** The label all these (same-named) projects share; "" if none or they differ. */
export const sharedLabel = (
  projects: Parameters<typeof categoryLabel>[0][],
): string => {
  const texts = new Set(projects.map(categoryLabel));
  return texts.size === 1 ? [...texts][0] : "";
};
