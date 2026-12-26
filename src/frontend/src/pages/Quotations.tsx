import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { type QuotationPrefill, linkQuotation } from "@/lib/assistantWorkflows";
import {
  allocateDocumentNumber,
  renameDocumentNumber,
  validateManualNumberEdit,
} from "@/lib/documentNumbering";
import { quotationShareDoc } from "@/lib/share/builders";
import { openShare } from "@/lib/share/shareStore";
import { GST_HALF_RATE, IGST_RATE, computeGstIgstTax } from "@/lib/taxCalc";
import {
  Copy,
  Download,
  Edit2,
  Eye,
  GitBranch,
  Layers,
  Plus,
  Printer,
  Receipt,
  Share2,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import { ShieldOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";
import { useAuth } from "../AuthContext";
import { ConfirmDeleteDialog } from "../components/ConfirmDeleteDialog";
import { QuotationToDcDialog } from "../components/ConversionDialogs";
import { CustomerSelect } from "../components/CustomerSelect";
import { ItemText } from "../components/ItemText";
import { LineDescription } from "../components/LineDescription";
import { ProjectMultiSelect } from "../components/ProjectMultiSelect";
import { QuotationPrintView } from "../components/QuotationPrintView";
import type { RelatedDocumentGroup } from "../components/RelatedDocuments";
import { RelatedDocuments } from "../components/RelatedDocuments";
import { StatusBadge } from "../components/StatusBadge";
import { TermsPicker } from "../components/TermsPicker";
import { RowActions } from "../components/ui/row-actions";
import { useTermsLibrary } from "../hooks/useTermsLibrary";
import { resolveHsn } from "../lib/defaultHsn";
import {
  type RelatedDocument,
  getQuotationRelatedDocumentsRemote,
} from "../lib/documentConversionApi";
import { QuotationDocContent } from "../lib/documentRenderers";
import {
  printDocument,
  handleDownload as triggerDownload,
} from "../lib/documentUtils";
import {
  effectiveQuotationTerms,
  highlightedNotes,
} from "../lib/termsConditions";
import { categoryLabel } from "../lib/workSpecs";

import { todayIST } from "@/lib/businessDate";
import { PoTrackingButton } from "../components/PoTrackingCard";
import {
  createMasterPORemote,
  createProjectPurchaseOrderRemote,
  createQuotationPurchaseOrderRemote,
} from "../lib/purchaseOrdersApi";
import {
  createQuotationRemote,
  createQuotationRevisionRemote,
  deleteQuotationRemote,
  updateQuotationRemote,
  updateQuotationRevisionRemote,
} from "../lib/quotationsApi";
import {
  generateDocumentFilename,
  getCustomerVisibleName,
  projectsNeedingNewLineItems,
} from "../lib/utils";
import {
  canCreate,
  canDelete,
  canDownload,
  canEdit,
  canPrint,
  canShare,
  canView,
} from "../permissions";
import { useStore } from "../store";
import type {
  LineItem,
  PurchaseAttachment,
  Quotation,
  QuotationHistoryEntry,
  QuotationRevision,
  QuotationStatus,
} from "../types";

const newItem = (hsn = ""): LineItem => ({
  desc: "",
  hsn,
  qty: 1,
  unitPrice: 0,
  amount: 0,
});

const todayStr = () => todayIST();

// §29-31: GST/IGST are opt-in and mutually exclusive; neither applies by
// default (both false → 0 tax, matching "do not auto-apply 18% or any
// tax when neither is selected"). Now shared with Company PO (Task 2) via
// lib/taxCalc.ts instead of being defined here only.
const computeQuotationTax = computeGstIgstTax;

const emptyForm = (defaultTerms = "", hsn = "") => ({
  customerId: "",
  lineItems: [newItem(hsn)],
  applyGST: false,
  applyIGST: false,
  validUntil: "",
  quotationDate: todayStr(),
  terms: effectiveQuotationTerms(defaultTerms),
  notes: "",
});

interface QuotationsProps {
  /** Universal cross-module linking (Master ERP Architecture, Phase 2)
   * — same moduleNavContext.highlightId pattern Invoices.tsx already
   * uses, opening this quotation in the existing view dialog. Distinct
   * from App.tsx's own unrelated selectedQuotation/QuotationPrintView
   * pair (a print preview fed by CustomerHistory) — this is this
   * page's own local dialog state below. */
  highlightQuotationId?: string;
  onViewProject?: (projectId: string) => void;
  /** Phase 4 — Related Documents. Same cross-module navigation
   * mechanism as onViewProject above (App.tsx's navigateToRecord),
   * used only by the read-only "Related Documents" section in the
   * detail dialog below — omitted, rows render as non-clickable info. */
  onViewDeliveryChallan?: (dcId: string) => void;
  onViewInvoice?: (invoiceId: string) => void;
  /** "Create Invoice": open a new, UNSAVED invoice draft pre-filled from this
   * quotation (App.tsx routes to the Invoices form) — nothing is created, and
   * no number used, until that draft is saved. */
  onCreateInvoiceDraft?: (quotationId: string) => void;
  /** An unsaved draft filled from an enquiry email. Prices are left at zero. */
  prefill?: QuotationPrefill;
}

export function Quotations({
  highlightQuotationId,
  onViewProject,
  onViewDeliveryChallan,
  onViewInvoice,
  onCreateInvoiceDraft,
  prefill,
}: QuotationsProps = {}) {
  const {
    quotations,
    quotationRevisions,
    quotationPurchaseOrders,
    customers,
    projects,
    generateDocNo,
    addQuotation,
    updateQuotation,
    deleteQuotation,
    addQuotationRevision,
    updateQuotationRevision,
    addQuotationPurchaseOrder,
    addProjectPO,
    addMasterPO,
    addDeliveryChallan,
    settings,
  } = useStore();
  const { currentUser } = useAuth();
  const termsLibrary = useTermsLibrary();

  const isAdmin = currentUser?.role === "Admin";
  const pCreate = canCreate(currentUser, "quotations");
  const pEdit = canEdit(currentUser, "quotations");
  const pDelete = canDelete(currentUser, "quotations");
  const pView = canView(currentUser, "quotations");
  const pPrint = canPrint(currentUser, "quotations");
  const pDownload = canDownload(currentUser, "quotations");
  const pShare = canShare(currentUser, "quotations");
  // Phase 3 — Document Conversion UI. Matches the RPCs' own permission
  // checks exactly (see convert_quotation_to_dc/convert_quotation_to_
  // invoice in the Phase 2 migration): quotations.view is already
  // implied by pView above (the whole page is gated on it), so the only
  // additional checks needed here are the target document's own create
  // permission.
  const pConvertToDc = canCreate(currentUser, "delivery_challans");
  // The draft opens on the Invoices form, so the user also needs to see it.
  const pConvertToInvoice =
    canCreate(currentUser, "invoices") &&
    canView(currentUser, "invoices") &&
    !!onCreateInvoiceDraft;

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(emptyForm());

  // Edit mode state
  const [editMode, setEditMode] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [forceEdit, setForceEdit] = useState(false);
  // Task 6 - manual document-number editing, kept separate from `form`.
  const [editQtNo, setEditQtNo] = useState("");

  // Quotation detail + Record PO state
  const [printQuotation, setPrintQuotation] = useState<Quotation | null>(null);

  async function handleDownload(q: Quotation) {
    const container = document.createElement("div");
    container.style.cssText =
      "position:fixed;top:0;left:-9999px;width:800px;background:#fff;z-index:9999";
    document.body.appendChild(container);
    const root = createRoot(container);
    const docId = `pdf-content-${q.id}`;
    const cust = (customers || []).find((c) => c.id === q.customerId) ?? null;
    flushSync(() => {
      root.render(
        <QuotationDocContent
          id={docId}
          quotation={q}
          customer={cust}
          settings={settings as unknown as Record<string, string>}
        />,
      );
    });
    try {
      triggerDownload(
        docId,
        generateDocumentFilename(q.qtNo, q.id, {
          label: "Quotation",
          revision: getCurrentRevision(q.id)?.revisionNumber,
        }),
      );
    } catch (e) {
      console.error("DOWNLOAD FAILED", e);
    } finally {
      root.unmount();
      container.remove();
    }
  }

  function handleShare(q: Quotation) {
    const cust = (customers || []).find((c) => c.id === q.customerId) ?? null;
    openShare(
      quotationShareDoc(
        q,
        cust,
        settings as unknown as Record<string, string>,
        getCurrentRevision(q.id)?.revisionNumber,
      ),
    );
  }

  async function handlePrint(q: Quotation) {
    const container = document.createElement("div");
    container.style.cssText =
      "position:fixed;top:0;left:-9999px;width:800px;background:#fff;z-index:9999";
    document.body.appendChild(container);
    const root = createRoot(container);
    const docId = `pdf-content-${q.id}`;
    const cust = (customers || []).find((c) => c.id === q.customerId) ?? null;
    flushSync(() => {
      root.render(
        <QuotationDocContent
          id={docId}
          quotation={q}
          customer={cust}
          settings={settings as unknown as Record<string, string>}
        />,
      );
    });
    const el = document.getElementById(docId);
    const content = el?.innerHTML || "";
    root.unmount();
    container.remove();
    if (!content) return;
    const win = window.open("", "_blank", "width=900,height=650");
    if (!win) return;
    win.document.write(
      `<html><head><title>Quotation</title><style>body{font-family:Arial,sans-serif;padding:20px;color:#000;background:#fff;}table{border-collapse:collapse;width:100%;}@page{size:A4;margin:15mm;}@media print{body{padding:0;}}</style></head><body>${content}</body></html>`,
    );
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 300);
  }
  const [selectedQuotation, setSelectedQuotation] = useState<Quotation | null>(
    null,
  );
  // Phase 3 — Document Conversion UI dialog state.
  const [convertToDcTarget, setConvertToDcTarget] = useState<Quotation | null>(
    null,
  );

  // the enquiry this unsaved draft came from, until it is saved or closed
  const [fromEnquiry, setFromEnquiry] = useState<QuotationPrefill | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per enquiry
  useEffect(() => {
    if (!prefill) return;
    const hsn = resolveHsn(null, settings);
    const base = emptyForm(settings.quotationTerms || "", hsn);
    setForm({
      ...base,
      customerId: prefill.customerId,
      lineItems: prefill.lines.length
        ? prefill.lines.map((l) => ({
            ...newItem(hsn),
            desc: l.desc,
            qty: l.qty,
          }))
        : base.lineItems,
    });
    setEditMode(false);
    setEditingId(null);
    setRevisionMode(false);
    setForceEdit(false);
    setFromEnquiry(prefill);
    setOpen(true);
    const unknown = prefill.lines.filter((l) => !l.qty).length;
    if (unknown) toast.info(`${unknown} line(s) had no quantity in the email.`);
  }, [prefill?.alertId]);

  // closing the form forgets the enquiry, so a later quotation is not linked to it
  // (on closing only: on first render the form is not open yet)
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) setFromEnquiry(null);
    wasOpen.current = open;
  }, [open]);

  useEffect(() => {
    if (!highlightQuotationId) return;
    const match = quotations.find((q) => q.id === highlightQuotationId);
    if (match) setSelectedQuotation(match);
  }, [highlightQuotationId, quotations]);

  // Phase 4 — Related Documents. Fetched fresh via the lineage tables
  // every time the detail dialog opens on a different quotation — never
  // cached, never derived from doc numbers/customer/dates/quantities.
  const [relatedDocsLoading, setRelatedDocsLoading] = useState(false);
  const [relatedDocGroups, setRelatedDocGroups] = useState<
    RelatedDocumentGroup[]
  >([]);
  useEffect(() => {
    if (!selectedQuotation) {
      setRelatedDocGroups([]);
      return;
    }
    let cancelled = false;
    setRelatedDocsLoading(true);
    getQuotationRelatedDocumentsRemote(selectedQuotation.id).then((res) => {
      if (cancelled) return;
      setRelatedDocsLoading(false);
      if (res.status === "success" && res.data) {
        setRelatedDocGroups([
          {
            label: "Delivery Challans",
            docs: res.data.deliveryChallans,
          },
          { label: "Invoices", docs: res.data.invoices },
        ]);
      } else {
        setRelatedDocGroups([]);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedQuotation]);

  function openRelatedDocument(doc: RelatedDocument) {
    if (doc.type === "delivery_challan") onViewDeliveryChallan?.(doc.id);
    else if (doc.type === "invoice") onViewInvoice?.(doc.id);
  }

  const [showRecordPO, setShowRecordPO] = useState(false);
  const [deleteQuotationTarget, setDeleteQuotationTarget] =
    useState<Quotation | null>(null);
  const [poTargetQuotation, setPoTargetQuotation] = useState<Quotation | null>(
    null,
  );
  const [poFiles, setPoFiles] = useState<PurchaseAttachment[]>([]);
  const [poForm, setPoForm] = useState<{ poNumber: string; poDate: string }>({
    poNumber: "",
    poDate: "",
  });
  const [poFormError, setPoFormError] = useState("");
  const [isSavingPO, setIsSavingPO] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [poTargetRevisionId, setPoTargetRevisionId] = useState<string | null>(
    null,
  );

  // Revision-create mode: reuses the New/Edit dialog, but on save it creates
  // a new QuotationRevision instead of updating the quotation in place.
  const [revisionMode, setRevisionMode] = useState(false);

  // All project names for Description dropdown — use customer-visible names
  const sorted = [...(quotations || [])].sort(
    (a, b) => b.createdAt - a.createdAt,
  );

  // Revisions & Purchase Orders — Quotation -> Revisions -> Purchase Orders
  const getRevisionsForQuotation = (quotationId: string) =>
    [...(quotationRevisions || [])]
      .filter((r) => r.quotationId === quotationId)
      .sort((a, b) => b.revisionNumber - a.revisionNumber);
  const getCurrentRevision = (quotationId: string) =>
    (quotationRevisions || []).find(
      (r) => r.quotationId === quotationId && r.isCurrent,
    ) || getRevisionsForQuotation(quotationId)[0];
  const getPOsForRevision = (revisionId: string) =>
    (quotationPurchaseOrders || []).filter(
      (po) => po.revisionId === revisionId,
    );
  const getPOsForQuotation = (quotationId: string) =>
    (quotationPurchaseOrders || []).filter(
      (po) => po.quotationId === quotationId,
    );

  const updateItem = (
    i: number,
    field: keyof LineItem,
    val: string | number,
  ) => {
    setForm((p) => {
      const items = [...p.lineItems];
      items[i] = { ...items[i], [field]: val };
      if (field === "qty" || field === "unitPrice") {
        items[i].amount = items[i].qty * items[i].unitPrice;
      }
      return { ...p, lineItems: items };
    });
  };

  const subtotal = (form.lineItems || []).reduce((s, li) => s + li.amount, 0);
  const { cgstRate, sgstRate, igstRate, cgstAmt, sgstAmt, igstAmt, total } =
    computeQuotationTax(form.applyGST, form.applyIGST, subtotal);

  const openEdit = (q: Quotation) => {
    setForm({
      customerId: q.customerId,
      lineItems: (q.lineItems || []).map((li) => ({ ...li })),
      applyGST: q.applyGST ?? false,
      applyIGST: q.applyIGST ?? false,
      validUntil: q.validUntil || "",
      quotationDate: (q as any).quotationDate || "",
      terms: effectiveQuotationTerms(q.terms),
      notes: highlightedNotes(q.notes, q.terms),
    });
    // Task 6 - manual number editing. Kept as its own state, separate
    // from `form`, since qtNo is otherwise excluded from that type
    // everywhere else in this file (see QuotationWritable).
    setEditQtNo(q.qtNo);
    setEditingId(q.id);
    setEditMode(true);
    setRevisionMode(false);
    setForceEdit(false);
    setOpen(true);
  };

  const openDuplicate = (q: Quotation) => {
    setForm({
      customerId: q.customerId,
      lineItems: (q.lineItems || []).map((li) => ({ ...li })),
      applyGST: q.applyGST ?? false,
      applyIGST: q.applyIGST ?? false,
      validUntil: q.validUntil || "",
      quotationDate: todayStr(),
      terms: effectiveQuotationTerms(q.terms),
      notes: highlightedNotes(q.notes, q.terms),
    });
    setEditingId(null);
    setEditMode(false);
    setRevisionMode(false);
    setForceEdit(false);
    setOpen(true);
  };

  const openCreateRevision = (q: Quotation) => {
    const current = getCurrentRevision(q.id);
    setForm({
      customerId: q.customerId,
      lineItems: (current?.lineItems ?? q.lineItems ?? []).map((li) => ({
        ...li,
      })),
      applyGST: current?.applyGST ?? q.applyGST ?? false,
      applyIGST: current?.applyIGST ?? q.applyIGST ?? false,
      validUntil: current?.validUntil ?? q.validUntil ?? "",
      quotationDate: todayStr(),
      terms: effectiveQuotationTerms(current?.terms ?? q.terms),
      notes: highlightedNotes(
        current?.notes ?? q.notes,
        current?.terms ?? q.terms,
      ),
    });
    setEditingId(q.id);
    setEditMode(false);
    setRevisionMode(true);
    setForceEdit(false);
    setOpen(true);
  };

  const resetForm = () => {
    setForm(emptyForm());
    setEditMode(false);
    setEditingId(null);
    setRevisionMode(false);
    setForceEdit(false);
    setEditQtNo("");
  };

  const handleSave = async () => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      if ((editMode || revisionMode) && !pEdit) {
        alert("Access restricted");
        return;
      }
      if (!editMode && !revisionMode && !pCreate) {
        alert("Access restricted");
        return;
      }
      if (!form.customerId) {
        toast.error("Select a customer");
        return;
      }

      const subtotalVal = (form.lineItems || []).reduce(
        (s, li) => s + li.amount,
        0,
      );
      const taxVal = computeQuotationTax(
        form.applyGST,
        form.applyIGST,
        subtotalVal,
      );
      const totalVal = taxVal.total;

      if (revisionMode && editingId) {
        const existing = (quotations || []).find((q) => q.id === editingId);
        if (!existing) return;
        const previousRevision = getCurrentRevision(editingId);
        const nextRevisionNumber = (previousRevision?.revisionNumber ?? 0) + 1;

        if (previousRevision) {
          const flipResult = await updateQuotationRevisionRemote({
            ...previousRevision,
            isCurrent: false,
          });
          if (flipResult.status === "unauthenticated") {
            toast.error("Not signed in to the server - revision was not saved");
            return;
          }
          if (flipResult.status === "denied" || flipResult.status === "error") {
            toast.error(flipResult.error ?? "Could not save revision");
            return;
          }
          if (flipResult.data) {
            updateQuotationRevision({
              ...flipResult.data,
              createdBy: previousRevision.createdBy,
            });
          }
        }

        const revResult = await createQuotationRevisionRemote({
          quotationId: editingId,
          revisionNumber: nextRevisionNumber,
          revisionDate: todayStr(),
          lineItems: form.lineItems,
          subtotal: subtotalVal,
          applyGST: form.applyGST,
          applyIGST: form.applyIGST,
          cgstRate: taxVal.cgstRate,
          sgstRate: taxVal.sgstRate,
          igstRate: taxVal.igstRate,
          cgstAmt: taxVal.cgstAmt,
          sgstAmt: taxVal.sgstAmt,
          igstAmt: taxVal.igstAmt,
          totalAmount: totalVal,
          validUntil: form.validUntil,
          terms: form.terms,
          notes: form.notes,
          status: "Draft",
          isCurrent: true,
        });
        if (revResult.status === "unauthenticated") {
          toast.error("Not signed in to the server - revision was not saved");
          return;
        }
        if (revResult.status === "denied" || revResult.status === "error") {
          toast.error(revResult.error ?? "Could not create revision");
          return;
        }
        if (!revResult.data) {
          toast.error("Could not create revision");
          return;
        }
        addQuotationRevision({
          ...revResult.data,
          createdBy: currentUser?.username,
        });

        // Mirror the new current revision onto the Quotation record itself
        // so printing, PDF export, and duplicate keep reading unchanged.
        const qResult = await updateQuotationRemote({
          id: editingId,
          customerId: existing.customerId,
          projectId: existing.projectId,
          lineItems: form.lineItems,
          subtotal: subtotalVal,
          applyGST: form.applyGST,
          applyIGST: form.applyIGST,
          cgstRate: taxVal.cgstRate,
          sgstRate: taxVal.sgstRate,
          igstRate: taxVal.igstRate,
          cgstAmt: taxVal.cgstAmt,
          sgstAmt: taxVal.sgstAmt,
          igstAmt: taxVal.igstAmt,
          totalAmount: totalVal,
          validUntil: form.validUntil,
          quotationDate: existing.quotationDate,
          terms: form.terms,
          notes: form.notes,
          status: "Draft",
          history: existing.history,
          approvedAt: undefined,
        });
        if (qResult.status === "success" && qResult.data) {
          updateQuotation({
            ...qResult.data,
            approvedBy: undefined,
            recordedPO: existing.recordedPO,
          });
        }
        toast.success(`Revision ${nextRevisionNumber} created`);
      } else if (editMode && editingId) {
        const existing = (quotations || []).find((q) => q.id === editingId);
        if (!existing) return;
        const currentVersion = existing.version || 1;
        const historyEntry: QuotationHistoryEntry = {
          version: currentVersion,
          updatedAt: Date.now(),
          snapshot: { ...existing } as Record<string, unknown>,
        };
        const newHistory = [...(existing.history || []), historyEntry].slice(
          -10,
        );

        // Task 6 - validate the manually-edited number BEFORE any write,
        // so an invalid/malformed number never partially saves anything.
        const qtNoChanged = editQtNo.trim() !== existing.qtNo;
        if (qtNoChanged) {
          const validation = validateManualNumberEdit(editQtNo, existing.qtNo);
          if (!validation.ok) {
            toast.error(validation.error);
            return;
          }
        }

        const result = await updateQuotationRemote({
          id: editingId,
          customerId: form.customerId,
          projectId: existing.projectId,
          lineItems: form.lineItems,
          subtotal: subtotalVal,
          applyGST: form.applyGST,
          applyIGST: form.applyIGST,
          cgstRate: taxVal.cgstRate,
          sgstRate: taxVal.sgstRate,
          igstRate: taxVal.igstRate,
          cgstAmt: taxVal.cgstAmt,
          sgstAmt: taxVal.sgstAmt,
          igstAmt: taxVal.igstAmt,
          totalAmount: totalVal,
          validUntil: form.validUntil,
          quotationDate: form.quotationDate,
          terms: form.terms,
          notes: form.notes,
          status: existing.status,
          history: newHistory,
          approvedAt: existing.approvedAt,
        });
        if (result.status === "unauthenticated") {
          toast.error("Not signed in to the server - quotation was not saved");
          return;
        }
        if (result.status === "denied" || result.status === "error") {
          toast.error(result.error ?? "Could not save quotation");
          return;
        }
        if (!result.data) {
          toast.error("Could not save quotation");
          return;
        }
        let savedQuotation = result.data;
        updateQuotation({
          ...savedQuotation,
          approvedBy: existing.approvedBy,
          recordedPO: existing.recordedPO,
        });

        // Hardening pass - number+counter are now one atomic RPC call
        // (rename_document_number): qtNo is still a separate write from
        // the main fields update above (structurally excluded from
        // updateQuotationRemote/QuotationWritable), so that boundary is
        // unchanged and still honestly not atomic with the main save -
        // but the rename itself and the counter advance are now
        // guaranteed atomic with each other (single DB transaction): if
        // the rename fails (e.g. duplicate), the counter is never
        // touched.
        if (qtNoChanged) {
          const renameResult = await renameDocumentNumber(
            "QT",
            editingId,
            editQtNo.trim(),
          );
          if (renameResult.status !== "success") {
            toast.error(
              renameResult.error ??
                "Quotation saved, but the number could not be changed.",
            );
          } else {
            savedQuotation = { ...savedQuotation, qtNo: editQtNo.trim() };
            updateQuotation({
              ...savedQuotation,
              approvedBy: existing.approvedBy,
              recordedPO: existing.recordedPO,
            });
          }
        }

        // Keep the current revision's snapshot in sync with the same edit
        // (dates/notes/tax-rate corrections on the current, unaccepted
        // revision) so the Revisions panel never shows stale data.
        const current = getCurrentRevision(editingId);
        if (current) {
          const revUpdateResult = await updateQuotationRevisionRemote({
            ...current,
            lineItems: form.lineItems,
            subtotal: subtotalVal,
            applyGST: form.applyGST,
            applyIGST: form.applyIGST,
            cgstRate: taxVal.cgstRate,
            sgstRate: taxVal.sgstRate,
            igstRate: taxVal.igstRate,
            cgstAmt: taxVal.cgstAmt,
            sgstAmt: taxVal.sgstAmt,
            igstAmt: taxVal.igstAmt,
            totalAmount: totalVal,
            validUntil: form.validUntil,
            terms: form.terms,
            notes: form.notes,
          });
          if (revUpdateResult.status === "success" && revUpdateResult.data) {
            updateQuotationRevision({
              ...revUpdateResult.data,
              createdBy: current.createdBy,
            });
          }
        }
        toast.success("Quotation updated");
      } else {
        // quotations.valid_until is a real NOT NULL DB column - enforce it
        // here at the boundary rather than letting a blank value reach the
        // server as an unhelpful date-syntax error (Phase E.1).
        if (!form.validUntil) {
          toast.error("Set a Valid Until date.");
          return;
        }
        // Task 5 - centralized, DB-atomic numbering (allocate_document_
        // number RPC) is now the primary source; generateDocNo("QT")'s
        // local per-browser counter is only a fallback if the RPC call
        // itself fails (e.g. offline), so quotation creation still works
        // - createQuotationRemote's own existing retry-on-conflict logic
        // (computeNextQtNumber) remains as a second safety net either way.
        const numberResult = await allocateDocumentNumber("QT");
        const qtNo =
          numberResult.status === "success" && numberResult.data
            ? numberResult.data.formattedNumber
            : generateDocNo("QT");
        const createResult = await createQuotationRemote({
          qtNo,
          customerId: form.customerId,
          projectId: undefined,
          lineItems: form.lineItems,
          subtotal: subtotalVal,
          applyGST: form.applyGST,
          applyIGST: form.applyIGST,
          cgstRate: taxVal.cgstRate,
          sgstRate: taxVal.sgstRate,
          igstRate: taxVal.igstRate,
          cgstAmt: taxVal.cgstAmt,
          sgstAmt: taxVal.sgstAmt,
          igstAmt: taxVal.igstAmt,
          totalAmount: totalVal,
          validUntil: form.validUntil,
          quotationDate: form.quotationDate,
          terms: form.terms,
          notes: form.notes,
          status: "Draft",
          history: [],
        });
        if (createResult.status === "unauthenticated") {
          toast.error(
            "Not signed in to the server - quotation was not created",
          );
          return;
        }
        if (
          createResult.status === "denied" ||
          createResult.status === "error"
        ) {
          toast.error(createResult.error ?? "Could not create quotation");
          return;
        }
        if (!createResult.data) {
          toast.error("Could not create quotation");
          return;
        }
        const newQuotation = createResult.data;
        addQuotation(newQuotation);
        if (fromEnquiry)
          await linkQuotation(
            { ...fromEnquiry, customerId: newQuotation.customerId },
            newQuotation.id,
            newQuotation.qtNo,
          ).catch(() =>
            toast.error(
              "Quotation saved, but it was not linked to the enquiry. Link it from the Assistant Inbox.",
            ),
          );

        // Every quotation always has Revision 1.
        const revResult = await createQuotationRevisionRemote({
          quotationId: newQuotation.id,
          revisionNumber: 1,
          revisionDate: form.quotationDate || todayStr(),
          lineItems: form.lineItems,
          subtotal: subtotalVal,
          applyGST: form.applyGST,
          applyIGST: form.applyIGST,
          cgstRate: taxVal.cgstRate,
          sgstRate: taxVal.sgstRate,
          igstRate: taxVal.igstRate,
          cgstAmt: taxVal.cgstAmt,
          sgstAmt: taxVal.sgstAmt,
          igstAmt: taxVal.igstAmt,
          totalAmount: totalVal,
          validUntil: form.validUntil,
          terms: form.terms,
          notes: form.notes,
          status: "Draft",
          isCurrent: true,
        });
        if (revResult.status === "success" && revResult.data) {
          addQuotationRevision({
            ...revResult.data,
            createdBy: currentUser?.username,
          });
        } else {
          toast.error(
            `Quotation ${qtNo} was created, but its Revision 1 could not be saved: ${revResult.error ?? revResult.status}`,
          );
        }
        toast.success(`Quotation ${qtNo} created`);
      }

      setOpen(false);
      resetForm();
    } finally {
      setIsSaving(false);
    }
  };

  const updateStatus = async (id: string, status: QuotationStatus) => {
    if (!pEdit) {
      toast.error("Access restricted: edit permission required");
      return;
    }
    const q = (quotations || []).find((x) => x.id === id);
    if (!q) return;
    const recordApproval = status === "Accepted";
    const approvedAt = recordApproval ? Date.now() : q.approvedAt;
    const result = await updateQuotationRemote(
      {
        id,
        customerId: q.customerId,
        projectId: q.projectId,
        lineItems: q.lineItems,
        subtotal: q.subtotal,
        applyGST: q.applyGST,
        applyIGST: q.applyIGST,
        cgstRate: q.cgstRate,
        sgstRate: q.sgstRate,
        igstRate: q.igstRate,
        cgstAmt: q.cgstAmt,
        sgstAmt: q.sgstAmt,
        igstAmt: q.igstAmt,
        totalAmount: q.totalAmount,
        validUntil: q.validUntil,
        quotationDate: q.quotationDate,
        terms: q.terms,
        notes: q.notes,
        status,
        history: q.history,
        approvedAt,
      },
      recordApproval,
    );
    if (result.status === "unauthenticated") {
      toast.error("Not signed in to the server - status was not updated");
      return;
    }
    if (result.status === "denied" || result.status === "error") {
      toast.error(result.error ?? "Could not update status");
      return;
    }
    if (!result.data) {
      toast.error("Could not update status");
      return;
    }
    updateQuotation({
      ...result.data,
      approvedBy: recordApproval
        ? currentUser?.username || "unknown"
        : q.approvedBy,
      recordedPO: q.recordedPO,
    });
    toast.success("Status updated");
  };

  const fmt = (n: number) => `\u20b9${n.toLocaleString("en-IN")}`;

  // Handle multi-file PO upload — convert each to base64
  const handlePoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const readers = files.map(
      (file) =>
        new Promise<PurchaseAttachment>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => {
            resolve({
              ref: reader.result as string,
              type: file.type === "application/pdf" ? "pdf" : "image",
              name: file.name,
            });
          };
          reader.readAsDataURL(file);
        }),
    );
    Promise.all(readers).then((attachments) => {
      setPoFiles((prev) => [...prev, ...attachments]);
    });
  };

  const handleRecordPO = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isSavingPO) return;
    setIsSavingPO(true);
    try {
      if (!pEdit) {
        alert("Access restricted");
        return;
      }
      if (!poTargetQuotation || !poForm.poNumber.trim() || !poForm.poDate) {
        setPoFormError("PO Number and PO Date are required.");
        return;
      }

      const targetRevisionId =
        poTargetRevisionId || getCurrentRevision(poTargetQuotation.id)?.id;
      if (!targetRevisionId) {
        setPoFormError(
          "This quotation has no active revision to record a PO against.",
        );
        return;
      }

      // Find all projects that match line item descriptions
      const matchedItems = (poTargetQuotation.lineItems || []).filter((item) =>
        (projects || []).some(
          (p) =>
            getCustomerVisibleName(p).trim().toLowerCase() ===
              item.desc.trim().toLowerCase() ||
            p.projectName.trim().toLowerCase() ===
              item.desc.trim().toLowerCase(),
        ),
      );

      if (matchedItems.length === 0) {
        setPoFormError(
          "No matching projects found for the items in this quotation.",
        );
        return;
      }

      // Duplicate check: this exact PO number already recorded for this
      // quotation (independent PO records now allow many POs per quotation —
      // this only blocks re-entering the same PO number twice).
      const duplicatePoNumber = getPOsForQuotation(poTargetQuotation.id).some(
        (po) =>
          po.poNumber.trim().toLowerCase() ===
          poForm.poNumber.trim().toLowerCase(),
      );
      if (duplicatePoNumber) {
        setPoFormError(
          `PO number "${poForm.poNumber.trim()}" is already recorded for this quotation.`,
        );
        return;
      }

      // Create master PO first - its real DB id is the FK every child
      // row below links through (replaces the old fabricated sharedPoId).
      const masterResult = await createMasterPORemote({
        poNumber: poForm.poNumber.trim(),
        poDate: poForm.poDate,
        customerId: poTargetQuotation.customerId,
        quotationId: poTargetQuotation.id,
        files: poFiles,
        status: "Open",
      });
      if (masterResult.status === "unauthenticated") {
        toast.error("Not signed in to the server - PO was not recorded");
        return;
      }
      if (masterResult.status === "denied" || masterResult.status === "error") {
        toast.error(masterResult.error ?? "Could not record PO");
        return;
      }
      if (!masterResult.data) {
        toast.error("Could not record PO");
        return;
      }
      const masterPO = masterResult.data;
      addMasterPO(masterPO);

      // Create derived project PO entries
      let projectPoFailures = 0;
      for (const item of matchedItems) {
        const matchedProject = (projects || []).find(
          (p) =>
            getCustomerVisibleName(p).trim().toLowerCase() ===
              item.desc.trim().toLowerCase() ||
            p.projectName.trim().toLowerCase() ===
              item.desc.trim().toLowerCase(),
        );
        if (!matchedProject) continue;
        const ppoResult = await createProjectPurchaseOrderRemote({
          projectId: matchedProject.id,
          masterPoId: masterPO.id,
          quotationId: poTargetQuotation.id,
          poNumber: poForm.poNumber.trim(),
          poDate: poForm.poDate,
          quantity: item.qty,
          status: "Open",
        });
        if (ppoResult.status === "success" && ppoResult.data) {
          addProjectPO(ppoResult.data.projectId, ppoResult.data.po);
        } else {
          projectPoFailures++;
        }
      }

      // Independent PO record, permanently linked to the revision it was
      // recorded under — later revisions (different prices) never touch it.
      const qpoResult = await createQuotationPurchaseOrderRemote({
        quotationId: poTargetQuotation.id,
        revisionId: targetRevisionId,
        masterPoId: masterPO.id,
        poNumber: poForm.poNumber.trim(),
        poDate: poForm.poDate,
        customerId: poTargetQuotation.customerId,
        files: poFiles,
        status: "Received",
      });
      if (qpoResult.status === "success" && qpoResult.data) {
        addQuotationPurchaseOrder({
          ...qpoResult.data,
          createdBy: currentUser?.username,
        });
      } else {
        toast.error(
          `PO recorded, but the quotation-side record failed: ${qpoResult.error ?? qpoResult.status}`,
        );
      }

      if (projectPoFailures > 0) {
        toast.error(
          `PO recorded, but ${projectPoFailures} project link(s) could not be saved.`,
        );
      } else {
        toast.success(`PO recorded for ${matchedItems.length} project(s).`);
      }
      setShowRecordPO(false);
      setPoTargetQuotation(null);
      setPoTargetRevisionId(null);
      setPoForm({ poNumber: "", poDate: "" });
      setPoFiles([]);
      setPoFormError("");
    } finally {
      setIsSavingPO(false);
    }
  };

  const openFile = (file: PurchaseAttachment) => {
    if (!file?.ref) {
      alert("File not available");
      return;
    }
    const byteString = atob(file.ref.split(",")[1]);
    const mimeType = file.type === "pdf" ? "application/pdf" : "image/jpeg";
    const ab = new ArrayBuffer(byteString.length);
    const ia = new Uint8Array(ab);
    for (let i = 0; i < byteString.length; i++)
      ia[i] = byteString.charCodeAt(i);
    const blob = new Blob([ab], { type: mimeType });
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank");
  };

  const downloadFile = (file: PurchaseAttachment) => {
    const a = document.createElement("a");
    a.href = file.ref;
    a.download = file.name;
    a.click();
  };

  // Post-PO locking logic (computed when dialog is open in edit mode)
  const editingQuotation = editingId
    ? (quotations || []).find((q) => q.id === editingId)
    : null;
  const hasRecordedPO =
    !!(editingQuotation as any)?.recordedPO ||
    (editingId ? getPOsForQuotation(editingId).length > 0 : false);
  // Creating a Revision is explicitly how price changes are made after a
  // PO is recorded, so it's never subject to the post-PO lock.
  const isLocked = hasRecordedPO && !forceEdit && !revisionMode;

  // The full action set for one quotation row — extracted so it renders
  // identically (same handlers, same permission gates) from both the
  // desktop table cell and the mobile card (Fix 1), instead of having
  // two copies of ~140 lines of button JSX to keep in sync. `compact`
  // only changes button sizing (table = tight icon buttons, card =
  // touch-sized) via the existing size conventions already used for
  // each layout elsewhere on this page.
  // Component I's table-action rule: this row used to be up to 9 bare
  // icon-only buttons (View/Revisions/Edit/Duplicate/Create Revision/
  // Print/Download/Share/Delete, plus a 10th "Record PO" for Accepted
  // quotations) — the exact real "icon soup" case UX_CONSOLIDATION.md's
  // own live audit named for this screen specifically. Every handler and
  // permission gate below is unchanged; only the chrome changed, from a
  // flat icon row to 1-2 explicit actions + one labeled overflow menu.
  // `compact` no longer drives a separate icon-only sizing scheme — the
  // desktop table and mobile card now share RowActions' one consistent
  // treatment (explicit-label buttons read fine at both densities, unlike
  // bare icons).
  const QuotationRowActions = ({ q, i }: { q: Quotation; i: number }) => {
    return (
      <RowActions
        primary={[
          // Global record-navigation rule (§1/§4) — "View" removed: the
          // row itself (desktop) and the QT No. button (both layouts)
          // already open this exact same print/preview via
          // setPrintQuotation, so a duplicate explicit button here would
          // be redundant.
          ...(pEdit
            ? [
                {
                  label: "Edit",
                  icon: Edit2,
                  onClick: () => openEdit(q),
                },
              ]
            : []),
        ]}
        overflow={[
          {
            label: "Revisions & Purchase Orders",
            icon: Layers,
            onClick: () => setSelectedQuotation(q),
            "data-ocid": `quotations.revisions_button.${i + 1}`,
          },
          ...(pEdit && q.status === "Accepted"
            ? [
                {
                  label: "Record Purchase Order",
                  icon: Plus,
                  onClick: () => {
                    setPoTargetQuotation(q);
                    setPoTargetRevisionId(getCurrentRevision(q.id)?.id || null);
                    setShowRecordPO(true);
                  },
                  "data-ocid": `quotations.record_po.button.${i + 1}`,
                },
              ]
            : []),
          ...(pCreate
            ? [
                {
                  label: "Duplicate",
                  icon: Copy,
                  onClick: () => openDuplicate(q),
                  "data-ocid": `quotations.duplicate_button.${i + 1}`,
                },
              ]
            : []),
          // Phase 3 — Document Conversion UI. Real, lineage-tracked
          // conversions (via the Phase 2 RPCs) — distinct from
          // "Duplicate" above, which just copies field values with no
          // persisted relationship or quantity consumption.
          ...(pConvertToDc
            ? [
                {
                  label: "Create Delivery Challan",
                  icon: Truck,
                  onClick: () => setConvertToDcTarget(q),
                  "data-ocid": `quotations.convert_to_dc.button.${i + 1}`,
                },
              ]
            : []),
          ...(pConvertToInvoice
            ? [
                {
                  label: "Create Invoice",
                  icon: Receipt,
                  onClick: () => onCreateInvoiceDraft?.(q.id),
                  "data-ocid": `quotations.convert_to_invoice.button.${i + 1}`,
                },
              ]
            : []),
          ...(pEdit
            ? [
                {
                  label: "Create Revision",
                  icon: GitBranch,
                  onClick: () => openCreateRevision(q),
                  "data-ocid": `quotations.create_revision.button.${i + 1}`,
                },
              ]
            : []),
          ...(pPrint
            ? [{ label: "Print", icon: Printer, onClick: () => handlePrint(q) }]
            : []),
          ...(pDownload
            ? [
                {
                  label: "Download PDF",
                  icon: Download,
                  onClick: () => handleDownload(q),
                },
              ]
            : []),
          ...(pShare
            ? [{ label: "Share", icon: Share2, onClick: () => handleShare(q) }]
            : []),
          ...(pDelete
            ? [
                {
                  label: "Delete",
                  icon: Trash2,
                  destructive: true,
                  onClick: () => setDeleteQuotationTarget(q),
                },
              ]
            : []),
        ]}
      />
    );
  };

  if (!pView) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4">
        <div className="flex items-center justify-center w-16 h-16 rounded-full bg-destructive/10">
          <ShieldOff className="w-8 h-8 text-destructive" />
        </div>
        <div className="text-center">
          <h2 className="text-lg font-bold">Access Restricted</h2>
          <p className="text-sm text-muted-foreground mt-1">
            You do not have permission to view this module.
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-4" data-ocid="quotations.page">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold">Quotations</h1>
          <p className="text-sm text-muted-foreground">
            {(quotations || []).length} quotation
            {(quotations || []).length !== 1 ? "s" : ""}
          </p>
        </div>
        {pCreate && (
          <Button
            size="sm"
            onClick={() => {
              const defaultTerms = settings.quotationTerms || "";
              setForm(emptyForm(defaultTerms, resolveHsn(null, settings)));
              setEditMode(false);
              setEditingId(null);
              setRevisionMode(false);
              setForceEdit(false);
              setOpen(true);
            }}
            data-ocid="quotations.create.primary_button"
          >
            <Plus className="w-4 h-4 mr-1" /> New Quotation
          </Button>
        )}
      </div>

      {/* Mobile cards (Fix 1, < sm/640px): the desktop table's 8 columns +
          10 possible action buttons don't fit a phone width. Shows the
          curated fields (QT No., Customer, Amount, Status, Valid Until/PO)
          plus the same QuotationRowActions used by the desktop table, so
          every action stays reachable and in sync with one implementation. */}
      <div className="sm:hidden space-y-2" data-ocid="quotations.list.cards">
        {sorted.map((q, i) => {
          const cust = customers.find((c) => c.id === q.customerId);
          const rPO = (q as Quotation & { recordedPO?: { poNumber: string } })
            .recordedPO;
          const qPOCount = getPOsForQuotation(q.id).length;
          return (
            // Card onClick is a mouse/touch convenience only — the real
            // keyboard-accessible control is the QT No. <button> nested
            // below, which calls the same handler.
            // biome-ignore lint/a11y/useKeyWithClickEvents: see comment above
            <div
              key={q.id}
              className="rounded-md border p-3 space-y-2 cursor-pointer active:bg-muted/40"
              onClick={() => setPrintQuotation(q)}
              data-ocid={`quotations.list.card.${i + 1}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <button
                    type="button"
                    className="text-sm font-mono font-semibold hover:underline focus-visible:underline"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPrintQuotation(q);
                    }}
                    data-ocid={`quotations.list.card_open_button.${i + 1}`}
                  >
                    {q.qtNo}
                  </button>
                  <div className="text-sm text-muted-foreground truncate">
                    {cust?.name ?? "—"}
                  </div>
                </div>
                <StatusBadge status={q.status} />
              </div>
              <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-xs">
                <div>
                  <span className="text-muted-foreground">Amount: </span>
                  <span className="font-semibold">{fmt(q.totalAmount)}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Valid Until: </span>
                  {q.validUntil || "—"}
                </div>
                <div className="col-span-2">
                  <span className="text-muted-foreground">PO: </span>
                  {qPOCount > 0 ? (
                    <span className="font-mono text-success font-semibold">
                      {qPOCount} PO{qPOCount > 1 ? "s" : ""}
                    </span>
                  ) : rPO ? (
                    <span className="font-mono text-success font-semibold">
                      {rPO.poNumber}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1 flex-wrap pt-1 border-t">
                <QuotationRowActions q={q} i={i} />
              </div>
            </div>
          );
        })}
        {sorted.length === 0 && (
          <p
            className="text-center py-8 text-sm text-muted-foreground"
            data-ocid="quotations.list.cards.empty_state"
          >
            No quotations
          </p>
        )}
      </div>

      <div className="hidden sm:block table-wrapper">
        <div className="rounded-md border" data-ocid="quotations.list.table">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40">
                <TableHead className="text-xs font-semibold">QT No.</TableHead>
                <TableHead className="text-xs font-semibold">
                  Customer
                </TableHead>
                <TableHead className="text-xs font-semibold">
                  Total Amount
                </TableHead>
                <TableHead className="text-xs font-semibold">
                  Valid Until
                </TableHead>
                <TableHead className="text-xs font-semibold">PO</TableHead>
                <TableHead className="text-xs font-semibold">Status</TableHead>
                <TableHead className="text-xs font-semibold w-32">
                  Update
                </TableHead>
                <TableHead className="text-xs font-semibold">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.map((q, i) => {
                const cust = customers.find((c) => c.id === q.customerId);
                const rPO = (
                  q as Quotation & { recordedPO?: { poNumber: string } }
                ).recordedPO;
                const qPOCount = getPOsForQuotation(q.id).length;
                return (
                  <TableRow
                    key={q.id}
                    data-ocid={`quotations.list.row.${i + 1}`}
                    onClick={() => {
                      setPrintQuotation(q);
                    }}
                    className="cursor-pointer hover:bg-muted/50"
                  >
                    <TableCell className="text-xs font-mono font-semibold">
                      <button
                        type="button"
                        className="hover:underline focus-visible:underline"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPrintQuotation(q);
                        }}
                        data-ocid={`quotations.list.open_button.${i + 1}`}
                      >
                        {q.qtNo}
                      </button>
                    </TableCell>
                    <TableCell className="text-sm">
                      {cust?.name ?? "\u2014"}
                    </TableCell>
                    <TableCell className="text-sm font-semibold">
                      {fmt(q.totalAmount)}
                    </TableCell>
                    <TableCell className="text-xs">
                      {q.validUntil || "\u2014"}
                    </TableCell>
                    <TableCell className="text-xs">
                      {qPOCount > 0 ? (
                        <span className="font-mono text-success font-semibold">
                          {qPOCount} PO{qPOCount > 1 ? "s" : ""}
                        </span>
                      ) : rPO ? (
                        <span className="font-mono text-success font-semibold">
                          {rPO.poNumber}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={q.status} />
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <Select
                        value={q.status}
                        disabled={!pEdit}
                        onValueChange={(v) =>
                          updateStatus(q.id, v as QuotationStatus)
                        }
                      >
                        <SelectTrigger
                          className="h-6 text-xs w-28"
                          disabled={!pEdit}
                          data-ocid={`quotations.status.select.${i + 1}`}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {(
                            [
                              "Draft",
                              "Sent",
                              "Accepted",
                              "Rejected",
                            ] as QuotationStatus[]
                          ).map((s) => (
                            <SelectItem key={s} value={s} className="text-xs">
                              {s}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <div className="flex gap-1">
                        <QuotationRowActions q={q} i={i} />
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
              {sorted.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={8}
                    className="text-center py-8 text-sm text-muted-foreground"
                    data-ocid="quotations.list.empty_state"
                  >
                    No quotations
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* New / Edit Quotation Dialog */}
      <Dialog
        open={open}
        onOpenChange={(o) => {
          if (!o) {
            setOpen(false);
            resetForm();
          }
        }}
      >
        <DialogContent
          className="sm:max-w-4xl max-h-[90vh] overflow-y-auto"
          data-ocid="quotations.dialog"
        >
          <DialogHeader>
            <DialogTitle>
              {revisionMode
                ? `Create Revision — ${editingQuotation?.qtNo ?? ""}`
                : editMode
                  ? "Edit Quotation"
                  : "New Quotation"}
              {editMode && editingQuotation && (
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  v{(editingQuotation as any).version || 1}
                </span>
              )}
              {revisionMode && editingId && (
                <span className="ml-2 text-xs font-normal text-muted-foreground">
                  Revision{" "}
                  {(getCurrentRevision(editingId)?.revisionNumber ?? 0) + 1}
                </span>
              )}
            </DialogTitle>
          </DialogHeader>

          {/* Task 6 - manual document-number edit. Preserves the existing
              prefix/format (validateManualNumberEdit); uniqueness is
              enforced by the DB's uq_quotations_org_qtno constraint. */}
          {editMode && (
            <div className="space-y-1">
              <Label htmlFor="quotation-edit-number" className="text-xs">
                Quotation Number
              </Label>
              <Input
                id="quotation-edit-number"
                className="h-8 text-sm max-w-xs"
                value={editQtNo}
                onChange={(e) => setEditQtNo(e.target.value)}
                data-ocid="quotations.form.qtno_input"
              />
            </div>
          )}

          {/* Admin Force Edit banner (shown when PO is recorded and editing) */}
          {editMode && hasRecordedPO && isAdmin && (
            <div className="rounded border border-warning/30 bg-warning/15 p-2 text-xs text-warning">
              <p className="font-semibold">PO Already Recorded</p>
              <p>
                Customer and line items are locked. You can edit dates, tax, and
                notes.
              </p>
              {!forceEdit && (
                <button
                  type="button"
                  className="mt-1 text-xs underline text-warning"
                  onClick={() => setForceEdit(true)}
                  data-ocid="quotations.form.force_edit.toggle"
                >
                  Force Edit (Admin Override)
                </button>
              )}
              {forceEdit && (
                <p className="mt-1 font-semibold text-destructive">
                  \u26a0 Force edit active. Editing will not affect existing PO
                  or invoices.
                </p>
              )}
            </div>
          )}

          {/* Non-admin locked info */}
          {editMode && hasRecordedPO && !isAdmin && (
            <div className="rounded border border-warning/30 bg-warning/15 p-2 text-xs text-warning">
              <p className="font-semibold">PO Already Recorded</p>
              <p>
                Customer and line items are locked. You may edit dates, tax, and
                notes.
              </p>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSave();
            }}
          >
            <div className="modal-body">
              <div className="form-grid mt-2">
                <div>
                  <Label className="text-xs">
                    Customer <span className="text-destructive">*</span>
                  </Label>
                  <CustomerSelect
                    value={form.customerId}
                    onChange={(v) => setForm((p) => ({ ...p, customerId: v }))}
                    disabled={isLocked}
                    placeholder="Select"
                    className="mt-1 w-full"
                    data-ocid="quotations.form.customer.select"
                  />
                </div>
                <div>
                  <Label className="text-xs">Quotation Date</Label>
                  <Input
                    data-ocid="quotations.form.quotation_date.input"
                    type="date"
                    className="mt-1 h-8 text-sm"
                    value={form.quotationDate}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, quotationDate: e.target.value }))
                    }
                  />
                </div>
                <div>
                  <Label className="text-xs">Valid Until</Label>
                  <Input
                    data-ocid="quotations.form.validUntil.input"
                    type="date"
                    className="mt-1 h-8 text-sm"
                    value={form.validUntil}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, validUntil: e.target.value }))
                    }
                  />
                </div>
              </div>

              <div className="mt-3">
                <div className="flex items-center justify-between mb-2">
                  <Label className="text-xs font-semibold">Line Items</Label>
                  {!isLocked && (
                    <div className="flex items-center gap-2">
                      <ProjectMultiSelect
                        customerId={form.customerId}
                        className="h-6"
                        data-ocid="quotations.form.add_projects.button"
                        onAdd={(selected) => {
                          const toAdd = projectsNeedingNewLineItems(
                            selected,
                            form.lineItems || [],
                          );
                          if (toAdd.length === 0) return;
                          const newLines: LineItem[] = toAdd.map((proj) => ({
                            ...newItem(resolveHsn(proj, settings)),
                            desc: getCustomerVisibleName(proj),
                            secondaryDesc: categoryLabel(proj) || undefined,
                            projectId: proj.id,
                          }));
                          setForm((p) => ({
                            ...p,
                            lineItems: [...(p.lineItems || []), ...newLines],
                          }));
                        }}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-6 text-xs"
                        onClick={() =>
                          setForm((p) => ({
                            ...p,
                            lineItems: [
                              ...(p.lineItems || []),
                              newItem(resolveHsn(null, settings)),
                            ],
                          }))
                        }
                        data-ocid="quotations.form.add_item.button"
                      >
                        <Plus className="w-3 h-3 mr-1" /> Add Row
                      </Button>
                    </div>
                  )}
                </div>
                {/* Line items — responsive stacked grid, no fixed width, no overflow */}
                <div className="space-y-2">
                  {/* Header row — only visible on sm+ screens */}
                  <div
                    className="hidden sm:grid sm:gap-1 sm:text-[10px] sm:font-semibold sm:text-muted-foreground sm:px-2 sm:pb-1"
                    style={{
                      gridTemplateColumns:
                        "minmax(0, 3fr) repeat(3, minmax(4.5rem, 1fr)) 6rem",
                    }}
                  >
                    <span>Description</span>
                    <span>HSN</span>
                    <span>Qty</span>
                    <span>Unit Price</span>
                    <span>Amount</span>
                  </div>

                  {(form.lineItems || []).map((li, idx) => (
                    <div
                      // biome-ignore lint/suspicious/noArrayIndexKey: stable form list managed by index
                      key={`row-form-${idx}`}
                      className="line-item"
                      data-ocid={`quotations.form.item.${idx + 1}`}
                    >
                      {/* Description */}
                      <div>
                        <span className="line-item-label">Description</span>
                        {li.projectId &&
                          (() => {
                            const linkedProject = (projects || []).find(
                              (p) => p.id === li.projectId,
                            );
                            if (!linkedProject) return null;
                            return (
                              <Badge
                                variant="secondary"
                                className="mb-1 block w-fit max-w-full truncate text-[10px] font-normal"
                                data-ocid={`quotations.form.item.${idx + 1}.project_chip`}
                              >
                                {getCustomerVisibleName(linkedProject)}
                              </Badge>
                            );
                          })()}
                        <LineDescription
                          desc={li.desc}
                          secondary={li.secondaryDesc}
                          projectText={(() => {
                            const p = (projects || []).find(
                              (x) => x.id === li.projectId,
                            );
                            return p ? categoryLabel(p) : "";
                          })()}
                          projects={projects || []}
                          readOnly={isLocked}
                          onDesc={(v) => updateItem(idx, "desc", v)}
                          onSecondary={(v) =>
                            updateItem(idx, "secondaryDesc", v)
                          }
                          idPrefix={`quotations.form.item.${idx + 1}`}
                        />
                      </div>
                      {/* HSN */}
                      <div>
                        <span className="line-item-label">HSN</span>
                        <Input
                          className="h-7 text-xs"
                          value={li.hsn}
                          onChange={(e) =>
                            !isLocked && updateItem(idx, "hsn", e.target.value)
                          }
                          placeholder="HSN"
                          readOnly={isLocked}
                        />
                      </div>
                      {/* Qty */}
                      <div>
                        <span className="line-item-label">Qty</span>
                        <Input
                          className="h-7 text-xs"
                          type="number"
                          value={li.qty ?? ""}
                          onChange={(e) =>
                            !isLocked && updateItem(idx, "qty", +e.target.value)
                          }
                          readOnly={isLocked}
                        />
                      </div>
                      {/* Unit Price */}
                      <div>
                        <span className="line-item-label">Unit Price</span>
                        <Input
                          className="h-7 text-xs"
                          type="number"
                          value={li.unitPrice ?? ""}
                          onChange={(e) =>
                            !isLocked &&
                            updateItem(idx, "unitPrice", +e.target.value)
                          }
                          readOnly={isLocked}
                        />
                      </div>
                      {/* Amount + Delete */}
                      <div className="flex items-end gap-1 justify-between sm:flex-col sm:items-end">
                        <span className="text-xs font-semibold">
                          {fmt(li.amount)}
                        </span>
                        {!isLocked && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 px-1"
                            onClick={() =>
                              setForm((p) => ({
                                ...p,
                                lineItems: (p.lineItems || []).filter(
                                  (_, j) => j !== idx,
                                ),
                              }))
                            }
                            data-ocid={`quotations.form.delete_item.${idx + 1}`}
                          >
                            <Trash2 className="w-3 h-3 text-destructive" />
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                  {(form.lineItems || []).length === 0 && (
                    <p className="text-xs text-muted-foreground py-2 px-1">
                      No items added
                    </p>
                  )}
                </div>
              </div>

              <div className="flex justify-between items-end mt-3">
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="quotation-apply-gst"
                      data-ocid="quotations.form.gst.checkbox"
                      checked={form.applyGST}
                      onCheckedChange={(v) =>
                        setForm((p) => ({
                          ...p,
                          applyGST: !!v,
                          applyIGST: v ? false : p.applyIGST,
                        }))
                      }
                    />
                    <Label htmlFor="quotation-apply-gst" className="text-xs">
                      Apply GST (CGST {GST_HALF_RATE}% + SGST {GST_HALF_RATE}
                      %)
                    </Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="quotation-apply-igst"
                      data-ocid="quotations.form.igst.checkbox"
                      checked={form.applyIGST}
                      onCheckedChange={(v) =>
                        setForm((p) => ({
                          ...p,
                          applyIGST: !!v,
                          applyGST: v ? false : p.applyGST,
                        }))
                      }
                    />
                    <Label htmlFor="quotation-apply-igst" className="text-xs">
                      Apply IGST ({IGST_RATE}%)
                    </Label>
                  </div>
                </div>
                <div className="text-right text-sm space-y-0.5">
                  <div className="text-muted-foreground">
                    Subtotal: {fmt(subtotal)}
                  </div>
                  {form.applyGST && (
                    <>
                      <div className="text-muted-foreground">
                        CGST ({cgstRate}%): {fmt(cgstAmt)}
                      </div>
                      <div className="text-muted-foreground">
                        SGST ({sgstRate}%): {fmt(sgstAmt)}
                      </div>
                    </>
                  )}
                  {form.applyIGST && (
                    <div className="text-muted-foreground">
                      IGST ({igstRate}%): {fmt(igstAmt)}
                    </div>
                  )}
                  <div className="font-bold text-base">Total: {fmt(total)}</div>
                </div>
              </div>

              {/* Highlighted NOTE:- — separate from T&C */}
              <div className="mt-3">
                <Label className="text-xs">Note</Label>
                <textarea
                  data-ocid="quotations.form.notes.textarea"
                  className="mt-1 w-full text-sm border rounded p-2 min-h-[60px] resize-none bg-background"
                  value={form.notes}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, notes: e.target.value }))
                  }
                  placeholder="Printed prominently on the quotation, separate from Terms & Conditions"
                />
              </div>
              <div className="mt-3">
                <TermsPicker
                  ocid="quotations.form.terms"
                  value={form.terms}
                  onChange={(v) => setForm((p) => ({ ...p, terms: v }))}
                  library={termsLibrary.library}
                  canEditLibrary={termsLibrary.canEditLibrary}
                  onAddToLibrary={termsLibrary.addToLibrary}
                />
              </div>
            </div>
            {/* end modal-body */}
            <div className="modal-footer">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setOpen(false);
                  resetForm();
                }}
                data-ocid="quotations.form.cancel_button"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={isSaving}
                data-ocid="quotations.form.submit_button"
              >
                {revisionMode
                  ? "Save Revision"
                  : editMode
                    ? "Update Quotation"
                    : "Create Quotation"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Quotation Detail Dialog */}
      <Dialog
        open={!!selectedQuotation}
        onOpenChange={(o) => !o && setSelectedQuotation(null)}
      >
        <DialogContent
          className="sm:max-w-2xl max-h-[90vh] overflow-y-auto"
          data-ocid="quotations.detail.dialog"
        >
          <DialogHeader>
            <div className="flex items-center gap-3">
              <DialogTitle className="font-mono">
                {selectedQuotation?.qtNo}
              </DialogTitle>
              {selectedQuotation && (
                <Badge
                  variant={
                    selectedQuotation.status === "Accepted"
                      ? "default"
                      : selectedQuotation.status === "Rejected"
                        ? "destructive"
                        : "secondary"
                  }
                  className="text-xs"
                >
                  {selectedQuotation.status}
                </Badge>
              )}
              {selectedQuotation && (selectedQuotation as any).version && (
                <span className="text-xs text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                  v{(selectedQuotation as any).version}
                </span>
              )}
              {selectedQuotation?.approvedBy && (
                <span className="text-xs text-success bg-success/10 border border-success/30 px-1.5 py-0.5 rounded">
                  Approved by {selectedQuotation.approvedBy}
                  {selectedQuotation.approvedAt
                    ? ` · ${new Date(selectedQuotation.approvedAt).toLocaleDateString("en-IN")}`
                    : ""}
                </span>
              )}
            </div>
            {selectedQuotation && (
              <div className="flex flex-wrap gap-2">
                <PoTrackingButton
                  subjectType="quotation"
                  subjectId={selectedQuotation.id}
                />
              </div>
            )}
          </DialogHeader>

          {selectedQuotation &&
            (() => {
              const cust = customers.find(
                (c) => c.id === selectedQuotation.customerId,
              );
              const qtSubtotal = (selectedQuotation.lineItems || []).reduce(
                (s, li) => s + li.amount,
                0,
              );
              return (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <span className="text-muted-foreground text-xs">
                        Customer
                      </span>
                      <p className="font-medium">{cust?.name ?? "\u2014"}</p>
                    </div>
                    {selectedQuotation.projectId && (
                      <div>
                        <span className="text-muted-foreground text-xs">
                          Project
                        </span>
                        {onViewProject ? (
                          <button
                            type="button"
                            className="block font-medium hover:underline text-left"
                            onClick={() =>
                              onViewProject(selectedQuotation.projectId!)
                            }
                            data-ocid="quotations.view.project_link"
                          >
                            {projects.find(
                              (p) => p.id === selectedQuotation.projectId,
                            )?.projectNo ?? selectedQuotation.projectId}
                          </button>
                        ) : (
                          <p className="font-medium">
                            {projects.find(
                              (p) => p.id === selectedQuotation.projectId,
                            )?.projectNo ?? selectedQuotation.projectId}
                          </p>
                        )}
                      </div>
                    )}
                    <div>
                      <span className="text-muted-foreground text-xs">
                        Valid Until
                      </span>
                      <p className="font-medium">
                        {selectedQuotation.validUntil || "\u2014"}
                      </p>
                    </div>
                    {(selectedQuotation as any).quotationDate && (
                      <div>
                        <span className="text-muted-foreground text-xs">
                          Quotation Date
                        </span>
                        <p className="font-medium">
                          {(selectedQuotation as any).quotationDate}
                        </p>
                      </div>
                    )}
                    {highlightedNotes(
                      selectedQuotation.notes,
                      selectedQuotation.terms,
                    ) && (
                      <div className="col-span-2 rounded border-2 border-amber-600 bg-amber-50 px-3 py-2">
                        <span className="text-xs font-semibold uppercase text-amber-800">
                          NOTE:-
                        </span>
                        <p className="text-sm mt-0.5 whitespace-pre-wrap font-medium text-black">
                          {highlightedNotes(
                            selectedQuotation.notes,
                            selectedQuotation.terms,
                          )}
                        </p>
                      </div>
                    )}
                    {selectedQuotation.terms && (
                      <div className="col-span-2">
                        <span className="text-muted-foreground text-xs">
                          Terms &amp; Conditions
                        </span>
                        <p className="text-sm mt-0.5 whitespace-pre-wrap">
                          {selectedQuotation.terms}
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Revisions & Purchase Orders */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                        Revisions &amp; Purchase Orders
                      </p>
                      {pEdit && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-6 px-2 text-xs gap-1"
                          onClick={() => {
                            const q = selectedQuotation;
                            setSelectedQuotation(null);
                            openCreateRevision(q);
                          }}
                          data-ocid="quotations.detail.create_revision.button"
                        >
                          <GitBranch className="w-3 h-3" /> Create Revision
                        </Button>
                      )}
                    </div>
                    {getRevisionsForQuotation(selectedQuotation.id).map(
                      (rev) => {
                        const revPOs = getPOsForRevision(rev.id);
                        return (
                          <div
                            key={rev.id}
                            className={`rounded-md border p-3 ${
                              rev.isCurrent
                                ? "border-primary/40 bg-primary/5"
                                : "border-border bg-muted/20"
                            }`}
                            data-ocid={`quotations.detail.revision.${rev.revisionNumber}`}
                          >
                            <div className="flex items-center justify-between mb-1">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-semibold">
                                  Revision {rev.revisionNumber}
                                  {rev.isCurrent ? " (Current)" : ""}
                                </span>
                                {!rev.isCurrent && (
                                  <span className="text-[10px] uppercase tracking-wide text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                                    Read Only
                                  </span>
                                )}
                              </div>
                              <span className="text-sm font-semibold">
                                {fmt(rev.totalAmount)}
                              </span>
                            </div>
                            <div className="text-xs text-muted-foreground mb-2">
                              {rev.revisionDate} · {rev.status}
                            </div>
                            <div className="flex items-center justify-between mb-1">
                              <span className="text-xs font-medium text-muted-foreground">
                                Purchase Orders ({revPOs.length})
                              </span>
                              {rev.isCurrent && pEdit && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-6 px-2 text-xs gap-1"
                                  onClick={() => {
                                    setPoTargetQuotation(selectedQuotation);
                                    setPoTargetRevisionId(rev.id);
                                    setSelectedQuotation(null);
                                    setShowRecordPO(true);
                                  }}
                                  data-ocid="quotations.detail.record_po.button"
                                >
                                  <Plus className="w-3 h-3" /> Record Purchase
                                  Order
                                </Button>
                              )}
                            </div>
                            {revPOs.length === 0 ? (
                              <p className="text-xs text-muted-foreground italic">
                                No purchase orders recorded yet.
                              </p>
                            ) : (
                              <div className="space-y-1">
                                {revPOs.map((po) => (
                                  <div
                                    key={po.id}
                                    className="flex items-center justify-between text-xs bg-background border rounded px-2 py-1.5"
                                  >
                                    <div>
                                      <span className="font-mono font-semibold">
                                        {po.poNumber}
                                      </span>
                                      <span className="text-muted-foreground ml-2">
                                        {po.poDate}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1">
                                      <Badge
                                        variant="secondary"
                                        className="text-[10px]"
                                      >
                                        {po.status}
                                      </Badge>
                                      {(po.files || []).map((f, fi) => (
                                        <span
                                          key={`${f.name}-${fi}`}
                                          className="flex items-center"
                                        >
                                          <Button
                                            variant="ghost"
                                            size="sm"
                                            className="h-5 px-1"
                                            onClick={() => openFile(f)}
                                          >
                                            <Eye className="w-3 h-3" />
                                          </Button>
                                          <Button
                                            variant="ghost"
                                            size="sm"
                                            className="h-5 px-1"
                                            onClick={() => downloadFile(f)}
                                          >
                                            <Download className="w-3 h-3" />
                                          </Button>
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      },
                    )}
                  </div>

                  {/* Line Items Table */}
                  <div className="rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-muted/40">
                          <TableHead className="text-xs">Description</TableHead>
                          <TableHead className="text-xs">HSN</TableHead>
                          <TableHead className="text-xs text-right">
                            Qty
                          </TableHead>
                          <TableHead className="text-xs text-right">
                            Unit Price
                          </TableHead>
                          <TableHead className="text-xs text-right">
                            Amount
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {(selectedQuotation.lineItems || []).length === 0 ? (
                          <TableRow>
                            <TableCell
                              colSpan={5}
                              className="text-center text-xs text-muted-foreground py-4"
                            >
                              No items
                            </TableCell>
                          </TableRow>
                        ) : (
                          (selectedQuotation.lineItems || []).map((li, idx) => (
                            // biome-ignore lint/suspicious/noArrayIndexKey: read-only view
                            <TableRow key={idx}>
                              <TableCell className="text-sm">
                                <ItemText
                                  desc={li.desc}
                                  secondary={li.secondaryDesc}
                                />
                              </TableCell>
                              <TableCell className="text-xs text-muted-foreground">
                                {li.hsn || "\u2014"}
                              </TableCell>
                              <TableCell className="text-sm text-right">
                                {li.qty}
                              </TableCell>
                              <TableCell className="text-sm text-right">
                                {fmt(li.unitPrice)}
                              </TableCell>
                              <TableCell className="text-sm text-right font-semibold">
                                {fmt(li.amount)}
                              </TableCell>
                            </TableRow>
                          ))
                        )}
                      </TableBody>
                    </Table>
                  </div>

                  {/* Summary */}
                  <div className="flex justify-end">
                    <div className="text-sm space-y-1 min-w-[200px]">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Subtotal</span>
                        <span>{fmt(qtSubtotal)}</span>
                      </div>
                      {selectedQuotation.applyGST && (
                        <>
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">
                              CGST ({selectedQuotation.cgstRate}%)
                            </span>
                            <span>{fmt(selectedQuotation.cgstAmt)}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-muted-foreground">
                              SGST ({selectedQuotation.sgstRate}%)
                            </span>
                            <span>{fmt(selectedQuotation.sgstAmt)}</span>
                          </div>
                        </>
                      )}
                      {selectedQuotation.applyIGST && (
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">
                            IGST ({selectedQuotation.igstRate}%)
                          </span>
                          <span>{fmt(selectedQuotation.igstAmt)}</span>
                        </div>
                      )}
                      <div className="flex justify-between font-bold border-t pt-1">
                        <span>Total</span>
                        <span>{fmt(selectedQuotation.totalAmount)}</span>
                      </div>
                    </div>
                  </div>

                  {/* Phase 4 — Related Documents (read-only) */}
                  <div className="border-t pt-3">
                    <RelatedDocuments
                      loading={relatedDocsLoading}
                      groups={relatedDocGroups}
                      onOpen={
                        onViewDeliveryChallan || onViewInvoice
                          ? openRelatedDocument
                          : undefined
                      }
                    />
                  </div>

                  {/* Revision History */}
                  {(selectedQuotation as any).history &&
                    (selectedQuotation as any).history.length > 0 && (
                      <div className="border-t pt-3">
                        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
                          Revision History
                        </p>
                        <div className="space-y-1.5">
                          {[...(selectedQuotation as any).history]
                            .reverse()
                            .map((h: any) => (
                              <div
                                key={`${h.version}-${h.updatedAt}`}
                                className="flex items-center justify-between text-xs text-muted-foreground px-2 py-1 bg-muted/30 rounded"
                              >
                                <span className="font-mono">v{h.version}</span>
                                <span>
                                  Amount: {fmt(h.snapshot?.totalAmount ?? 0)}
                                </span>
                                <span>
                                  {new Date(h.updatedAt).toLocaleDateString(
                                    "en-IN",
                                  )}
                                </span>
                              </div>
                            ))}
                          <div className="flex items-center justify-between text-xs font-medium px-2 py-1 bg-primary/5 border border-primary/20 rounded">
                            <span className="font-mono">
                              v{(selectedQuotation as any).version ?? 1}{" "}
                              (current)
                            </span>
                            <span>
                              Amount: {fmt(selectedQuotation.totalAmount)}
                            </span>
                            <span>
                              {selectedQuotation.quotationDate || "—"}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}
                </div>
              );
            })()}

          <DialogFooter className="flex flex-wrap justify-end items-center gap-2">
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSelectedQuotation(null)}
                data-ocid="quotations.detail.close_button"
              >
                <X className="w-4 h-4 mr-1" /> Close
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Quotation Print View */}
      <QuotationPrintView
        quotation={printQuotation}
        customer={
          printQuotation
            ? (customers.find((c) => c.id === printQuotation.customerId) ??
              null)
            : null
        }
        open={!!printQuotation}
        onClose={() => {
          setPrintQuotation(null);
        }}
        onEdit={
          printQuotation
            ? () => {
                const q = printQuotation;
                setPrintQuotation(null);
                openEdit(q);
              }
            : undefined
        }
        onRecordPO={
          printQuotation?.status === "Accepted" &&
          !(printQuotation as any).recordedPO
            ? () => {
                setPoTargetQuotation(printQuotation);
                setPrintQuotation(null);
                setShowRecordPO(true);
              }
            : undefined
        }
      />

      {/* Record PO Dialog */}
      <Dialog
        open={showRecordPO}
        onOpenChange={(o) => {
          if (!o) {
            setShowRecordPO(false);
            setPoForm({ poNumber: "", poDate: "" });
            setPoFiles([]);
            setPoFormError("");
          }
        }}
      >
        <DialogContent
          className="max-w-md"
          data-ocid="quotations.record_po.dialog"
        >
          <DialogHeader>
            <DialogTitle>Record Customer PO</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleRecordPO}>
            <div className="space-y-4 py-2">
              <div>
                <Label className="text-xs">
                  PO Number <span className="text-destructive">*</span>
                </Label>
                <Input
                  className="mt-1 h-8 text-sm"
                  placeholder="e.g. PO-2026-001"
                  value={poForm.poNumber}
                  onChange={(e) =>
                    setPoForm((p) => ({ ...p, poNumber: e.target.value }))
                  }
                  data-ocid="quotations.record_po.po_number.input"
                />
              </div>

              <div>
                <Label className="text-xs">
                  PO Date <span className="text-destructive">*</span>
                </Label>
                <Input
                  className="mt-1 h-8 text-sm"
                  type="date"
                  value={poForm.poDate}
                  onChange={(e) =>
                    setPoForm((p) => ({ ...p, poDate: e.target.value }))
                  }
                  data-ocid="quotations.record_po.po_date.input"
                />
              </div>

              <div>
                <Label className="text-xs">
                  Upload PO Files (PDF/JPG/PNG, multiple allowed)
                </Label>
                <Input
                  className="mt-1 h-8 text-sm"
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png"
                  multiple
                  onChange={handlePoFileChange}
                  data-ocid="quotations.record_po.upload_button"
                />
                {poFiles.length > 0 && (
                  <div className="mt-2 space-y-1">
                    {poFiles.map((f, fi) => (
                      <div
                        key={`${f.name}-${fi}`}
                        className="flex items-center justify-between text-xs"
                      >
                        <span className="text-muted-foreground truncate max-w-[200px]">
                          {f.name}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-5 px-1 text-destructive"
                          onClick={() =>
                            setPoFiles((prev) =>
                              prev.filter((_, i) => i !== fi),
                            )
                          }
                        >
                          <X className="w-3 h-3" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {poFormError && (
                <p
                  className="text-xs text-destructive"
                  data-ocid="quotations.record_po.error_state"
                >
                  {poFormError}
                </p>
              )}
            </div>

            <DialogFooter>
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={() => {
                  setShowRecordPO(false);
                  setPoForm({ poNumber: "", poDate: "" });
                  setPoFiles([]);
                  setPoFormError("");
                }}
                data-ocid="quotations.record_po.cancel_button"
              >
                Cancel
              </Button>
              <Button
                size="sm"
                type="submit"
                disabled={isSavingPO}
                data-ocid="quotations.record_po.submit_button"
              >
                Save PO
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Phase 3 — Document Conversion UI */}
      <QuotationToDcDialog
        quotation={convertToDcTarget}
        open={!!convertToDcTarget}
        onClose={() => setConvertToDcTarget(null)}
        onCreated={(dc) => addDeliveryChallan(dc)}
      />

      <ConfirmDeleteDialog
        open={!!deleteQuotationTarget}
        onOpenChange={(o) => !o && setDeleteQuotationTarget(null)}
        title="Delete quotation?"
        description={`Quotation "${deleteQuotationTarget?.qtNo}" will be permanently deleted.`}
        onConfirm={async () => {
          const q = deleteQuotationTarget;
          if (!q) return;
          const result = await deleteQuotationRemote(q.id);
          if (result.status === "unauthenticated") {
            toast.error(
              "Not signed in to the server - quotation was not deleted",
            );
            setDeleteQuotationTarget(null);
            return;
          }
          if (result.status === "denied" || result.status === "error") {
            toast.error(result.error ?? "Could not delete quotation");
            setDeleteQuotationTarget(null);
            return;
          }
          deleteQuotation(q.id);
          toast.success("Quotation deleted");
          setDeleteQuotationTarget(null);
        }}
      />
    </div>
  );
}
