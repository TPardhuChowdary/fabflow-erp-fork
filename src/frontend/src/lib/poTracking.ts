// Customer PO coverage, derived from real links only: PO lines that name the
// project (or POs recorded against the quotation), plus project PO quantities
// whose customer PO contributed no line (so nothing is counted twice).
import type {
  MasterPO,
  PoFollowup,
  PoStatus,
  Project,
  Quotation,
} from "../types";

export interface PoCoverage {
  orderedQty: number;
  receivedQty: number;
  pendingQty: number;
  /** 0..1; undefined when no ordered quantity is recorded. */
  coverage?: number;
  receivedValue: number;
  poNumbers: string[];
}

function finish(
  orderedQty: number,
  receivedQty: number,
  receivedValue: number,
  poNumbers: string[],
): PoCoverage {
  return {
    orderedQty,
    receivedQty,
    pendingQty: Math.max(orderedQty - receivedQty, 0),
    coverage:
      orderedQty > 0 ? Math.min(receivedQty / orderedQty, 1) : undefined,
    receivedValue: Math.round(receivedValue * 100) / 100,
    poNumbers: [...new Set(poNumbers.filter(Boolean))],
  };
}

export function projectPoCoverage(
  project: Pick<Project, "id" | "orderedQuantity" | "totalQty" | "pos">,
  masterPOs: MasterPO[],
): PoCoverage {
  let qty = 0;
  let value = 0;
  const numbers: string[] = [];
  const counted = new Set<string>();
  for (const po of masterPOs) {
    const items = po.items ?? [];
    // lines that name this project; a PO recorded on the project itself
    // counts its lines that name no other project
    const mine = items.filter(
      (i) =>
        i.projectId === project.id ||
        (!i.projectId && po.projectId === project.id),
    );
    if (mine.length === 0) continue;
    for (const i of mine) {
      qty += i.quantity;
      value += i.quantity * i.unitPrice;
    }
    numbers.push(po.poNumber);
    if (po.sharedPoId) counted.add(po.sharedPoId);
  }
  for (const p of project.pos ?? []) {
    if (p.sharedPoId && counted.has(p.sharedPoId)) continue;
    qty += p.quantity || 0;
    numbers.push(p.poNumber);
  }
  return finish(
    project.orderedQuantity ?? project.totalQty ?? 0,
    qty,
    value,
    numbers,
  );
}

export function quotationPoCoverage(
  q: Pick<Quotation, "id" | "lineItems">,
  masterPOs: MasterPO[],
): PoCoverage {
  const pos = masterPOs.filter((p) => p.quotationId === q.id);
  const lines = pos.flatMap((p) => p.items ?? []);
  return finish(
    (q.lineItems ?? []).reduce((s, l) => s + (Number(l.qty) || 0), 0),
    lines.reduce((s, i) => s + i.quantity, 0),
    lines.reduce((s, i) => s + i.quantity * i.unitPrice, 0),
    pos.map((p) => p.poNumber),
  );
}

export const PO_STATUS_LABEL: Record<PoStatus, string> = {
  received: "Received",
  awaiting_customer: "Awaiting Customer",
  action_required: "Action Required From Our Side",
  partially_received: "Partially Received",
  not_required: "Not Required",
};

/** Real PO quantities win over the hand-set status. undefined = nothing recorded. */
export function effectivePoStatus(
  c: PoCoverage,
  followup?: Pick<PoFollowup, "status">,
): PoStatus | undefined {
  if (followup?.status === "not_required") return "not_required";
  if (c.receivedQty > 0 && c.orderedQty > 0)
    return c.receivedQty >= c.orderedQty ? "received" : "partially_received";
  return followup?.status ?? (c.poNumbers.length ? "received" : undefined);
}

export function poOverdue(
  status: PoStatus | undefined,
  f: Pick<PoFollowup, "expectedPoDate" | "followUpDate"> | undefined,
  today: string,
): { poOverdue: boolean; followUpDue: boolean } {
  const open = status !== "received" && status !== "not_required";
  return {
    poOverdue: open && !!f?.expectedPoDate && f.expectedPoDate < today,
    followUpDue: open && !!f?.followUpDate && f.followUpDate <= today,
  };
}
