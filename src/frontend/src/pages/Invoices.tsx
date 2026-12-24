import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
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
import { Textarea } from "@/components/ui/textarea";
import {
  extractNumericSuffix,
  recordManualDocumentNumber,
  renameDocumentNumber,
  validateManualNumberEdit,
} from "@/lib/documentNumbering";
import { invoiceShareDoc } from "@/lib/share/builders";
import { openShare } from "@/lib/share/shareStore";
import {
  Copy,
  Download,
  Pencil,
  Plus,
  Printer,
  Search,
  Share2,
  Trash2,
  X,
} from "lucide-react";
import { ShieldOff } from "lucide-react";
import { useEffect, useReducer, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";
import { useAuth } from "../AuthContext";
import { ConfirmDeleteDialog } from "../components/ConfirmDeleteDialog";
import { EwayBillIndicator } from "../components/EwayBillIndicator";
import { InvoicePrintView } from "../components/InvoicePrintView";
import { LineDescription } from "../components/LineDescription";
import { StatusBadge } from "../components/StatusBadge";
import { RowActions } from "../components/ui/row-actions";
import { resolveHsn } from "../lib/defaultHsn";
import { getQuotationRemainingRemote } from "../lib/documentConversionApi";
import { InvoiceDocContent } from "../lib/documentRenderers";
import {
  printDocument,
  handleDownload as triggerDownload,
} from "../lib/documentUtils";
import { isShipSameAsBill, resolveShipTo } from "../lib/invoiceAddress";
import {
  closedInvoiceDialog,
  invoiceDialogReducer,
} from "../lib/invoiceDialog";
import { invoiceMatchesReference } from "../lib/invoiceReferences";
import { poLineView, sumByPoItem } from "../lib/poLines";
import {
  quotationBilledQty,
  quotationDraftFields,
} from "../lib/quotationDraft";
import { effectiveInvoiceTerms } from "../lib/termsConditions";
import { categoryLabel } from "../lib/workSpecs";

import { todayIST } from "@/lib/businessDate";
import { isOverdueInvoice, overdueDays } from "@/lib/invoiceFinancials";
import { CustomerSelect } from "../components/CustomerSelect";
import {
  InvoiceReferences,
  usePoBalances,
} from "../components/InvoiceReferences";
import { ProjectMultiSelect } from "../components/ProjectMultiSelect";
import { TermsPicker } from "../components/TermsPicker";
import { useTermsLibrary } from "../hooks/useTermsLibrary";
import {
  createInvoiceRemote,
  deleteInvoiceRemote,
  updateInvoiceRemote,
} from "../lib/invoicesApi";
import { suggestTax, taxBasis, taxWarnings } from "../lib/taxRegime";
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
import type { InvLineItem, Invoice, InvoicePurchaseOrder } from "../types";

const newItem = (hsn = ""): InvLineItem => ({
  desc: "",
  hsn,
  qty: 1,
  rate: 0,
  amount: 0,
});

const todayStr = () => todayIST();

const emptyForm = (hsn = "") => ({
  customerId: "",
  projectId: "",
  dcId: "",
  lineItems: [newItem(hsn)],
  // No rate is assumed: a new invoice starts with none and the suggestion below fills it from
  // the supplier/place-of-supply states and the standard rate set in Settings (lib/taxRegime.ts).
  cgstRate: 0,
  sgstRate: 0,
  igstRate: 0,
  invoiceDate: todayStr(),
  dueDate: "",
  paymentTerms: "30 days",
  deliveryVehicleNo: "",
  deliveryDestination: "",
  shipToSameAsBill: true,
  purchaseOrders: [] as InvoicePurchaseOrder[],
  invoiceType: "tax" as "tax" | "proforma",
  buyerGstin: "",
  buyerAddress: "",
  buyerStateName: "",
  buyerStateCode: "",
  placeOfSupplyStateCode: "",
  /** UI only: true while the rates are still the automatic suggestion (a manual edit turns it off). */
  taxAuto: false,
  /** UI only: where a converted quotation's tax came from, for the notice under the rates. */
  taxSource: "" as "" | "quotation" | "suggested" | "none",
  /** UI only: the user confirmed at Save that this invoice carries no GST (zero-rated or exempt). */
  zeroTaxConfirmed: false,
  reminderEnabled: true,
  reminderIntervalDays: 5,
  reminderFrequencyDays: 5,
  invoiceNumber: "",
  selectedEmail: "",
  termsAndConditions: "",
  notes: "",
});

interface InvoicesProps {
  /** Set by App.tsx's navigateToRecord("invoice", id) — same
   * moduleNavContext.highlightId "land on this page, open this exact
   * record" mechanism Vendors.tsx already uses, reused rather than
   * inventing a second one (see App.tsx). Opens the existing read-only
   * preview dialog (setViewInvoice) — no new UI surface. */
  highlightInvoiceId?: string;
  onViewProject?: (projectId: string) => void;
  onViewCustomer?: (customerId: string) => void;
  /** Phase 4 — Related Documents. Same cross-module navigation
   * mechanism as onViewProject/onViewCustomer above, used only by the
   * read-only "Related Documents" section in InvoicePrintView —
   * omitted, rows render as non-clickable info. */
  onViewQuotation?: (quotationId: string) => void;
  onViewDeliveryChallan?: (dcId: string) => void;
  /** Set by the Quotations page's "Create Invoice": open a new, unsaved invoice
   * draft pre-filled from this quotation (instead of creating one outright). */
  draftFromQuotationId?: string;
}

// Payment status is derived from the money (see lib/invoiceFinancials.ts); Overdue is a
// separate flag, not a status. A proforma is a document, not a receivable: no status.
function InvoiceStatusBadges({ inv }: { inv: Invoice }) {
  if (inv.invoiceType === "proforma")
    return (
      <span className="text-xs text-muted-foreground italic">
        Document only
      </span>
    );
  return (
    <>
      <StatusBadge status={inv.status} />
      {isOverdueInvoice(inv) && <StatusBadge status="Overdue" />}
    </>
  );
}

export function Invoices({
  highlightInvoiceId,
  onViewProject,
  onViewCustomer,
  onViewQuotation,
  onViewDeliveryChallan,
  draftFromQuotationId,
}: InvoicesProps = {}) {
  function daysBetween(date?: string): number {
    if (!date) return 0;
    const now = new Date();
    const d = new Date(date);
    if (Number.isNaN(d.getTime())) return 0;
    return Math.floor((now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24));
  }

  function previewInvNo(): string {
    const year = new Date().getFullYear();
    const maxNum = (invoices || []).reduce((max, inv) => {
      const match = inv.invNo?.match(/INV-\d{4}-(\d+)/);
      return match ? Math.max(max, Number.parseInt(match[1])) : max;
    }, 0);
    return `INV-${year}-${String(maxNum + 1).padStart(3, "0")}`;
  }

  const { currentUser } = useAuth();
  const termsLibrary = useTermsLibrary();
  const pCreate = canCreate(currentUser, "invoices");
  const pEdit = canEdit(currentUser, "invoices");
  const pDelete = canDelete(currentUser, "invoices");
  const pView = canView(currentUser, "invoices");
  const pPrint = canPrint(currentUser, "invoices");
  const pDownload = canDownload(currentUser, "invoices");
  const pShare = canShare(currentUser, "invoices");

  const {
    invoices,
    deliveryChallans,
    customers,
    projects,
    quotations,
    quotationPurchaseOrders,
    masterPOs,
    addInvoice,
    updateInvoice,
    deleteInvoice,
    removePaymentsForInvoice,
    addProjectActivity,
    settings,
  } = useStore();
  // open + editing target live in one reducer (lib/invoiceDialog.ts): closing or
  // starting a new invoice can never keep a previously edited invoice.
  const [dialog, dispatchDialog] = useReducer(
    invoiceDialogReducer<Invoice>,
    closedInvoiceDialog,
  );
  const { open, editing: editingInvoice } = dialog;
  const [selectedQuotationId, setSelectedQuotationId] = useState("");
  // Draft-first quotation billing: how much of the quotation this invoice bills
  // (null = the total of the line quantities) and what the quotation still has.
  const [quotationQtyInput, setQuotationQtyInput] = useState<string | null>(
    null,
  );
  const [quotationRemaining, setQuotationRemaining] = useState<{
    total: number;
    consumed: number;
    remaining: number;
  } | null>(null);
  const [form, setForm] = useState(emptyForm());
  const [search, setSearch] = useState("");
  const [viewInvoice, setViewInvoice] = useState<Invoice | null>(null);

  // Universal cross-module linking (Master ERP Architecture, Phase 2) —
  // same highlightId pattern Vendors.tsx already uses, reused rather
  // than invented: App.tsx's navigateToRecord("invoice", id) lands here
  // and opens the real invoice in the SAME preview dialog a manual row
  // click already uses, never a second UI.
  useEffect(() => {
    if (!highlightInvoiceId) return;
    const match = invoices.find((inv) => inv.id === highlightInvoiceId);
    if (match) setViewInvoice(match);
  }, [highlightInvoiceId, invoices]);
  async function handleDownload(inv: Invoice) {
    const container = document.createElement("div");
    container.style.cssText =
      "position:fixed;top:0;left:-9999px;width:800px;background:#fff;z-index:9999";
    document.body.appendChild(container);
    const root = createRoot(container);
    const docId = `pdf-content-${inv.id}`;
    const cust = (customers || []).find((c) => c.id === inv.customerId) ?? null;
    flushSync(() => {
      root.render(
        <InvoiceDocContent
          id={docId}
          invoice={inv}
          customer={cust}
          settings={settings as unknown as Record<string, string>}
        />,
      );
    });
    try {
      triggerDownload(
        docId,
        generateDocumentFilename(inv.invNo, inv.id, { label: "Invoice" }),
      );
    } catch (e) {
      console.error("DOWNLOAD FAILED", e);
    } finally {
      root.unmount();
      container.remove();
    }
  }

  function handleShare(inv: Invoice) {
    const cust = (customers || []).find((c) => c.id === inv.customerId) ?? null;
    openShare(
      invoiceShareDoc(inv, cust, settings as unknown as Record<string, string>),
    );
  }

  async function handlePrint(inv: Invoice) {
    const container = document.createElement("div");
    container.style.cssText =
      "position:fixed;top:0;left:-9999px;width:800px;background:#fff;z-index:9999";
    document.body.appendChild(container);
    const root = createRoot(container);
    const docId = `pdf-content-${inv.id}`;
    const cust = (customers || []).find((c) => c.id === inv.customerId) ?? null;
    flushSync(() => {
      root.render(
        <InvoiceDocContent
          id={docId}
          invoice={inv}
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
      `<html><head><title>Invoice</title><style>body{font-family:Arial,sans-serif;padding:20px;color:#000;background:#fff;}table{border-collapse:collapse;width:100%;}@page{size:A4;margin:15mm;}@media print{body{padding:0;}}</style></head><body>${content}</body></html>`,
    );
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 300);
  }
  // Customer-PO line balances come from the database, never a client counter.
  const ownPoSaved = sumByPoItem(editingInvoice?.lineItems);
  const poBalances = usePoBalances(
    open
      ? form.purchaseOrders
          .map((r) => r.masterPoId)
          .filter((id): id is string => !!id)
      : [],
    open,
  );
  const [isSaving, setIsSaving] = useState(false);
  // Text of the 'save without GST?' question while it is open (null = closed).
  const [zeroTaxPrompt, setZeroTaxPrompt] = useState<string | null>(null);
  const [deleteInvoiceId, setDeleteInvoiceId] = useState<string | null>(null);
  const deleteInvoiceTarget = (invoices || []).find(
    (i) => i.id === deleteInvoiceId,
  );

  // Single exit for every way of closing (Cancel, X, Escape, overlay, save).
  const closeDialog = () => {
    dispatchDialog({ type: "close" });
    setForm(emptyForm());
    setSelectedQuotationId("");
  };

  const handleAfterSave = () => {
    closeDialog();
    setIsSaving(false);
    setTimeout(() => dispatchDialog({ type: "close" }), 0);
  };

  // All project names for Description dropdown — use customer-visible names
  const projectNames = (projects || [])
    .map((p) => getCustomerVisibleName(p))
    .filter(Boolean);

  const sorted = [...(invoices || [])].sort(
    (a, b) => b.createdAt - a.createdAt,
  );

  const filtered = sorted.filter((inv) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    const cust = customers.find((c) => c.id === inv.customerId);
    return (
      (cust?.name.toLowerCase().includes(q) ?? false) ||
      (inv.invNo?.toLowerCase().includes(q) ?? false) ||
      invoiceMatchesReference(inv, q)
    );
  });

  const updateItem = (
    i: number,
    field: keyof InvLineItem,
    val: string | number,
  ) => {
    setForm((p) => {
      const items = [...p.lineItems];
      items[i] = { ...items[i], [field]: val };
      if (field === "qty" || field === "rate")
        items[i].amount = items[i].qty * items[i].rate;
      return { ...p, lineItems: items };
    });
  };

  const subtotal = form.lineItems.reduce((s, li) => s + li.amount, 0);

  // Part 3: DC quantity control
  const selectedDC = (deliveryChallans || []).find((dc) => dc.id === form.dcId);
  const availableQty = selectedDC
    ? (selectedDC.projectEntries || []).reduce(
        (sum, e) => sum + ((e as { dispatchQty?: number }).dispatchQty || 0),
        0,
      )
    : null;
  const cgstAmt = Math.round((subtotal * form.cgstRate) / 100);
  const sgstAmt = Math.round((subtotal * form.sgstRate) / 100);
  const igstAmt = Math.round((subtotal * form.igstRate) / 100);
  const total = subtotal + cgstAmt + sgstAmt + igstAmt;

  // Plain-language tax flags under the rates: where a converted quotation's tax came from, plus any
  // mismatch between the rates and the supplier / place-of-supply states. These are warnings; the one thing that
  // does stop a Save is a NEW tax invoice with no GST at all, until the user confirms it (see handleSave).
  const basis = taxBasis(
    {
      cgstRate: form.cgstRate,
      sgstRate: form.sgstRate,
      igstRate: form.igstRate,
    },
    {
      auto: form.taxAuto || form.taxSource === "suggested",
      fromQuotation: form.taxSource === "quotation",
      zeroConfirmed: form.zeroTaxConfirmed,
    },
    settings,
    form,
  );
  const taxNotes = [
    ...(form.taxSource === "suggested"
      ? [
          "The quotation carried no tax, so these rates were suggested from your state, the place of supply and the standard rate in Settings. Check them before saving.",
        ]
      : form.taxSource === "none"
        ? ["The quotation carried no tax. Enter the rates before saving."]
        : []),
    ...taxWarnings(
      {
        cgstRate: form.cgstRate,
        sgstRate: form.sgstRate,
        igstRate: form.igstRate,
      },
      settings,
      form,
    ),
  ];

  // Terms & Conditions fix — a new invoice starts from the company's current
  // default (one-time snapshot, same openNew() pattern CompanyPOs.tsx already
  // uses for termsAndConditions/companyPOTerms). Never re-read after this; the
  // invoice owns its own copy from here on. No number is allocated here —
  // handleSave does that, only on a successful create.
  const openNewInvoice = () => {
    setForm({
      ...emptyForm(resolveHsn(null, settings)),
      taxAuto: true,
      invoiceNumber: previewInvNo(),
      termsAndConditions: effectiveInvoiceTerms("", settings.companyTerms),
    });
    setSelectedQuotationId("");
    dispatchDialog({ type: "new" });
  };

  // Seeds the draft from a quotation. Used by the form's picker and by the
  // Quotations page's "Create Invoice" (which opens this same draft), so both
  // paths copy the same things and both record the quotation lineage on save.
  const applyQuotation = (v: string) => {
    setSelectedQuotationId(v);
    const qt = (quotations || []).find((q) => q.id === v);
    if (!qt) return;
    // Prefer the most recently recorded independent PO; fall back to the
    // legacy embedded field for quotations that predate per-revision POs.
    const qtPOs = (quotationPurchaseOrders || [])
      .filter((po) => po.quotationId === qt.id)
      .sort((a, b) => b.createdAt - a.createdAt);
    // Invoice multi-PO feature (see chat) — when a real QuotationPurchaseOrder
    // record exists, add it as a real-linked PO entry (quotationPurchaseOrderId
    // set); the legacy quotation.recordedPO fallback has no real backing
    // record, so it's added as a plain text snapshot instead.
    const newPO: InvoicePurchaseOrder | null = qtPOs[0]
      ? {
          id: crypto.randomUUID(),
          poNumber: qtPOs[0].poNumber,
          poDate: qtPOs[0].poDate,
          quotationPurchaseOrderId: qtPOs[0].id,
        }
      : qt.recordedPO
        ? {
            id: crypto.randomUUID(),
            poNumber: qt.recordedPO.poNumber,
            poDate: qt.recordedPO.poDate,
          }
        : null;
    const newItems =
      (qt.lineItems || []).length > 0
        ? (qt.lineItems || []).map((li) => ({
            desc: li.desc,
            hsn:
              li.hsn ||
              resolveHsn(
                (projects || []).find((pr) => pr.id === li.projectId),
                settings,
              ),
            qty: li.qty,
            rate: li.unitPrice || 0,
            amount: li.qty * (li.unitPrice || 0),
            projectId: li.projectId,
            secondaryDesc: li.secondaryDesc,
          }))
        : undefined;
    setForm((p) => {
      const custId = p.customerId || qt.customerId || p.customerId;
      const cust = (customers || []).find((c) => c.id === custId);
      const seeded = quotationDraftFields(qt, {
        settings,
        place: {
          placeOfSupplyStateCode: p.placeOfSupplyStateCode,
          buyerStateCode: cust?.stateCode || p.buyerStateCode,
          buyerGstin: cust?.gstin || p.buyerGstin,
        },
      });
      return {
        ...p,
        purchaseOrders:
          newPO && !p.purchaseOrders.some((x) => x.poNumber === newPO.poNumber)
            ? [...p.purchaseOrders, newPO]
            : p.purchaseOrders,
        lineItems: newItems ?? p.lineItems,
        customerId: custId,
        projectId: p.projectId || seeded.projectId,
        cgstRate: seeded.cgstRate,
        sgstRate: seeded.sgstRate,
        igstRate: seeded.igstRate,
        taxAuto: false,
        taxSource: seeded.taxSource,
        zeroTaxConfirmed: false,
        notes: p.notes || seeded.notes,
        deliveryDestination: p.deliveryDestination || cust?.address || "",
        buyerGstin: cust?.gstin || p.buyerGstin,
        buyerAddress: cust?.address || p.buyerAddress,
        buyerStateName: cust?.stateName || p.buyerStateName,
        buyerStateCode: cust?.stateCode || p.buyerStateCode,
      };
    });
  };

  const handleEdit = (inv: Invoice) => {
    setForm({
      customerId: inv.customerId ?? "",
      projectId: inv.projectId ?? "",
      dcId: inv.dcId ?? "",
      lineItems: inv.lineItems ?? [newItem()],
      cgstRate: inv.cgstRate ?? 0,
      sgstRate: inv.sgstRate ?? 0,
      igstRate: inv.igstRate ?? 0,
      invoiceDate: inv.invoiceDate ?? "",
      dueDate: inv.dueDate ?? "",
      paymentTerms: inv.paymentTerms ?? "30 days",
      deliveryVehicleNo: inv.deliveryVehicleNo ?? "",
      deliveryDestination: inv.deliveryDestination ?? "",
      shipToSameAsBill: isShipSameAsBill(
        inv.buyerAddress,
        inv.deliveryDestination,
      ),
      // Real one-to-many list (Phase 48). Falls back to the legacy single
      // poNumber/poDate only as defensive belt-and-suspenders — every
      // real invoice already has this backfilled into purchaseOrders by
      // the phase-48 migration, so this fallback should never actually
      // fire for real data.
      purchaseOrders:
        inv.purchaseOrders && inv.purchaseOrders.length > 0
          ? inv.purchaseOrders
          : inv.poNumber
            ? [
                {
                  id: crypto.randomUUID(),
                  poNumber: inv.poNumber,
                  poDate: inv.poDate,
                },
              ]
            : [],
      invoiceType: inv.invoiceType ?? "tax",
      buyerGstin: inv.buyerGstin ?? "",
      buyerAddress: inv.buyerAddress ?? "",
      buyerStateName: inv.buyerStateName ?? "",
      buyerStateCode: inv.buyerStateCode ?? "",
      placeOfSupplyStateCode: inv.placeOfSupplyStateCode ?? "",
      taxAuto: false,
      taxSource: "",
      zeroTaxConfirmed: false,
      reminderEnabled: inv.reminderEnabled ?? true,
      reminderIntervalDays: inv.reminderIntervalDays ?? 5,
      reminderFrequencyDays: (inv as any).reminderFrequencyDays ?? 5,
      invoiceNumber: inv.invNo ?? "",
      selectedEmail: inv.selectedEmail ?? "",
      // Terms & Conditions fix — load the invoice's own saved snapshot,
      // never the current company default (same openEdit() pattern
      // CompanyPOs.tsx already uses).
      // Seed with the EFFECTIVE text (what this invoice actually prints),
      // not the raw stored value — a NULL snapshot prints the company/default
      // conditions, so an empty form here made one added condition replace them.
      termsAndConditions: effectiveInvoiceTerms(
        inv.termsAndConditions,
        settings.companyTerms,
      ),
      notes: inv.notes ?? "",
    });
    setSelectedQuotationId("");
    dispatchDialog({ type: "edit", invoice: inv });
  };

  // Duplicate = an UNSAVED new invoice seeded from `inv`. handleEdit copies
  // every commercial field (customer, addresses, lines with their project/PO
  // links, HSN, rates, taxes, terms, notes); the overrides below reset the
  // identity. dispatch "new" leaves no editing target, so Save can only create
  // — it can never overwrite the source — and the number is allocated by
  // handleSave on success, so cancelling consumes none. Payment, status, E-Way
  // Bill and attachments are not form fields, so they never carry over; the
  // quotation lineage is deliberately not copied (it would bypass the
  // billed-quantity guard). PO line quantities are re-checked by the form and
  // by check_po_item_remaining on save, with no "own saved" credit.
  const openDuplicate = (inv: Invoice) => {
    handleEdit(inv);
    setForm((f) => ({
      ...f,
      lineItems: f.lineItems.map((li) => ({ ...li })),
      invoiceNumber: previewInvNo(),
      invoiceDate: todayStr(),
      dueDate: "",
      dcId: "",
    }));
    dispatchDialog({ type: "new" });
    toast.info(
      `Duplicated from ${inv.invNo}. Review the draft, then save to create the new invoice.`,
    );
  };

  // A NEW invoice's rates follow the suggestion (supplier state vs place of supply, standard rate from
  // Settings) until the user edits a rate. Never touches an invoice being edited, a Duplicate, or a quotation draft.
  const { companyStateCode, companyGstin, defaultGstRate } = settings;
  const { taxAuto, placeOfSupplyStateCode, buyerStateCode, buyerGstin } = form;
  useEffect(() => {
    if (!open || editingInvoice || !taxAuto) return;
    // No suggestion possible (unknown state / no standard rate) -> back to 0, so a rate suggested for
    // an earlier customer never lingers; the warning below then says what is missing.
    const r = suggestTax(
      { companyStateCode, companyGstin, defaultGstRate },
      { placeOfSupplyStateCode, buyerStateCode, buyerGstin },
    ).rates ?? { cgstRate: 0, sgstRate: 0, igstRate: 0 };
    setForm((f) =>
      f.cgstRate === r.cgstRate &&
      f.sgstRate === r.sgstRate &&
      f.igstRate === r.igstRate
        ? f
        : { ...f, ...r, zeroTaxConfirmed: false },
    );
  }, [
    open,
    editingInvoice,
    taxAuto,
    companyStateCode,
    companyGstin,
    defaultGstRate,
    placeOfSupplyStateCode,
    buyerStateCode,
    buyerGstin,
  ]);

  // What the selected quotation still has to bill (new invoices only). The
  // server re-checks on save (create_invoice + the billing trigger); this is for the
  // strip under the picker and a friendly pre-check before a number is used.
  useEffect(() => {
    setQuotationQtyInput(null);
    setQuotationRemaining(null);
    if (!open || editingInvoice || !selectedQuotationId) return;
    let cancelled = false;
    getQuotationRemainingRemote(selectedQuotationId).then((res) => {
      if (!cancelled && res.status === "success" && res.data)
        setQuotationRemaining(res.data);
    });
    return () => {
      cancelled = true;
    };
  }, [open, editingInvoice, selectedQuotationId]);

  // The Quotations page's "Create Invoice" lands here with a quotation id: open
  // ONE new draft from it (once per id), never create an invoice outright.
  const draftAppliedFor = useRef("");
  // biome-ignore lint/correctness/useExhaustiveDependencies: openNewInvoice/applyQuotation are re-created each render; the guard ref makes this fire once per id
  useEffect(() => {
    if (!draftFromQuotationId || !pCreate) return;
    if (draftAppliedFor.current === draftFromQuotationId) return;
    if (!(quotations || []).some((q) => q.id === draftFromQuotationId)) return;
    draftAppliedFor.current = draftFromQuotationId;
    openNewInvoice();
    applyQuotation(draftFromQuotationId);
  }, [draftFromQuotationId, quotations, pCreate]);

  const handleSave = async (confirmedZeroTax = false) => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      if (!form.customerId) {
        toast.error("Select customer");
        setIsSaving(false);
        return;
      }
      // A new tax invoice with no GST at all is saved only when someone says so: unconfigured settings must
      // not quietly become a zero-tax invoice. Editing an existing invoice keeps whatever it has.
      if (
        !editingInvoice &&
        form.invoiceType !== "proforma" &&
        subtotal > 0 &&
        basis.needsConfirmation &&
        !confirmedZeroTax
      ) {
        setZeroTaxPrompt(basis.text);
        setIsSaving(false);
        return;
      }
      // Friendly pre-check; the database (check_po_item_remaining) is the
      // real guard and also covers concurrent invoices.
      for (const [itemId, qty] of Object.entries(sumByPoItem(form.lineItems))) {
        const b = poBalances[itemId];
        if (!b) continue;
        const v = poLineView(
          b.ordered,
          b.invoiced,
          ownPoSaved[itemId] ?? 0,
          qty,
        );
        if (v.over) {
          const desc = form.lineItems.find(
            (l) => l.masterPoItemId === itemId,
          )?.desc;
          toast.error(
            `"${desc}" exceeds the Customer PO: ${qty} requested, ${v.remaining} remaining.`,
          );
          setIsSaving(false);
          return;
        }
      }
      // Quotation billing (new invoices only): validate the quantity against
      // what the quotation still has, for a friendly message. The database
      // (create_invoice + trg_qi_check_remaining) is the real guard
      // and also covers a concurrent invoice slipping in after this check.
      let quotationLink: { quotationId: string; quantity: number } | undefined;
      if (!editingInvoice && selectedQuotationId) {
        const billed = quotationBilledQty(form.lineItems, quotationQtyInput);
        if (!(billed > 0)) {
          toast.error(
            "Enter the quantity this invoice bills against the quotation.",
          );
          setIsSaving(false);
          return;
        }
        const fresh = await getQuotationRemainingRemote(selectedQuotationId);
        if (fresh.status !== "success" || !fresh.data) {
          toast.error(
            "Could not check the quotation's remaining quantity. Please try again.",
          );
          setIsSaving(false);
          return;
        }
        if (billed > fresh.data.remaining) {
          toast.error(
            `Exceeds the quotation: ${billed} requested, ${fresh.data.remaining} remaining.`,
          );
          setIsSaving(false);
          return;
        }
        quotationLink = { quotationId: selectedQuotationId, quantity: billed };
      }
      // Due Date used to be left blank by default (rendering as an
      // unexplained "—" in the list) unless the user manually filled it
      // in — nothing derived it from Payment Terms even though that field
      // sits right next to it. Auto-fill from invoiceDate + the parsed
      // number of days in paymentTerms (e.g. "30 days") whenever the user
      // hasn't set one explicitly, so a due date is always present exactly
      // like customerId already is required to be.
      const resolvedDueDate = (() => {
        if (form.dueDate) return form.dueDate;
        const daysMatch = form.paymentTerms?.match(/\d+/);
        const days = daysMatch ? Number.parseInt(daysMatch[0], 10) : 30;
        const base = new Date(form.invoiceDate || todayStr());
        if (Number.isNaN(base.getTime())) return form.dueDate;
        base.setDate(base.getDate() + days);
        return base.toISOString().split("T")[0];
      })();
      // Validate against DC quantity
      if (form.dcId && availableQty !== null) {
        const totalInvoiceQty = form.lineItems.reduce(
          (s, li) => s + (li.qty || 0),
          0,
        );
        if (totalInvoiceQty > availableQty) {
          toast.error("Cannot invoice more than dispatched quantity");
          setIsSaving(false);
          return;
        }
      }
      if (form.projectId) {
        const selectedProj = (projects || []).find(
          (p) => p.id === form.projectId,
        );
        if (selectedProj && selectedProj.totalQty == null) {
          toast.error(
            "Selected project has no Total Quantity set. Please update the project first.",
          );
          setIsSaving(false);
          return;
        }
      }
      // Derive invoice number: use user-provided or generate preview.
      // usingAutoNumber tracks whether the user left the field at its
      // auto-generated suggestion (vs typed a custom number). An auto number
      // is allocated by the server INSIDE the create transaction
      // (create_invoice), so a rejected save never consumes a number; the
      // preview is only a suggestion. A user-typed number is never replaced.
      const previewSuggestion = previewInvNo();
      const typedInvoiceNumber = (form as any).invoiceNumber?.trim();
      const usingAutoNumber =
        !typedInvoiceNumber || typedInvoiceNumber === previewSuggestion;
      const invNoToUse = typedInvoiceNumber || previewSuggestion;
      // Validate a typed number is not already used (only on create; the
      // database unique constraint remains the real guard).
      if (!editingInvoice && !usingAutoNumber) {
        const duplicate = (invoices || []).find((i) => i.invNo === invNoToUse);
        if (duplicate) {
          toast.error(
            `Invoice number ${invNoToUse} already exists. Please use a different number.`,
          );
          setIsSaving(false);
          return;
        }
      }
      // Hardening pass - fixes a real bug found during this pass: the
      // visible, editable "Invoice Number" input's value was previously
      // discarded on save for an EXISTING invoice (the payload always
      // used editingInvoice.invNo, never what this typed/edited). Now
      // detected and validated here; the actual rename happens via the
      // atomic rename_document_number RPC after the main save succeeds
      // (see below), same pattern as every other centralized type.
      const invNoChanged =
        !!editingInvoice &&
        typedInvoiceNumber &&
        typedInvoiceNumber !== editingInvoice.invNo;
      if (invNoChanged && editingInvoice) {
        const validation = validateManualNumberEdit(
          typedInvoiceNumber,
          editingInvoice.invNo,
        );
        if (!validation.ok) {
          toast.error(validation.error);
          setIsSaving(false);
          return;
        }
      }
      // Derive selectedEmail
      const selectedCust =
        (customers || []).find((c) => c.id === form.customerId) ?? null;
      const selectedEmailToSave =
        (form as any).selectedEmail ||
        selectedCust?.primaryEmail ||
        selectedCust?.email ||
        "";

      // The database keeps status = f(total, received), but it cannot refuse a
      // lower total (lines are replaced in separate requests), so stop it here:
      // a total below the money already received would show as Paid with an
      // overpayment. Record a refund/credit note instead of shrinking the invoice.
      if (
        editingInvoice &&
        Math.round(total * 100) <
          Math.round((editingInvoice.paidAmount ?? 0) * 100)
      ) {
        toast.error(
          `Total ₹${total.toLocaleString("en-IN")} is below the ₹${(editingInvoice.paidAmount ?? 0).toLocaleString("en-IN")} already received on this invoice.`,
        );
        setIsSaving(false);
        return;
      }
      if (editingInvoice) {
        const result = await updateInvoiceRemote({
          id: editingInvoice.id,
          invNo: editingInvoice.invNo,
          dcId: form.dcId,
          customerId: form.customerId,
          projectId: form.projectId,
          lineItems: form.lineItems,
          subtotal,
          cgstRate: form.cgstRate,
          sgstRate: form.sgstRate,
          igstRate: form.igstRate,
          cgstAmt,
          sgstAmt,
          igstAmt,
          totalAmount: total,
          invoiceDate: form.invoiceDate,
          dueDate: resolvedDueDate,
          paymentTerms: form.paymentTerms,
          status: editingInvoice.status,
          paidAmount: editingInvoice.paidAmount,
          deliveryVehicleNo: form.deliveryVehicleNo,
          deliveryDestination: resolveShipTo(
            form.shipToSameAsBill,
            form.buyerAddress,
            form.deliveryDestination,
          ),
          // Legacy single-PO fields kept in sync as a snapshot of the
          // first real PO (backward compatibility - never left silently
          // null just because the UI now saves through the list below).
          poNumber: form.purchaseOrders[0]?.poNumber || "",
          poDate: form.purchaseOrders[0]?.poDate || "",
          purchaseOrders: form.purchaseOrders,
          buyerGstin: form.buyerGstin,
          buyerAddress: form.buyerAddress,
          buyerStateName: form.buyerStateName,
          buyerStateCode: form.buyerStateCode,
          placeOfSupplyStateCode:
            form.placeOfSupplyStateCode.trim() || undefined,
          invoiceType: form.invoiceType ?? "tax",
          selectedEmail: selectedEmailToSave,
          reminderEnabled: editingInvoice.reminderEnabled,
          reminderIntervalDays: editingInvoice.reminderIntervalDays,
          reminderFrequencyDays: editingInvoice.reminderFrequencyDays,
          nextReminderAt: editingInvoice.nextReminderAt,
          lastReminderSentAt: editingInvoice.lastReminderSentAt,
          reminderCount: editingInvoice.reminderCount,
          nextReminderCustomDate: editingInvoice.nextReminderCustomDate,
          termsAndConditions: form.termsAndConditions,
          notes: form.notes,
        });

        if (result.status === "unauthenticated") {
          toast.error("You must be signed in to update an invoice");
          return;
        }
        if (result.status === "denied") {
          toast.error("You do not have permission to update invoices");
          return;
        }
        if (result.status === "error" || !result.data) {
          toast.error(result.error || "Failed to update invoice");
          return;
        }
        updateInvoice(result.data);
        toast.success("Invoice updated");
        if (invNoChanged && editingInvoice) {
          const renameResult = await renameDocumentNumber(
            "INV",
            editingInvoice.id,
            typedInvoiceNumber,
          );
          if (renameResult.status !== "success") {
            toast.error(
              renameResult.error ??
                "Invoice saved, but the number could not be changed.",
            );
          } else {
            updateInvoice({ ...result.data, invNo: typedInvoiceNumber });
          }
        }
      } else {
        const result = await createInvoiceRemote(
          {
            invNo: invNoToUse,
            dcId: form.dcId,
            customerId: form.customerId,
            projectId: form.projectId,
            lineItems: form.lineItems,
            subtotal,
            cgstRate: form.cgstRate,
            sgstRate: form.sgstRate,
            igstRate: form.igstRate,
            cgstAmt,
            sgstAmt,
            igstAmt,
            totalAmount: total,
            invoiceDate: form.invoiceDate,
            dueDate: resolvedDueDate,
            paymentTerms: form.paymentTerms,
            status: "Unpaid",
            paidAmount: 0,
            deliveryVehicleNo: form.deliveryVehicleNo,
            deliveryDestination: resolveShipTo(
              form.shipToSameAsBill,
              form.buyerAddress,
              form.deliveryDestination,
            ),
            poNumber: form.purchaseOrders[0]?.poNumber || "",
            poDate: form.purchaseOrders[0]?.poDate || "",
            purchaseOrders: form.purchaseOrders,
            buyerGstin: form.buyerGstin,
            buyerAddress: form.buyerAddress,
            buyerStateName: form.buyerStateName,
            buyerStateCode: form.buyerStateCode,
            placeOfSupplyStateCode:
              form.placeOfSupplyStateCode.trim() || undefined,
            invoiceType: form.invoiceType ?? "tax",
            selectedEmail: selectedEmailToSave,
            reminderEnabled: (form as any).reminderEnabled ?? true,
            reminderIntervalDays: (form as any).reminderIntervalDays ?? 5,
            reminderFrequencyDays: (form as any).reminderFrequencyDays ?? 5,
            nextReminderAt: resolvedDueDate || new Date().toISOString(),
            lastReminderSentAt: null,
            reminderCount: 0,
            nextReminderCustomDate: null,
            termsAndConditions: form.termsAndConditions,
            notes: form.notes,
          },
          // usingAutoNumber (computed above): true = the server allocates
          // the number inside the create transaction; false = the user
          // deliberately typed one (used as is, never swapped silently).
          { allocateNumber: usingAutoNumber, quotationLink },
        );

        if (result.status === "unauthenticated") {
          toast.error("You must be signed in to create an invoice");
          return;
        }
        if (result.status === "denied") {
          toast.error("You do not have permission to create invoices");
          return;
        }
        if (result.status === "error" || !result.data) {
          toast.error(result.error || "Failed to create invoice");
          return;
        }

        addInvoice(result.data);
        toast.success(`Invoice ${result.data.invNo} created`);
        // Task 6 - manual-edit sequence policy: a user-typed custom
        // number must never be produced again by a future automatic
        // allocation. Best-effort - a failure here doesn't affect the
        // invoice that was already created successfully.
        if (!usingAutoNumber) {
          const suffix = extractNumericSuffix(result.data.invNo);
          if (suffix !== null) void recordManualDocumentNumber("INV", suffix);
        }
        if (form.projectId) {
          addProjectActivity(
            form.projectId,
            "invoice_generated",
            `Invoice ${result.data.invNo} generated — ${fmt(total)}`,
            currentUser?.username ?? "system",
          );
        }
      }
      handleAfterSave();
    } finally {
      setIsSaving(false);
    }
  };

  // Shared by both the mobile-card and desktop-table delete buttons.
  // ON DELETE CASCADE (payments_invoice_id_fkey, invoice_items_invoice_id_
  // fkey - confirmed via Phase 9's own committed migration) removes linked
  // invoice_items/payments server-side; local state is kept in sync here
  // by also filtering out any now-orphaned local payments for this
  // invoice (the frontend never did this before migration since there
  // was no cascade to mirror).
  const handleDeleteInvoice = async (invoiceId: string) => {
    const result = await deleteInvoiceRemote(invoiceId);
    if (result.status === "unauthenticated") {
      toast.error("You must be signed in to delete an invoice");
      return;
    }
    if (result.status === "denied") {
      toast.error("You do not have permission to delete invoices");
      return;
    }
    if (result.status === "error") {
      toast.error(result.error || "Failed to delete invoice");
      return;
    }
    deleteInvoice(invoiceId);
    removePaymentsForInvoice(invoiceId);
    toast.success("Invoice deleted");
  };

  const fmt = (n: number) => `₹${(n ?? 0).toLocaleString("en-IN")}`;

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

  // Component I's table-action rule: this row was 6 bare icon-only
  // buttons (View/Edit/Print/Download/Share/Delete) duplicated once for
  // the desktop table and once for the mobile card — the same real "icon
  // soup" pattern already fixed on Quotations/DeliveryChallans this
  // phase. Every handler and permission gate is unchanged; extracting one
  // shared component (matching QuotationRowActions' own precedent) also
  // removes the duplicate-maintenance risk of two copies drifting apart.
  const InvoiceRowActions = ({ inv, i }: { inv: Invoice; i: number }) => (
    <RowActions
      primary={[
        // Global record-navigation rule (§1/§4) — "View" removed: the row
        // itself (desktop) and the INV No. button (both layouts) already
        // open this exact same preview via setViewInvoice, so a duplicate
        // explicit button here would be redundant.
        ...(pEdit
          ? [
              {
                label: "Edit",
                icon: Pencil,
                onClick: () => handleEdit(inv),
                "data-ocid": `invoices.edit_button.${i + 1}`,
              },
            ]
          : []),
      ]}
      overflow={[
        ...(pCreate
          ? [
              {
                label: "Duplicate",
                icon: Copy,
                onClick: () => openDuplicate(inv),
                "data-ocid": `invoices.duplicate_button.${i + 1}`,
              },
            ]
          : []),
        ...(pPrint
          ? [
              {
                label: "Print",
                icon: Printer,
                onClick: () => handlePrint(inv),
                "data-ocid": `invoices.print_button.${i + 1}`,
              },
            ]
          : []),
        ...(pDownload
          ? [
              {
                label: "Download PDF",
                icon: Download,
                onClick: () => handleDownload(inv),
                "data-ocid": `invoices.download_button.${i + 1}`,
              },
            ]
          : []),
        ...(pShare
          ? [
              {
                label: "Share",
                icon: Share2,
                onClick: () => handleShare(inv),
                "data-ocid": `invoices.share_button.${i + 1}`,
              },
            ]
          : []),
        ...(pDelete
          ? [
              {
                label: "Delete",
                icon: Trash2,
                destructive: true,
                onClick: () => setDeleteInvoiceId(inv.id),
                "data-ocid": `invoices.delete_button.${i + 1}`,
              },
            ]
          : []),
      ]}
    />
  );

  return (
    <div className="space-y-4" data-ocid="invoices.page">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">GST Invoices</h1>
          <p className="text-sm text-muted-foreground">
            {(invoices || []).length} invoice
            {(invoices || []).length !== 1 ? "s" : ""}
          </p>
        </div>
        {pCreate && (
          <Button
            size="sm"
            onClick={openNewInvoice}
            data-ocid="invoices.create.primary_button"
          >
            <Plus className="w-4 h-4 mr-1" /> New Invoice
          </Button>
        )}
      </div>

      {/* Search Bar */}
      <div className="relative max-w-sm">
        <Search className="absolute left-2.5 top-2.5 w-3.5 h-3.5 text-muted-foreground" />
        <Input
          data-ocid="invoices.search_input"
          className="pl-8 h-8 text-sm"
          placeholder="Search by customer, invoice no, PO no..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {/* Mobile card layout (< md) */}
      <div className="md:hidden space-y-3" data-ocid="invoices.list.cards">
        {filtered.map((inv, i) => {
          const cust = customers.find((c) => c.id === inv.customerId);
          return (
            // Card onClick is a mouse/touch convenience only — the real
            // keyboard-accessible control is the INV No. <button> nested
            // below, which calls the same handler.
            // biome-ignore lint/a11y/useKeyWithClickEvents: see comment above
            <div
              key={inv.id}
              className="rounded-lg border bg-card p-4 shadow-sm cursor-pointer active:bg-muted/40"
              onClick={() => setViewInvoice(inv)}
              data-ocid={`invoices.list.item.${i + 1}`}
            >
              <div className="flex items-start justify-between mb-3">
                <div>
                  <button
                    type="button"
                    className="font-mono font-bold text-sm hover:underline focus-visible:underline"
                    onClick={(e) => {
                      e.stopPropagation();
                      setViewInvoice(inv);
                    }}
                    data-ocid={`invoices.list.card_open_button.${i + 1}`}
                  >
                    {inv.invNo ?? "—"}
                  </button>
                  <div className="text-base font-semibold mt-0.5">
                    {cust?.name ?? "—"}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <InvoiceStatusBadges inv={inv} />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
                <div>
                  <div className="text-xs text-muted-foreground">Date</div>
                  <div className="text-sm font-medium">
                    {inv.invoiceDate ?? "—"}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Amount</div>
                  <div className="text-sm font-semibold">
                    {fmt(inv.totalAmount ?? 0)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Paid</div>
                  <div className="text-sm font-medium text-success">
                    {fmt(inv.paidAmount ?? 0)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">
                    PO No.{(inv.purchaseOrders?.length ?? 0) > 1 ? "s" : ""}
                  </div>
                  <div className="text-sm font-mono truncate max-w-[10rem]">
                    {inv.purchaseOrders && inv.purchaseOrders.length > 0
                      ? inv.purchaseOrders.map((po) => po.poNumber).join(", ")
                      : inv.poNumber || "—"}
                  </div>
                </div>
              </div>
              {(() => {
                const daysAfterDue = overdueDays(inv);
                if (daysAfterDue > 0) {
                  return (
                    <div className="text-xs text-destructive font-medium mt-1">
                      {daysAfterDue} days overdue
                    </div>
                  );
                }
                return null;
              })()}
              {/* Mouse-only stopPropagation guard so the card's own onClick
                  (View) doesn't fire when using the RowActions
                  below — both already have their own keyboard handling. */}
              {/* biome-ignore lint/a11y/useKeyWithClickEvents: see comment above */}
              <div
                className="flex items-center justify-between border-t pt-3"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="ml-auto">
                  <InvoiceRowActions inv={inv} i={i} />
                </div>
              </div>
            </div>
          );
        })}
        {filtered.length === 0 && (
          <div
            className="text-center py-10 text-sm text-muted-foreground"
            data-ocid="invoices.list.empty_state"
          >
            No invoices found
          </div>
        )}
      </div>

      {/* Desktop table (>= md) */}
      <div className="table-wrapper">
        <div
          className="hidden md:block rounded-md border"
          data-ocid="invoices.list.table"
        >
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40">
                <TableHead className="text-xs font-semibold">INV No.</TableHead>
                <TableHead className="text-xs font-semibold">
                  Customer
                </TableHead>
                <TableHead className="text-xs font-semibold">PO No.</TableHead>
                <TableHead className="text-xs font-semibold">
                  Invoice Date
                </TableHead>
                <TableHead className="text-xs font-semibold">
                  Due Date
                </TableHead>
                <TableHead className="text-xs font-semibold">
                  Delay Info
                </TableHead>
                <TableHead className="text-xs font-semibold">Total</TableHead>
                <TableHead className="text-xs font-semibold">Paid</TableHead>
                <TableHead className="text-xs font-semibold">Status</TableHead>
                <TableHead className="text-xs font-semibold">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((inv, i) => {
                const cust = customers.find((c) => c.id === inv.customerId);
                return (
                  <TableRow
                    key={inv.id}
                    data-ocid={`invoices.list.row.${i + 1}`}
                    onClick={() => setViewInvoice(inv)}
                    className="cursor-pointer hover:bg-muted/50"
                  >
                    <TableCell className="text-xs font-mono font-semibold">
                      <button
                        type="button"
                        className="hover:underline focus-visible:underline"
                        onClick={(e) => {
                          e.stopPropagation();
                          setViewInvoice(inv);
                        }}
                        data-ocid={`invoices.list.open_button.${i + 1}`}
                      >
                        {inv.invNo ?? "\u2014"}
                      </button>
                    </TableCell>
                    <TableCell className="text-sm">
                      {cust?.name ?? "\u2014"}
                    </TableCell>
                    <TableCell
                      className="text-xs font-mono truncate max-w-[10rem]"
                      title={inv.purchaseOrders
                        ?.map((po) => po.poNumber)
                        .join(", ")}
                    >
                      {inv.purchaseOrders && inv.purchaseOrders.length > 0
                        ? inv.purchaseOrders.map((po) => po.poNumber).join(", ")
                        : inv.poNumber || "\u2014"}
                    </TableCell>
                    <TableCell className="text-xs">
                      {inv.invoiceDate ?? "\u2014"}
                    </TableCell>
                    <TableCell className="text-xs">
                      {inv.dueDate ?? "\u2014"}
                    </TableCell>
                    <TableCell className="text-xs">
                      {(() => {
                        const daysAfterDelivery = daysBetween(
                          (inv as any).deliveryDate,
                        );
                        const daysAfterDue = overdueDays(inv);
                        return (
                          <div className="space-y-0.5">
                            {daysAfterDelivery > 0 && (
                              <div className="text-muted-foreground">
                                {daysAfterDelivery}d since delivery
                              </div>
                            )}
                            {daysAfterDue > 0 && (
                              <div className="text-destructive font-medium">
                                {daysAfterDue}d overdue
                              </div>
                            )}
                            {daysAfterDelivery === 0 && daysAfterDue === 0 && (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </div>
                        );
                      })()}
                    </TableCell>
                    <TableCell className="text-sm font-semibold">
                      {fmt(inv.totalAmount ?? 0)}
                    </TableCell>
                    <TableCell className="text-sm text-success">
                      {fmt(inv.paidAmount ?? 0)}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1">
                        <InvoiceStatusBadges inv={inv} />
                      </div>
                    </TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <InvoiceRowActions inv={inv} i={i} />
                    </TableCell>
                  </TableRow>
                );
              })}
              {filtered.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={10}
                    className="text-center py-8 text-sm text-muted-foreground"
                    data-ocid="invoices.list.empty_state"
                  >
                    No invoices
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* Print View Dialog */}
      <InvoicePrintView
        // Re-derived from the live store array (not the stale snapshot
        // captured when "View" was clicked) so an in-dialog action like
        // attaching the E-Way Bill document is reflected immediately,
        // without needing its own callback plumbing back to this state.
        invoice={
          viewInvoice
            ? (invoices.find((inv) => inv.id === viewInvoice.id) ?? viewInvoice)
            : null
        }
        customer={
          customers.find((c) => c.id === viewInvoice?.customerId) ?? null
        }
        open={!!viewInvoice}
        onClose={() => {
          setViewInvoice(null);
        }}
        onViewProject={onViewProject}
        onViewCustomer={onViewCustomer}
        onViewQuotation={onViewQuotation}
        onViewDeliveryChallan={onViewDeliveryChallan}
      />

      <Dialog
        open={open}
        onOpenChange={(o) => {
          if (!o) closeDialog(); // X, Escape, overlay click
        }}
      >
        <DialogContent
          className="sm:max-w-4xl w-[95vw] max-h-[90vh] flex flex-col overflow-hidden"
          data-ocid="invoices.dialog"
        >
          <DialogHeader>
            <DialogTitle>
              {editingInvoice ? "Edit Invoice" : "New GST Invoice"}
            </DialogTitle>
          </DialogHeader>
          <form
            className="flex flex-col min-h-0 flex-1"
            onSubmit={(e) => {
              e.preventDefault();
              handleSave();
            }}
          >
            <div className="modal-body">
              <div className="form-grid mt-2">
                {/* Invoice Number */}
                <div>
                  <Label className="text-xs">Invoice Number</Label>
                  <Input
                    data-ocid="invoices.form.invoiceNumber.input"
                    className="mt-1 h-8 text-sm"
                    value={(form as any).invoiceNumber || ""}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, invoiceNumber: e.target.value }))
                    }
                    placeholder="INV-2026-001"
                  />
                </div>

                {/* Invoice Type Toggle */}
                <div className="col-span-2">
                  <Label className="text-xs">Invoice Type</Label>
                  <div className="flex gap-2 mt-1">
                    <button
                      type="button"
                      onClick={() =>
                        setForm((p) => ({ ...p, invoiceType: "tax" }))
                      }
                      className={`px-4 py-1.5 rounded text-xs font-semibold border transition-colors ${(form.invoiceType ?? "tax") === "tax" ? "bg-primary text-primary-foreground border-primary" : "bg-background text-muted-foreground border-border hover:bg-muted"}`}
                      data-ocid="invoices.form.tax_invoice.toggle"
                    >
                      Tax Invoice
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setForm((p) => ({ ...p, invoiceType: "proforma" }))
                      }
                      className={`px-4 py-1.5 rounded text-xs font-semibold border transition-colors ${form.invoiceType === "proforma" ? "bg-warning text-warning-foreground border-warning" : "bg-background text-muted-foreground border-border hover:bg-muted"}`}
                      data-ocid="invoices.form.proforma_invoice.toggle"
                    >
                      Proforma Invoice
                    </button>
                  </div>
                </div>
                {/* Quotation — optional, auto-fills PO + line items */}
                <div className="col-span-3">
                  <Label className="text-xs">Select Quotation (optional)</Label>
                  <Select
                    value={selectedQuotationId}
                    onValueChange={applyQuotation}
                  >
                    <SelectTrigger
                      data-ocid="invoices.form.quotation.select"
                      className="mt-1 h-8 text-sm"
                    >
                      <SelectValue placeholder="Select quotation to auto-fill..." />
                    </SelectTrigger>
                    <SelectContent>
                      {(quotations || [])
                        .filter(
                          (q) =>
                            q.status === "Accepted" ||
                            q.status === "Sent" ||
                            q.status === "Draft",
                        )
                        .map((q) => {
                          const cust = (customers || []).find(
                            (c) => c.id === q.customerId,
                          );
                          return (
                            <SelectItem
                              key={q.id}
                              value={q.id}
                              className="text-sm"
                            >
                              {q.qtNo} — {cust?.name || "Unknown"}{" "}
                              {q.status !== "Accepted" ? `(${q.status})` : ""}
                            </SelectItem>
                          );
                        })}
                    </SelectContent>
                  </Select>
                  {!editingInvoice &&
                    selectedQuotationId &&
                    (() => {
                      const qt = (quotations || []).find(
                        (q) => q.id === selectedQuotationId,
                      );
                      const billed = quotationBilledQty(
                        form.lineItems,
                        quotationQtyInput,
                      );
                      const over =
                        quotationRemaining !== null &&
                        billed > quotationRemaining.remaining;
                      return (
                        <div
                          className="mt-2 rounded border bg-muted/40 p-2 text-xs space-y-1.5"
                          data-ocid="invoices.form.quotation_link"
                        >
                          <p>
                            Billing against <b>{qt?.qtNo ?? "quotation"}</b>
                            {quotationRemaining
                              ? ` — total ${quotationRemaining.total}, already billed or dispatched ${quotationRemaining.consumed}, remaining ${quotationRemaining.remaining}.`
                              : " — checking the remaining quantity…"}
                          </p>
                          <div className="flex items-center gap-2">
                            <Label
                              htmlFor="inv-quotation-qty"
                              className="text-xs"
                            >
                              Quantity billed on this invoice
                            </Label>
                            <Input
                              id="inv-quotation-qty"
                              type="number"
                              min={0}
                              className="h-7 w-24 text-xs"
                              value={quotationQtyInput ?? String(billed)}
                              onChange={(e) =>
                                setQuotationQtyInput(e.target.value)
                              }
                              data-ocid="invoices.form.quotation_qty.input"
                            />
                          </div>
                          {over && (
                            <p className="text-destructive">
                              Exceeds the {quotationRemaining?.remaining}{" "}
                              remaining. Reduce the line quantities (or this
                              figure) — the server will reject it otherwise.
                            </p>
                          )}
                        </div>
                      );
                    })()}
                </div>
                {/* Customer — full width, auto-fills buyer fields */}
                <div className="col-span-3">
                  <Label className="text-xs">Customer *</Label>
                  <CustomerSelect
                    value={form.customerId}
                    onChange={(v) => {
                      const cust = customers.find((c) => c.id === v);
                      setForm((p) => ({
                        ...p,
                        customerId: v,
                        deliveryDestination: cust?.address || "",
                        buyerGstin: cust?.gstin || "",
                        buyerAddress: cust?.address || "",
                        buyerStateName: cust?.stateName || "",
                        buyerStateCode: cust?.stateCode || "",
                        placeOfSupplyStateCode: "",
                        selectedEmail: cust?.primaryEmail || cust?.email || "",
                      }));
                    }}
                    className="mt-1 w-full"
                    data-ocid="invoices.form.customer.select"
                  />
                </div>
                {/* Bill To / Ship To — invoice-level snapshots only; the
                    customer's own permanent address is never written. Ship
                    To is stored in invoices.delivery_destination; "same as
                    Bill To" is derived on load (see lib/invoiceAddress.ts). */}
                <div className="col-span-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label className="text-xs">Bill To Address</Label>
                    <textarea
                      data-ocid="invoices.form.billTo.textarea"
                      className="mt-1 w-full text-sm border rounded p-2 min-h-[64px] resize-none bg-background"
                      placeholder="Billing address"
                      value={form.buyerAddress}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, buyerAddress: e.target.value }))
                      }
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <Label className="text-xs">Ship To Address</Label>
                      <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
                        <input
                          type="checkbox"
                          data-ocid="invoices.form.shipToSame.checkbox"
                          checked={form.shipToSameAsBill}
                          onChange={(e) =>
                            setForm((p) => ({
                              ...p,
                              shipToSameAsBill: e.target.checked,
                              deliveryDestination:
                                p.deliveryDestination || p.buyerAddress,
                            }))
                          }
                        />
                        Same as Bill To
                      </label>
                    </div>
                    {!form.shipToSameAsBill &&
                      (() => {
                        const saved =
                          (customers || []).find(
                            (c) => c.id === form.customerId,
                          )?.deliveryAddresses ?? [];
                        if (saved.length === 0) return null;
                        return (
                          <select
                            className="mt-1 flex h-8 w-full rounded-md border border-input bg-background px-2 py-1 text-xs"
                            value=""
                            onChange={(e) => {
                              const a = saved.find(
                                (x) => x.id === e.target.value,
                              );
                              if (a)
                                setForm((p) => ({
                                  ...p,
                                  deliveryDestination: a.address,
                                }));
                            }}
                            data-ocid="invoices.form.shipToSaved.select"
                          >
                            <option value="">
                              Use a saved delivery address…
                            </option>
                            {saved.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.label}
                              </option>
                            ))}
                          </select>
                        );
                      })()}
                    <textarea
                      data-ocid="invoices.form.shipTo.textarea"
                      className="mt-1 w-full text-sm border rounded p-2 min-h-[64px] resize-none bg-background disabled:opacity-60"
                      placeholder="Shipping / delivery address"
                      disabled={form.shipToSameAsBill}
                      value={
                        form.shipToSameAsBill
                          ? form.buyerAddress
                          : form.deliveryDestination
                      }
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          deliveryDestination: e.target.value,
                        }))
                      }
                    />
                  </div>
                </div>
                {/* Email selector — shown when customer has emails[] */}
                {(() => {
                  const selectedCustomer =
                    (customers || []).find((c) => c.id === form.customerId) ??
                    null;
                  if (
                    !selectedCustomer ||
                    !selectedCustomer.emails ||
                    selectedCustomer.emails.length === 0
                  )
                    return null;
                  return (
                    <div className="col-span-3">
                      <Label className="text-xs">Send Invoice To (Email)</Label>
                      <select
                        className="mt-1 flex h-8 w-full rounded-md border border-input bg-background px-2 py-1 text-xs ring-offset-background focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                        value={
                          (form as any).selectedEmail ||
                          selectedCustomer.primaryEmail ||
                          ""
                        }
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            selectedEmail: e.target.value,
                          }))
                        }
                        data-ocid="invoices.form.email.select"
                      >
                        {(selectedCustomer.emails || []).map((e) => (
                          <option key={e.email} value={e.email}>
                            {e.email} ({e.type})
                            {e.email === selectedCustomer.primaryEmail
                              ? " — Primary"
                              : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })()}
                <div>
                  <Label className="text-xs">Delivery Challan</Label>
                  <Select
                    value={form.dcId}
                    onValueChange={(v) => setForm((p) => ({ ...p, dcId: v }))}
                  >
                    <SelectTrigger
                      data-ocid="invoices.form.dc.select"
                      className="mt-1 h-8 text-sm"
                    >
                      <SelectValue placeholder="Select DC" />
                    </SelectTrigger>
                    <SelectContent>
                      {(deliveryChallans || []).map((d) => (
                        <SelectItem key={d.id} value={d.id} className="text-sm">
                          {d.dcNo}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label className="text-xs">Invoice Date</Label>
                  <Input
                    data-ocid="invoices.form.invoiceDate.input"
                    type="date"
                    className="mt-1 h-8 text-sm"
                    value={form.invoiceDate}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, invoiceDate: e.target.value }))
                    }
                  />
                </div>
                <div>
                  <Label className="text-xs">Due Date (internal)</Label>
                  <Input
                    data-ocid="invoices.form.dueDate.input"
                    type="date"
                    className="mt-1 h-8 text-sm"
                    value={form.dueDate}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, dueDate: e.target.value }))
                    }
                  />
                </div>
                <div>
                  <Label className="text-xs">Delivery Vehicle No.</Label>
                  <Input
                    data-ocid="invoices.form.deliveryVehicleNo.input"
                    className="mt-1 h-8 text-sm"
                    placeholder="e.g. MH12AB1234"
                    value={form.deliveryVehicleNo}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        deliveryVehicleNo: e.target.value,
                      }))
                    }
                  />
                </div>
                <InvoiceReferences
                  references={form.purchaseOrders}
                  lineItems={form.lineItems}
                  customerId={form.customerId}
                  masterPOs={masterPOs || []}
                  ownSaved={ownPoSaved}
                  balances={poBalances}
                  onChange={(patch) =>
                    setForm((p) => ({
                      ...p,
                      ...(patch.purchaseOrders
                        ? { purchaseOrders: patch.purchaseOrders }
                        : {}),
                      ...(patch.lineItems
                        ? { lineItems: patch.lineItems }
                        : {}),
                      ...(patch.projectId && !p.projectId
                        ? { projectId: patch.projectId }
                        : {}),
                    }))
                  }
                />
                <div>
                  <Label className="text-xs">Reminder Frequency</Label>
                  <Select
                    value={String((form as any).reminderFrequencyDays || 5)}
                    onValueChange={(v) =>
                      setForm((f: any) => ({
                        ...f,
                        reminderFrequencyDays: Number(v),
                      }))
                    }
                  >
                    <SelectTrigger
                      className="mt-1 h-8 text-xs"
                      data-ocid="invoices.form.reminderFrequency.select"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="5">Every 5 days</SelectItem>
                      <SelectItem value="10">Every 10 days</SelectItem>
                      <SelectItem value="15">Every 15 days</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Customer Additional Details — read-only display */}
              {form.customerId &&
                (() => {
                  const selectedCust = (customers || []).find(
                    (c) => c.id === form.customerId,
                  );
                  const details = selectedCust?.additionalDetails || [];
                  if (details.length === 0) return null;
                  return (
                    <div className="mt-2 rounded-md border px-3 py-2 bg-muted/30">
                      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1.5">
                        Additional Details
                      </p>
                      <div className="flex gap-4 flex-wrap">
                        {details.map((entry, i) => (
                          <div
                            // biome-ignore lint/suspicious/noArrayIndexKey: stable list
                            key={i}
                            className="flex gap-1 text-xs"
                          >
                            <span className="text-muted-foreground">
                              {entry.key}:
                            </span>
                            <span>{entry.value}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}

              <div className="mt-3">
                <div className="flex items-center justify-between mb-2">
                  <Label className="text-xs font-semibold">Line Items</Label>
                  <div className="flex items-center gap-2">
                    <ProjectMultiSelect
                      customerId={form.customerId}
                      className="h-6"
                      data-ocid="invoices.form.add_projects.button"
                      onAdd={(selected) => {
                        const toAdd = projectsNeedingNewLineItems(
                          selected,
                          form.lineItems,
                        );
                        if (toAdd.length === 0) return;
                        const newLines: InvLineItem[] = toAdd.map((proj) => ({
                          ...newItem(resolveHsn(proj, settings)),
                          desc: getCustomerVisibleName(proj),
                          secondaryDesc: categoryLabel(proj) || undefined,
                          projectId: proj.id,
                        }));
                        setForm((p) => ({
                          ...p,
                          lineItems: [...p.lineItems, ...newLines],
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
                            ...p.lineItems,
                            newItem(resolveHsn(null, settings)),
                          ],
                        }))
                      }
                      data-ocid="invoices.form.add_item.button"
                    >
                      <Plus className="w-3 h-3 mr-1" />
                      Add
                    </Button>
                  </div>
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
                    <span>Rate</span>
                    <span>Amount</span>
                  </div>

                  {form.lineItems.map((li, idx) => (
                    <div
                      // biome-ignore lint/suspicious/noArrayIndexKey: form items use index
                      key={`row-form-${idx}`}
                      className="line-item"
                      data-ocid={`invoices.form.item.${idx + 1}`}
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
                                data-ocid={`invoices.form.item.${idx + 1}.project_chip`}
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
                          names={projectNames}
                          onDesc={(v) => updateItem(idx, "desc", v)}
                          onSecondary={(v) =>
                            updateItem(idx, "secondaryDesc", v)
                          }
                          idPrefix={`invoices.form.item.${idx + 1}`}
                        />
                      </div>
                      {/* HSN */}
                      <div>
                        <span className="line-item-label">HSN</span>
                        <Input
                          className="h-7 text-xs"
                          value={li.hsn}
                          onChange={(e) =>
                            updateItem(idx, "hsn", e.target.value)
                          }
                          placeholder="HSN"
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
                            updateItem(idx, "qty", +e.target.value)
                          }
                        />
                      </div>
                      {/* Rate */}
                      <div>
                        <span className="line-item-label">Rate</span>
                        <Input
                          className="h-7 text-xs"
                          type="number"
                          value={li.rate ?? ""}
                          onChange={(e) =>
                            updateItem(idx, "rate", +e.target.value)
                          }
                        />
                      </div>
                      {/* Amount + Delete */}
                      <div className="flex items-end gap-1 justify-between sm:flex-col sm:items-end">
                        <span className="text-xs font-semibold">
                          {fmt(li.amount)}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-1"
                          onClick={() =>
                            setForm((p) => ({
                              ...p,
                              lineItems: p.lineItems.filter(
                                (_, j) => j !== idx,
                              ),
                            }))
                          }
                          data-ocid={`invoices.form.delete_item.${idx + 1}`}
                        >
                          <Trash2 className="w-3 h-3 text-destructive" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap gap-4 items-end mt-2">
                <div className="flex gap-2">
                  <div>
                    <Label className="text-[10px]">CGST%</Label>
                    <Input
                      data-ocid="invoices.form.cgst.input"
                      className="h-7 w-14 text-xs mt-0.5"
                      type="number"
                      value={form.cgstRate}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          cgstRate: +e.target.value,
                          taxAuto: false,
                          taxSource: "",
                          zeroTaxConfirmed: false,
                        }))
                      }
                    />
                  </div>
                  <div>
                    <Label className="text-[10px]">SGST%</Label>
                    <Input
                      data-ocid="invoices.form.sgst.input"
                      className="h-7 w-14 text-xs mt-0.5"
                      type="number"
                      value={form.sgstRate}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          sgstRate: +e.target.value,
                          taxAuto: false,
                          taxSource: "",
                          zeroTaxConfirmed: false,
                        }))
                      }
                    />
                  </div>
                  <div>
                    <Label className="text-[10px]">IGST%</Label>
                    <Input
                      data-ocid="invoices.form.igst.input"
                      className="h-7 w-14 text-xs mt-0.5"
                      type="number"
                      value={form.igstRate}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          igstRate: +e.target.value,
                          taxAuto: false,
                          taxSource: "",
                          zeroTaxConfirmed: false,
                        }))
                      }
                    />
                  </div>
                </div>
                <div>
                  <Label
                    className="text-[10px]"
                    htmlFor="invoice-place-of-supply"
                  >
                    Place of supply (state code)
                  </Label>
                  <Input
                    id="invoice-place-of-supply"
                    data-ocid="invoices.form.placeOfSupply.input"
                    className="h-7 w-28 text-xs mt-0.5"
                    inputMode="numeric"
                    maxLength={2}
                    placeholder={form.buyerStateCode || "customer's state"}
                    value={form.placeOfSupplyStateCode}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        placeOfSupplyStateCode: e.target.value.replace(
                          /\D/g,
                          "",
                        ),
                      }))
                    }
                  />
                </div>
                {!editingInvoice && (
                  <p
                    className="basis-full text-xs text-muted-foreground"
                    data-ocid="invoices.form.tax_basis"
                  >
                    {basis.text}
                  </p>
                )}
                {taxNotes.length > 0 && (
                  <ul
                    className="basis-full text-xs text-amber-700 dark:text-amber-400 list-disc pl-4 space-y-0.5"
                    data-ocid="invoices.form.tax_warnings"
                  >
                    {taxNotes.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                )}
                <div className="ml-auto text-right text-sm space-y-0.5">
                  <div className="text-muted-foreground">
                    Subtotal: {fmt(subtotal)}
                  </div>
                  {cgstAmt > 0 && (
                    <div className="text-muted-foreground">
                      CGST: {fmt(cgstAmt)}
                    </div>
                  )}
                  {sgstAmt > 0 && (
                    <div className="text-muted-foreground">
                      SGST: {fmt(sgstAmt)}
                    </div>
                  )}
                  {igstAmt > 0 && (
                    <div className="text-muted-foreground">
                      IGST: {fmt(igstAmt)}
                    </div>
                  )}
                  <div className="font-bold text-base">Total: {fmt(total)}</div>
                  <div className="flex justify-end mt-2">
                    <EwayBillIndicator
                      invoiceId={editingInvoice?.id}
                      totalAmount={total}
                      ewayBillDocument={editingInvoice?.ewayBillDocument}
                      onAttached={(updated) =>
                        dispatchDialog({ type: "refresh", invoice: updated })
                      }
                    />
                  </div>
                </div>
              </div>
              {/* Highlighted NOTE:- — separate from T&C,
                  printed in a highlighted box on the invoice. */}
              <div className="mt-3">
                <Label>Note</Label>
                <Textarea
                  data-ocid="invoices.form.notes.textarea"
                  rows={3}
                  value={form.notes}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, notes: e.target.value }))
                  }
                  placeholder="Printed prominently on the invoice, separate from Terms & Conditions"
                />
              </div>
              {/* Per-invoice T&C snapshot: pick from the company library;
                  editing the library never rewrites an issued invoice. */}
              <div className="mt-3">
                <TermsPicker
                  ocid="invoices.form.terms"
                  value={form.termsAndConditions}
                  onChange={(v) =>
                    setForm((p) => ({ ...p, termsAndConditions: v }))
                  }
                  library={termsLibrary.library}
                  canEditLibrary={termsLibrary.canEditLibrary}
                  onAddToLibrary={termsLibrary.addToLibrary}
                />
              </div>
            </div>
            {/* end modal-body */}
            <div className="modal-footer">
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={closeDialog}
                data-ocid="invoices.form.cancel_button"
              >
                Cancel
              </Button>
              <Button
                size="sm"
                type="submit"
                disabled={isSaving}
                data-ocid="invoices.form.submit_button"
              >
                {isSaving
                  ? "Saving..."
                  : editingInvoice
                    ? "Save Changes"
                    : "Create Invoice"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDeleteDialog
        open={zeroTaxPrompt !== null}
        onOpenChange={(o) => !o && setZeroTaxPrompt(null)}
        title="Save this invoice without GST?"
        description={`${zeroTaxPrompt ?? ""} Confirm only if this supply is zero-rated or exempt; otherwise go back and enter the rates.`}
        undoable
        confirmLabel="Save without GST"
        onConfirm={() => {
          setZeroTaxPrompt(null);
          setForm((f) => ({ ...f, zeroTaxConfirmed: true }));
          handleSave(true);
        }}
      />

      <ConfirmDeleteDialog
        open={!!deleteInvoiceId}
        onOpenChange={(o) => !o && setDeleteInvoiceId(null)}
        title="Delete invoice?"
        description={`Invoice "${deleteInvoiceTarget?.invNo ?? ""}" will be permanently deleted.`}
        onConfirm={async () => {
          if (deleteInvoiceId) await handleDeleteInvoice(deleteInvoiceId);
          setDeleteInvoiceId(null);
        }}
      />
    </div>
  );
}
