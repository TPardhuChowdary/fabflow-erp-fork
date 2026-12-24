// Multiple work categories per project, each with free-form specifications.
// `workCategory` (the single older field) stays readable and mirrors the first.
import type { Project, WorkSpec } from "../types";

export function effectiveWorkSpecs(
  p: Pick<Project, "workSpecs" | "workCategory">,
): WorkSpec[] {
  if (p.workSpecs?.length) return p.workSpecs;
  return p.workCategory ? [{ category: p.workCategory, specs: [] }] : [];
}

export function cleanWorkSpecs(list: WorkSpec[]): WorkSpec[] {
  return list
    .map((w) => ({
      category: w.category.trim(),
      customerVisible: !!w.customerVisible,
      specs: w.specs
        .map((s) => ({ label: s.label.trim(), value: s.value.trim() }))
        .filter((s) => s.label || s.value),
    }))
    .filter((w) => w.category);
}

/** "Laser Cutting · Powder Coating": the muted text under a project name. */
export const categoryLabel = (
  p: Pick<Project, "workSpecs" | "workCategory">,
): string =>
  effectiveWorkSpecs(p)
    .map((w) => w.category)
    .join(" · ");

/** "Shade: RAL 7035\nThickness: 55-60 microns" */
export const specLines = (w: WorkSpec): string =>
  w.specs
    .map((s) =>
      s.label && s.value ? `${s.label}: ${s.value}` : s.label || s.value,
    )
    .join("\n");
