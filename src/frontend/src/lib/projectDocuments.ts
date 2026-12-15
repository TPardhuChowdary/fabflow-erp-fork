import type {
  CompanyPO,
  DeliveryChallan,
  DesignFile,
  Invoice,
  JobCard,
  MasterPO,
  Payment,
  Project,
  Quotation,
} from "../types";
import { todayIST } from "./businessDate";
import { allocateInvoice } from "./invoiceFinancials";
import { projectCommercial } from "./projectCommercial";

// The ONE list behind a project's Related Documents tab. Every row is a real
// record reached through a real relationship (a project id, a link row, a
// customer-PO reference, an invoice the project belongs to) - never a name or
// number match - and appears exactly once, keyed `kind:id`.
//
// Two values per row, never mixed up:
//   fullValue     the whole document
//   projectValue  this project's share of it (invoices/payments through the same
//                 allocateInvoice engine the project, customer and export screens
//                 use; quotations through it too). Undefined = no split is
//                 recorded, so none is invented.
// Only invoices carry the project's money totals, and those come straight from
// projectFinancials(), so a document is never counted twice.

export type DocKind =
  | "quotation"
  | "customerPO"
  | "companyPO"
  | "invoice"
  | "deliveryChallan"
  | "ewayBill"
  | "payment"
  | "other";

export const DOC_KIND_LABEL: Record<DocKind, string> = {
  quotation: "Quotations",
  customerPO: "Customer POs",
  companyPO: "Company POs",
  invoice: "Invoices",
  deliveryChallan: "Delivery Challans",
  ewayBill: "E-Way Bills",
  payment: "Payments",
  other: "Other",
};

export type DocSource =
  | "quotation"
  | "masterPO"
  | "companyPO"
  | "invoice"
  | "deliveryChallan"
  | "ewayBill"
  | "payment"
  | "jobCard"
  | "designFile";

export interface ProjectDocRow {
  /** `${source}:${id}` - unique, stable. */
  key: string;
  kind: DocKind;
  source: DocSource;
  /** The record's own id (an E-Way Bill row carries its invoice's id). */
  id: string;
  number: string;
  /** YYYY-MM-DD, or "" when the record has none. */
  date: string;
  status: string;
  fullValue?: number;
  projectValue?: number;
  /** Other projects this same document also serves. */
  sharedWith: number;
  /** How it reached this project. */
  via: string;
  detail?: string;
}

export interface ProjectDocData {
  quotations: Quotation[];
  invoices: Invoice[];
  masterPOs: MasterPO[];
  companyPOs: CompanyPO[];
  deliveryChallans: DeliveryChallan[];
  payments: Payment[];
  jobCards: JobCard[];
  designFiles: DesignFile[];
  /** The project itself: its linked customer POs (project.pos) are one way a PO reaches it. */
  project?: Pick<Project, "pos">;
  /** company_po_projects: company PO id -> every project it is linked to. */
  companyPoLinks: Record<string, string[]>;
}

/** Which kinds the user may see; a kind not listed is left out entirely. */
export type DocAccess = Partial<Record<DocKind, boolean>>;

const ist = (ts?: number) => (ts ? todayIST(new Date(ts)) : "");
const otherCount = (ids: string[], projectId: string) =>
  new Set(ids.filter((id) => id && id !== projectId)).size;

/** A quotation's share through the invoice engine: header project on lines with none. */
const quotationShare = (q: Quotation, projectId: string): number | undefined =>
  allocateInvoice({
    projectId: q.projectId,
    lineItems: q.lineItems,
    subtotal: q.subtotal,
    totalAmount: q.totalAmount,
    paidAmount: 0,
  } as unknown as Invoice).get(projectId)?.gross;

export function buildProjectDocuments(
  projectId: string,
  data: ProjectDocData,
  access: DocAccess,
): ProjectDocRow[] {
  const rows: ProjectDocRow[] = [];
  const add = (r: ProjectDocRow) => {
    if (access[r.kind]) rows.push(r);
  };
  const commercial = projectCommercial(projectId, data.project, {
    quotations: data.quotations,
    invoices: data.invoices,
    masterPOs: data.masterPOs,
  });
  const { invoices } = commercial;
  // projectCommercial finds customer POs by header project, project link and
  // invoice reference, and quotations by header project or PO. A PO or
  // quotation LINE can also belong to the project (line-item association), so
  // add those - and the quotation a line-linked PO was recorded against -
  // once each.
  const lineLinked = data.masterPOs.filter((po) =>
    po.items?.some((i) => i.projectId === projectId),
  );
  const customerPOs = [
    ...commercial.customerPOs,
    ...lineLinked.filter(
      (p) => !commercial.customerPOs.some((c) => c.id === p.id),
    ),
  ];
  const quotations = [
    ...commercial.quotations,
    ...data.quotations.filter(
      (q) =>
        !commercial.quotations.some((c) => c.id === q.id) &&
        (q.lineItems.some((l) => l.projectId === projectId) ||
          lineLinked.some((p) => p.quotationId === q.id)),
    ),
  ];

  for (const q of quotations) {
    const ids = [
      q.projectId ?? "",
      ...q.lineItems.map((l) => l.projectId ?? ""),
    ];
    add({
      key: `quotation:${q.id}`,
      kind: "quotation",
      source: "quotation",
      id: q.id,
      number: q.qtNo,
      date: q.quotationDate || ist(q.createdAt),
      status: q.status,
      fullValue: q.totalAmount,
      projectValue: quotationShare(q, projectId),
      sharedWith: otherCount(ids, projectId),
      via:
        q.projectId === projectId ||
        q.lineItems.some((l) => l.projectId === projectId)
          ? "Project"
          : "Customer PO",
    });
  }

  for (const po of customerPOs) {
    const items = po.items ?? [];
    const line = (i: (typeof items)[number]) => i.quantity * i.unitPrice;
    const mine = items.filter(
      (i) => (i.projectId || po.projectId) === projectId,
    );
    add({
      key: `masterPO:${po.id}`,
      kind: "customerPO",
      source: "masterPO",
      id: po.id,
      number: po.poNumber,
      date: po.poDate,
      status: po.status,
      fullValue: items.length
        ? items.reduce((a, i) => a + line(i), 0)
        : undefined,
      projectValue: mine.length
        ? mine.reduce((a, i) => a + line(i), 0)
        : undefined,
      sharedWith: otherCount(
        [po.projectId ?? "", ...items.map((i) => i.projectId ?? "")],
        projectId,
      ),
      via: mine.length || po.projectId === projectId ? "Project" : "Linked",
      detail: po.files?.length ? `${po.files.length} file(s)` : undefined,
    });
  }

  for (const po of data.companyPOs) {
    const linked = data.companyPoLinks[po.id];
    if (!linked?.includes(projectId)) continue;
    add({
      key: `companyPO:${po.id}`,
      kind: "companyPO",
      source: "companyPO",
      id: po.id,
      number: po.cpoNumber,
      date: ist(po.createdAt),
      status: po.status,
      fullValue: po.grandTotal,
      // No split is recorded for a company PO shared by several projects.
      projectValue: linked.length === 1 ? po.grandTotal : undefined,
      sharedWith: otherCount(linked, projectId),
      via: "Linked",
      detail: po.vendorName,
    });
  }

  for (const inv of invoices) {
    const share = allocateInvoice(inv).get(projectId);
    const proforma = (inv.invoiceType ?? "tax") === "proforma";
    add({
      key: `invoice:${inv.id}`,
      kind: "invoice",
      source: "invoice",
      id: inv.id,
      number: inv.invNo,
      date: inv.invoiceDate,
      status: proforma ? "Proforma" : inv.status,
      fullValue: inv.totalAmount,
      projectValue: share?.gross,
      sharedWith: otherCount(
        [
          inv.projectId ?? "",
          ...(inv.lineItems ?? []).map((l) => l.projectId ?? ""),
        ],
        projectId,
      ),
      via:
        inv.projectId === projectId ||
        (inv.lineItems ?? []).some((l) => l.projectId === projectId)
          ? "Project"
          : "Customer PO",
      detail: share
        ? `Received ${share.paid.toLocaleString("en-IN")}`
        : undefined,
    });
    if (inv.ewayBillDocument) {
      const doc = inv.ewayBillDocument;
      add({
        key: `ewayBill:${inv.id}`,
        kind: "ewayBill",
        source: "ewayBill",
        id: inv.id,
        number: doc.ewayBillNo || doc.name,
        date: doc.validUpto ?? "",
        status: !doc.validUpto
          ? "Attached"
          : doc.validUpto < todayIST()
            ? "Expired"
            : "Valid",
        sharedWith: 0,
        via: "Invoice",
        detail: inv.invNo,
      });
    }
  }

  const byInvoice = new Map(invoices.map((i) => [i.id, i]));
  for (const p of data.payments) {
    const inv = byInvoice.get(p.invoiceId);
    if (!inv) continue;
    add({
      key: `payment:${p.id}`,
      kind: "payment",
      source: "payment",
      id: p.id,
      number: p.referenceNo || `${p.mode} payment`,
      date: p.paymentDate,
      status: p.mode,
      fullValue: p.amount,
      // This payment spread over the invoice's projects exactly as the invoice is.
      projectValue: allocateInvoice({ ...inv, paidAmount: p.amount }).get(
        projectId,
      )?.paid,
      sharedWith: otherCount(
        [
          inv.projectId ?? "",
          ...(inv.lineItems ?? []).map((l) => l.projectId ?? ""),
        ],
        projectId,
      ),
      via: "Invoice",
      detail: inv.invNo,
    });
  }

  for (const dc of data.deliveryChallans) {
    const entries = dc.projectEntries ?? [];
    const mine = entries.find((e) => e.projectId === projectId);
    if (dc.projectId !== projectId && !mine) continue;
    const total = entries.reduce((a, e) => a + e.dispatchQty, 0);
    add({
      key: `deliveryChallan:${dc.id}`,
      kind: "deliveryChallan",
      source: "deliveryChallan",
      id: dc.id,
      number: dc.dcNo,
      date: dc.dispatchDate,
      status: dc.status,
      sharedWith: otherCount(
        [dc.projectId ?? "", ...entries.map((e) => e.projectId)],
        projectId,
      ),
      via: "Project",
      detail: mine ? `Dispatched ${mine.dispatchQty} of ${total}` : undefined,
    });
  }

  for (const jc of data.jobCards) {
    if (jc.projectId !== projectId) continue;
    add({
      key: `jobCard:${jc.id}`,
      kind: "other",
      source: "jobCard",
      id: jc.id,
      number: jc.jobNo,
      date: ist(jc.createdAt),
      status: jc.status,
      sharedWith: 0,
      via: "Project",
      detail: "Job Card",
    });
  }
  for (const f of data.designFiles) {
    if (f.projectId !== projectId) continue;
    add({
      key: `designFile:${f.id}`,
      kind: "other",
      source: "designFile",
      id: f.id,
      number: f.fileName,
      date: ist(f.uploadedAt),
      status: "File",
      sharedWith: 0,
      via: "Project",
      detail: "Drawing / design file",
    });
  }

  return rows.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
}
