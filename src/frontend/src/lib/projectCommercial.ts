import type { Invoice, MasterPO, Project, Quotation } from "../types";
import { referenceLabel } from "./invoiceReferences";

// A project's commercial documents, found ONLY through real relationships —
// never by comparing names or numbers. Each document appears once.

export interface ProjectCommercial {
  quotations: Quotation[];
  invoices: Invoice[];
  customerPOs: MasterPO[];
}

/** Every project an invoice belongs to — its header project and each line's
 *  project — each once, header first. */
export const invoiceProjectIds = (inv: Invoice): string[] => [
  ...new Set(
    [inv.projectId, ...(inv.lineItems ?? []).map((li) => li.projectId)].filter(
      (id): id is string => !!id,
    ),
  ),
];

/** Names of the projects an invoice belongs to, unique, in invoiceProjectIds order. */
export const invoiceProjectNames = (
  inv: Invoice,
  projects: Pick<Project, "id" | "projectName">[],
): string[] =>
  invoiceProjectIds(inv).flatMap((id) => {
    const name = projects.find((p) => p.id === id)?.projectName;
    return name ? [name] : [];
  });

export const touchesProject = (inv: Invoice, projectId: string) =>
  invoiceProjectIds(inv).includes(projectId);

export function projectCommercial(
  projectId: string,
  project: Pick<Project, "pos"> | undefined,
  all: { quotations: Quotation[]; invoices: Invoice[]; masterPOs: MasterPO[] },
): ProjectCommercial {
  const invoices = all.invoices.filter((i) => touchesProject(i, projectId));

  // Customer POs reach a project three ways: the project's linked POs
  // (project_purchase_orders), the PO's own project_id (POs received with no
  // quotation), and a PO referenced by one of the project's invoices.
  const poIds = new Set<string>();
  const sharedIds = new Set(
    (project?.pos ?? []).map((p) => p.sharedPoId).filter(Boolean),
  );
  for (const po of all.masterPOs)
    if (po.projectId === projectId || sharedIds.has(po.sharedPoId))
      poIds.add(po.id);
  for (const inv of invoices)
    for (const ref of inv.purchaseOrders ?? [])
      if (ref.masterPoId) poIds.add(ref.masterPoId);
  const customerPOs = all.masterPOs.filter((p) => poIds.has(p.id));

  // A quotation belongs when it names the project, or is the quotation one of
  // the project's customer POs was recorded against.
  const qIds = new Set(
    customerPOs.map((p) => p.quotationId).filter((q): q is string => !!q),
  );
  const quotations = all.quotations.filter(
    (q) => q.projectId === projectId || qIds.has(q.id),
  );
  return { quotations, invoices, customerPOs };
}

/** "PO No: 4500012345 · Work Order: WO-7" — what the customer called this invoice. */
export function invoiceReferenceSummary(inv: Invoice): string {
  return (inv.purchaseOrders ?? [])
    .filter((r) => r.poNumber.trim())
    .map((r) => `${referenceLabel(r)}: ${r.poNumber}`)
    .join(" · ");
}
