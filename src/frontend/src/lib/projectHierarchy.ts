// Main project / subproject tree. Money reuses the per-line invoice allocation,
// so every invoice line is counted for exactly one project and a sum over
// distinct projects can never count anything twice.
import type { Invoice, Project } from "../types";
import { type Money, projectFinancials, sumMoney } from "./invoiceFinancials";

type Node = Pick<Project, "id" | "mainProjectId">;

export const subprojectsOf = <T extends Node>(id: string, all: T[]): T[] =>
  all.filter((p) => p.mainProjectId === id);

/** Every project below `id`, each once (safe even if the data had a loop). */
export function descendantIds(id: string, all: Node[]): string[] {
  const seen = new Set<string>([id]);
  const queue = [id];
  for (let i = 0; i < queue.length; i++)
    for (const c of subprojectsOf(queue[i], all))
      if (!seen.has(c.id)) {
        seen.add(c.id);
        queue.push(c.id);
      }
  return queue.slice(1);
}

/** May `childId` become a subproject of `mainId`? (The database enforces it too.) */
export const canBeSubprojectOf = (
  childId: string,
  mainId: string,
  all: Node[],
): boolean =>
  childId !== mainId && !descendantIds(childId, all).includes(mainId);

export interface HierarchyMoney {
  direct: Money;
  subprojects: Money;
  total: Money;
  /** Distinct invoices carrying any share of the tree. */
  invoiceCount: number;
  byProject: { id: string; money: Money }[];
}

export function hierarchyMoney(
  rootId: string,
  projects: Node[],
  invoices: Invoice[],
): HierarchyMoney {
  const ids = [rootId, ...descendantIds(rootId, projects)];
  const invoiceIds = new Set<string>();
  const byProject = ids.map((id) => {
    const f = projectFinancials(invoices, id);
    for (const r of f.invoices) invoiceIds.add(r.invoice.id);
    return { id, money: f.totals };
  });
  return {
    direct: byProject[0].money,
    subprojects: sumMoney(byProject.slice(1).map((x) => x.money)),
    total: sumMoney(byProject.map((x) => x.money)),
    invoiceCount: invoiceIds.size,
    byProject,
  };
}
