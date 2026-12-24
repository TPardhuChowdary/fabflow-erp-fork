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
import { listPoProjectIdsRemote } from "@/lib/companyPoProjectsApi";
import {
  allocateDocumentNumber,
  renameDocumentNumber,
  validateManualNumberEdit,
} from "@/lib/documentNumbering";
import { companyPOShareDoc } from "@/lib/share/builders";
import { openShare } from "@/lib/share/shareStore";
import { GST_HALF_RATE, IGST_RATE, computeGstIgstTax } from "@/lib/taxCalc";
import {
  downloadAttachment,
  generateDocumentFilename,
  openAttachmentPreview,
} from "@/lib/utils";
import {
  Download,
  Eye,
  FileText,
  Package,
  Paperclip,
  Pencil,
  Plus,
  Printer,
  Share2,
  ShieldOff,
  Trash2,
  X,
} from "lucide-react";
import React, { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";
import { useAuth } from "../AuthContext";
import { CompanyPOPrintView } from "../components/CompanyPOPrintView";
import { ConfirmDeleteDialog } from "../components/ConfirmDeleteDialog";
import { LineDescription } from "../components/LineDescription";
import { ReceiveCompanyPoItemDialog } from "../components/ReceiveCompanyPoItemDialog";
import { VendorSelect } from "../components/VendorSelect";
import { RowActions } from "../components/ui/row-actions";
import {
  createCompanyPORemote,
  deleteCompanyPORemote,
  updateCompanyPORemote,
} from "../lib/companyPosApi";
import { CompanyPODocContent } from "../lib/documentRenderers";
import {
  printDocument,
  handleDownload as triggerDownload,
} from "../lib/documentUtils";
import { autoGrow } from "../lib/utils";
import { sharedLabel } from "../lib/workSpecs";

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
  CompanyPO,
  CompanyPOItem,
  CompanyPOStatus,
  PurchaseAttachment,
} from "../types";

const STATUS_COLORS: Record<CompanyPOStatus, string> = {
  Draft: "bg-muted text-muted-foreground",
  Sent: "bg-info/10 text-info",
  Received: "bg-success/10 text-success",
};

type FormState = {
  vendorId: string;
  vendorName: string;
  vendorAddress: string;
  vendorGst: string;
  vendorContact: string;
  deliveryAddress: string;
  expectedDeliveryDate: string;
  status: CompanyPOStatus;
  applyGST: boolean;
  applyIGST: boolean;
  termsAndConditions: string;
  notes: string;
};

const emptyForm = (): FormState => ({
  vendorId: "",
  vendorName: "",
  vendorAddress: "",
  vendorGst: "",
  vendorContact: "",
  deliveryAddress: "",
  expectedDeliveryDate: "",
  status: "Draft",
  applyGST: false,
  applyIGST: false,
  termsAndConditions: "",
  notes: "",
});

const emptyItem = (): CompanyPOItem => ({
  id: `item-${Date.now()}-${Math.random()}`,
  description: "",
  quantity: 1,
  unit: "nos",
  rate: 0,
  amount: 0,
});

class CompanyPOErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="p-8 text-center">
          <h2 className="text-lg font-semibold mb-2">
            Company PO failed to load
          </h2>
          <p className="text-muted-foreground mb-4">
            There was a rendering error. Please refresh.
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false })}
            className="px-4 py-2 bg-primary text-primary-foreground rounded"
          >
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function CompanyPOsInner() {
  const { currentUser } = useAuth();
  const pCreate = canCreate(currentUser, "company_po");
  const pEdit = canEdit(currentUser, "company_po");
  const pDelete = canDelete(currentUser, "company_po");
  const pPrint = canPrint(currentUser, "company_po");
  const pDownload = canDownload(currentUser, "company_po");
  const pShare = canShare(currentUser, "company_po");

  const {
    companyPOs,
    addCompanyPO,
    updateCompanyPO,
    deleteCompanyPO,
    vendors,
    projects,
    settings,
  } = useStore();
  // text of the projects this PO is linked to, offered by "Restore from project"
  const [linkedText, setLinkedText] = useState("");

  const safePos = companyPOs || [];
  const safeVendors = vendors || [];

  // "Our Company" delivery address option (see chat) — built from the
  // organization's own Company Profile settings (companySettingsApi.ts,
  // hydrated into settings via hydration.ts's getCompanySettingsRemote
  // call), the same single source of truth CompanyPOPrintView.tsx
  // already reads for the printed PO header. Not a second address
  // source — just formatted for the delivery-address textarea.
  const ourCompanyAddress = [
    settings.companyName,
    settings.companyAddress,
    [settings.companyStateName, settings.companyStateCode]
      .filter(Boolean)
      .join(" - "),
    settings.companyGstin ? `GSTIN: ${settings.companyGstin}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const [dialogOpen, setDialogOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [viewPO, setViewPO] = useState<CompanyPO | null>(null);
  const [receivingPO, setReceivingPO] = useState<CompanyPO | null>(null);
  async function handleDownload(po: CompanyPO) {
    const container = document.createElement("div");
    container.style.cssText =
      "position:fixed;top:0;left:-9999px;width:800px;background:#fff;z-index:9999";
    document.body.appendChild(container);
    const root = createRoot(container);
    const docId = `pdf-content-${po.id}`;
    flushSync(() => {
      root.render(
        <CompanyPODocContent
          id={docId}
          po={po}
          settings={settings as unknown as Record<string, string>}
        />,
      );
    });
    try {
      triggerDownload(
        docId,
        generateDocumentFilename(po.cpoNumber, po.id, {
          label: "Purchase-Order",
        }),
      );
    } catch (e) {
      console.error("DOWNLOAD FAILED", e);
    } finally {
      root.unmount();
      container.remove();
    }
  }

  function handleShare(po: CompanyPO) {
    openShare(
      companyPOShareDoc(po, settings as unknown as Record<string, string>),
    );
  }

  async function handlePrint(po: CompanyPO) {
    const container = document.createElement("div");
    container.style.cssText =
      "position:fixed;top:0;left:-9999px;width:800px;background:#fff;z-index:9999";
    document.body.appendChild(container);
    const root = createRoot(container);
    const docId = `pdf-content-${po.id}`;
    flushSync(() => {
      root.render(
        <CompanyPODocContent
          id={docId}
          po={po}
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
      `<html><head><title>Purchase Order</title><style>body{font-family:Arial,sans-serif;padding:20px;color:#000;background:#fff;}table{border-collapse:collapse;width:100%;}@page{size:A4;margin:15mm;}@media print{body{padding:0;}}</style></head><body>${content}</body></html>`,
    );
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 300);
  }
  const [editing, setEditing] = useState<CompanyPO | null>(null);
  // Task 6 - manual document-number editing.
  const [editCpoNumber, setEditCpoNumber] = useState("");
  const [form, setForm] = useState<FormState>(emptyForm());
  const [formItems, setFormItems] = useState<CompanyPOItem[]>([emptyItem()]);
  const [formFile, setFormFile] = useState<PurchaseAttachment | undefined>(
    undefined,
  );
  const fileInputRef = useRef<HTMLInputElement>(null);

  const genCpoNumber = () => {
    const nums = safePos.map((p) => {
      const m = (p.cpoNumber || "").match(/CPO-(\d+)/);
      return m ? Number.parseInt(m[1]) : 0;
    });
    const next = nums.length > 0 ? Math.max(...nums) + 1 : 1;
    return `CPO-${String(next).padStart(3, "0")}`;
  };

  const subtotal = formItems.reduce(
    (s, i) => s + i.quantity * (Number(i.rate) || 0),
    0,
  );
  const {
    cgstRate,
    sgstRate,
    igstRate,
    cgstAmt,
    sgstAmt,
    igstAmt,
    total: grandTotal,
  } = computeGstIgstTax(form.applyGST, form.applyIGST, subtotal);

  const openNew = () => {
    setEditing(null);
    const defaultForm = emptyForm();
    defaultForm.termsAndConditions = settings.companyPOTerms || "";
    setForm(defaultForm);
    setFormItems([emptyItem()]);
    setFormFile(undefined);
    setLinkedText("");
    setDialogOpen(true);
  };

  const openEdit = (po: CompanyPO) => {
    setEditing(po);
    setForm({
      vendorId: po.vendorId || "",
      vendorName: po.vendorName,
      vendorAddress: po.vendorAddress || "",
      vendorGst: po.vendorGst || "",
      vendorContact: po.vendorContact || "",
      deliveryAddress: po.deliveryAddress || "",
      expectedDeliveryDate: po.expectedDeliveryDate || "",
      status: po.status,
      applyGST: po.applyGST ?? false,
      applyIGST: po.applyIGST ?? false,
      termsAndConditions: po.termsAndConditions || "",
      notes: po.notes || "",
    });
    setFormItems((po.items || []).map((i) => ({ ...i })));
    setFormFile(po.file);
    setLinkedText("");
    void listPoProjectIdsRemote(po.id).then((ids) =>
      setLinkedText(sharedLabel(projects.filter((p) => ids.includes(p.id)))),
    );
    // Task 6 - manual document-number editing.
    setEditCpoNumber(po.cpoNumber);
    setDialogOpen(true);
  };

  const addItem = () => setFormItems((prev) => [...prev, emptyItem()]);

  const updateItem = (
    id: string,
    field: keyof CompanyPOItem,
    value: string | number,
  ) => {
    setFormItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const updated = { ...item, [field]: value };
        if (field === "quantity" || field === "rate") {
          // rate is briefly a string mid-typing (see the rate <Input>'s
          // onChange below, which no longer coerces every keystroke so a
          // decimal point survives) - coerce defensively here so amount
          // is never NaN off a partial value like "0.".
          updated.amount = updated.quantity * (Number(updated.rate) || 0);
        }
        return updated;
      }),
    );
  };

  const removeItem = (id: string) =>
    setFormItems((prev) => prev.filter((i) => i.id !== id));

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const ref = reader.result as string;
      const type: "image" | "pdf" =
        file.type === "application/pdf" ? "pdf" : "image";
      setFormFile({ ref, type, name: file.name });
    };
    reader.readAsDataURL(file);
  };

  // Phase 1 attachment-bug fix: this blob-conversion logic now lives once,
  // in lib/utils.ts (openAttachmentPreview/downloadAttachment) — reused
  // here instead of duplicated, and reused by Inventory.tsx/
  // MaterialDetailDrawer.tsx too, which previously navigated straight to
  // the raw data: URI and silently failed on larger files.
  const openFile = (file: PurchaseAttachment) => {
    if (!openAttachmentPreview(file.ref)) toast.error("File not available");
  };

  const downloadFile = (file: PurchaseAttachment) => {
    try {
      downloadAttachment(file.ref, file.name);
    } catch {
      toast.error("File not available");
    }
  };

  const handleSave = async () => {
    if (isSaving) return;
    setIsSaving(true);
    try {
      if (editing && !pEdit) {
        alert("Access restricted");
        return;
      }
      if (!editing && !pCreate) {
        alert("Access restricted");
        return;
      }
      if (!form.vendorName.trim()) {
        toast.error("Vendor name is required.");
        return;
      }
      if (
        formItems.length === 0 ||
        !formItems.some((i) => i.description.trim())
      ) {
        toast.error("At least one item with a description is required.");
        return;
      }

      // Normalize rate to a real number before persisting - it can be a
      // string mid-edit (see the rate <Input>'s onChange), and the
      // saved jsonb item must always store a genuine numeric rate, not
      // a leftover string, so a reload/print always reads a number.
      const itemsWithAmounts = formItems.map((i) => {
        const rate = Number(i.rate) || 0;
        return { ...i, rate, amount: i.quantity * rate };
      });
      const computedSubtotal = itemsWithAmounts.reduce(
        (s, i) => s + i.amount,
        0,
      );
      const computedTax = computeGstIgstTax(
        form.applyGST,
        form.applyIGST,
        computedSubtotal,
      );

      if (editing) {
        // Task 6 - validate the manually-edited number BEFORE any write,
        // so an invalid/malformed number never partially saves anything.
        const cpoNumberChanged = editCpoNumber.trim() !== editing.cpoNumber;
        if (cpoNumberChanged) {
          const validation = validateManualNumberEdit(
            editCpoNumber,
            editing.cpoNumber,
          );
          if (!validation.ok) {
            toast.error(validation.error);
            return;
          }
        }

        // Phase 21B — remote-first. cpoNumber is intentionally not part
        // of `form` and stays as editing.cpoNumber for the main update -
        // the number itself is now a separate atomic write below
        // (hardening pass, via renameDocumentNumber), since it's
        // structurally excluded from toCompanyPOUpdateFields.
        const result = await updateCompanyPORemote({
          ...editing,
          ...form,
          items: itemsWithAmounts,
          subtotal: computedSubtotal,
          cgstRate: computedTax.cgstRate,
          sgstRate: computedTax.sgstRate,
          igstRate: computedTax.igstRate,
          cgstAmt: computedTax.cgstAmt,
          sgstAmt: computedTax.sgstAmt,
          igstAmt: computedTax.igstAmt,
          gstAmount:
            computedTax.cgstAmt + computedTax.sgstAmt + computedTax.igstAmt,
          grandTotal: computedTax.total,
          file: formFile,
        });
        if (result.status === "unauthenticated") {
          toast.error("Not signed in to the server - PO was not updated");
          return;
        }
        if (result.status === "denied" || result.status === "error") {
          toast.error(result.error ?? "Could not update PO");
          return;
        }
        if (!result.data) {
          toast.error("Could not update PO");
          return;
        }
        updateCompanyPO(result.data);
        toast.success("PO updated.");

        // Hardening pass - number+counter are now one atomic RPC call
        // (rename_document_number): cpo_number is still a separate write
        // from the main fields update above (structurally excluded from
        // updateCompanyPORemote), so that boundary is unchanged and
        // still honestly not atomic with the main save - but the rename
        // itself and the counter advance are now guaranteed atomic with
        // each other (single DB transaction): if the rename fails (e.g.
        // duplicate), the counter is never touched.
        if (cpoNumberChanged) {
          const renameResult = await renameDocumentNumber(
            "CPO",
            editing.id,
            editCpoNumber.trim(),
          );
          if (renameResult.status !== "success") {
            toast.error(
              renameResult.error ??
                "PO saved, but the number could not be changed.",
            );
          } else {
            updateCompanyPO({
              ...result.data,
              cpoNumber: editCpoNumber.trim(),
            });
          }
        }
      } else {
        // Phase 21B — remote-first, with bounded retry-on-conflict for
        // the CPO number handled inside createCompanyPORemote(). The
        // number generated here from local state is only the *initial*
        // attempt - on a collision the API module re-derives it from
        // actual server state, never from this stale guess.
        // Task 5 - centralized, DB-atomic numbering (allocate_document_
        // number) is now the primary source; genCpoNumber()'s in-memory
        // MAX+1 is only a fallback if the RPC call fails.
        const cpoNumberResult = await allocateDocumentNumber("CPO");
        const cpoNumber =
          cpoNumberResult.status === "success" && cpoNumberResult.data
            ? cpoNumberResult.data.formattedNumber
            : genCpoNumber();
        const result = await createCompanyPORemote({
          cpoNumber,
          ...form,
          items: itemsWithAmounts,
          subtotal: computedSubtotal,
          cgstRate: computedTax.cgstRate,
          sgstRate: computedTax.sgstRate,
          igstRate: computedTax.igstRate,
          cgstAmt: computedTax.cgstAmt,
          sgstAmt: computedTax.sgstAmt,
          igstAmt: computedTax.igstAmt,
          gstAmount:
            computedTax.cgstAmt + computedTax.sgstAmt + computedTax.igstAmt,
          grandTotal: computedTax.total,
          file: formFile,
        });
        if (result.status === "unauthenticated") {
          toast.error("Not signed in to the server - PO was not saved");
          return;
        }
        if (result.status === "denied" || result.status === "error") {
          toast.error(result.error ?? "Could not save PO");
          return;
        }
        if (!result.data) {
          toast.error("Could not save PO");
          return;
        }
        addCompanyPO(result.data);
        toast.success("PO created.");
      }
      setDialogOpen(false);
    } finally {
      setIsSaving(false);
    }
  };

  const [deletePOTarget, setDeletePOTarget] = useState<string | null>(null);

  const handleDelete = (id: string) => {
    if (!pDelete) {
      alert("Access restricted");
      return;
    }
    setDeletePOTarget(id);
  };

  const handleConfirmDelete = async () => {
    const id = deletePOTarget;
    if (!id) return;
    const result = await deleteCompanyPORemote(id);
    if (result.status === "unauthenticated") {
      toast.error("Not signed in to the server - PO was not deleted");
      setDeletePOTarget(null);
      return;
    }
    if (result.status === "denied" || result.status === "error") {
      toast.error(result.error ?? "Could not delete PO");
      setDeletePOTarget(null);
      return;
    }
    deleteCompanyPO(id);
    toast.success("PO deleted.");
    setDeletePOTarget(null);
  };

  const fmt = (n: number) =>
    (Number(n) || 0).toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

  const CompanyPoRowActions = ({
    po,
    idx,
  }: {
    po: CompanyPO;
    idx: number;
  }) => (
    <RowActions
      primary={[
        // Global record-navigation rule (§1/§4) — "View" removed: the row
        // itself (desktop) and the PO Number button (both layouts) already
        // open this exact same preview via setViewPO, so a duplicate
        // explicit button here would be redundant.
        ...(pEdit
          ? [
              {
                label: "Edit",
                icon: Pencil,
                onClick: () => openEdit(po),
                "data-ocid": `company-po.edit_button.${idx + 1}`,
              },
            ]
          : []),
      ]}
      overflow={[
        ...(pEdit && po.status === "Received"
          ? [
              {
                label: "Receive Items",
                icon: Package,
                onClick: () => setReceivingPO(po),
                "data-ocid": `company-po.receive_button.${idx + 1}`,
              },
            ]
          : []),
        ...(pPrint
          ? [
              {
                label: "Print",
                icon: Printer,
                onClick: () => handlePrint(po),
                "data-ocid": `company-po.print_button.${idx + 1}`,
              },
            ]
          : []),
        ...(pDownload
          ? [
              {
                label: "Download PDF",
                icon: Download,
                onClick: () => handleDownload(po),
                "data-ocid": `company-po.download_button.${idx + 1}`,
              },
            ]
          : []),
        ...(pShare
          ? [
              {
                label: "Share",
                icon: Share2,
                onClick: () => handleShare(po),
                "data-ocid": `company-po.share_button.${idx + 1}`,
              },
            ]
          : []),
        ...(pDelete
          ? [
              {
                label: "Delete",
                icon: Trash2,
                destructive: true,
                onClick: () => handleDelete(po.id),
                "data-ocid": `company-po.delete_button.${idx + 1}`,
              },
            ]
          : []),
      ]}
    />
  );

  if (!canView(currentUser, "company_po")) {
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
    <div className="p-6 space-y-6">
      {/* Page Header */}
      <div
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        data-ocid="company-po.section"
      >
        <div>
          <h1 className="text-2xl font-bold">Company Purchase Orders</h1>
          <p className="text-muted-foreground text-sm">
            Manage outgoing POs issued to vendors
          </p>
        </div>
        {pCreate && (
          <Button onClick={openNew} data-ocid="company-po.primary_button">
            <Plus className="w-4 h-4 mr-2" />
            New PO
          </Button>
        )}
      </div>

      {/* List */}
      {safePos.length === 0 ? (
        <div
          className="flex flex-col items-center justify-center py-20 text-muted-foreground"
          data-ocid="company-po.empty_state"
        >
          <FileText className="w-12 h-12 mb-3 opacity-30" />
          <p className="font-medium">No purchase orders yet</p>
          <p className="text-sm">
            Create your first Company PO to get started.
          </p>
        </div>
      ) : (
        <>
          {/* Mobile card layout */}
          <div
            className="md:hidden space-y-3"
            data-ocid="company-po.list.cards"
          >
            {safePos.map((po, idx) => (
              // Card onClick is a mouse/touch convenience only — the real
              // keyboard-accessible control is the PO Number <button>
              // nested below, which calls the same handler.
              // biome-ignore lint/a11y/useKeyWithClickEvents: see comment above
              <div
                key={po.id}
                className="rounded-lg border bg-card p-4 shadow-sm cursor-pointer active:bg-muted/40"
                onClick={() => setViewPO(po)}
                data-ocid={`company-po.item.${idx + 1}`}
              >
                <div className="flex items-start justify-between mb-3">
                  <div>
                    <button
                      type="button"
                      className="font-mono font-bold text-sm hover:underline focus-visible:underline"
                      onClick={(e) => {
                        e.stopPropagation();
                        setViewPO(po);
                      }}
                      data-ocid={`company-po.card_open_button.${idx + 1}`}
                    >
                      {po.cpoNumber}
                    </button>
                    <div className="text-base font-semibold mt-0.5">
                      {po.vendorName}
                    </div>
                  </div>
                  <Badge
                    className={
                      STATUS_COLORS[po.status] ||
                      "bg-muted text-muted-foreground"
                    }
                  >
                    {po.status}
                  </Badge>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
                  <div>
                    <div className="text-xs text-muted-foreground">Total</div>
                    <div className="text-sm font-semibold">
                      ₹{fmt(po.grandTotal)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground">Items</div>
                    <div className="text-sm">
                      {(po.items || []).length} item(s)
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground">
                      Delivery
                    </div>
                    <div className="text-sm">
                      {po.expectedDeliveryDate || "—"}
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-end gap-1 border-t pt-3">
                  <CompanyPoRowActions po={po} idx={idx} />
                </div>
              </div>
            ))}
          </div>
          <div className="table-wrapper">
            <div
              className="hidden md:block border rounded-lg overflow-hidden"
              data-ocid="company-po.table"
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>PO Number</TableHead>
                    <TableHead>Vendor</TableHead>
                    <TableHead>Items</TableHead>
                    <TableHead>Grand Total</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Delivery Date</TableHead>
                    <TableHead>File</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {safePos.map((po, idx) => (
                    <TableRow
                      key={po.id}
                      data-ocid={`company-po.item.${idx + 1}`}
                      onClick={() => setViewPO(po)}
                      className="cursor-pointer hover:bg-muted/50"
                    >
                      <TableCell className="font-mono font-semibold">
                        <button
                          type="button"
                          className="hover:underline focus-visible:underline"
                          onClick={(e) => {
                            e.stopPropagation();
                            setViewPO(po);
                          }}
                          data-ocid={`company-po.open_button.${idx + 1}`}
                        >
                          {po.cpoNumber}
                        </button>
                      </TableCell>
                      <TableCell>{po.vendorName}</TableCell>
                      <TableCell>{(po.items || []).length} item(s)</TableCell>
                      <TableCell>₹{fmt(po.grandTotal)}</TableCell>
                      <TableCell>
                        <Badge
                          className={
                            STATUS_COLORS[po.status] ||
                            "bg-muted text-muted-foreground"
                          }
                        >
                          {po.status}
                        </Badge>
                      </TableCell>
                      <TableCell>{po.expectedDeliveryDate || "—"}</TableCell>
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        {po.file ? (
                          <div className="flex gap-1">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              onClick={() => openFile(po.file!)}
                              title="View file"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7"
                              onClick={() => downloadFile(po.file!)}
                              title="Download"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        ) : (
                          <span className="text-muted-foreground text-xs">
                            —
                          </span>
                        )}
                      </TableCell>
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <CompanyPoRowActions po={po} idx={idx} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        </>
      )}

      <CompanyPOPrintView
        po={viewPO}
        open={!!viewPO}
        onClose={() => {
          setViewPO(null);
        }}
      />

      <ReceiveCompanyPoItemDialog
        po={
          receivingPO
            ? (safePos.find((p) => p.id === receivingPO.id) ?? null)
            : null
        }
        open={!!receivingPO}
        onClose={() => setReceivingPO(null)}
      />

      {/* Create/Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent
          size="xl"
          className="grid-cols-1"
          data-ocid="company-po.dialog"
        >
          <DialogHeader>
            <DialogTitle>
              {editing ? "Edit Purchase Order" : "New Company Purchase Order"}
            </DialogTitle>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSave();
            }}
          >
            <div className="space-y-5">
              {/* Task 6 - manual document-number edit. Preserves the
                  existing prefix/format; uniqueness is enforced by the
                  DB's uq_company_pos_org_cpono constraint. */}
              {editing && (
                <div className="space-y-1">
                  <Label htmlFor="cpo-edit-number" className="text-xs">
                    PO Number
                  </Label>
                  <Input
                    id="cpo-edit-number"
                    className="h-8 text-sm max-w-xs"
                    value={editCpoNumber}
                    onChange={(e) => setEditCpoNumber(e.target.value)}
                    data-ocid="company-po.form.cpo_number_input"
                  />
                </div>
              )}
              {/* Vendor Selection */}
              <div className="space-y-3">
                <h3 className="font-semibold text-sm">Vendor</h3>
                {safeVendors.length > 0 && (
                  <div>
                    <Label>Select Vendor</Label>
                    <VendorSelect
                      value={form.vendorId}
                      onChange={(val) => {
                        const v = safeVendors.find((x) => x.id === val);
                        if (v) {
                          setForm((f) => ({
                            ...f,
                            vendorId: v.id,
                            vendorName: v.name,
                            vendorAddress: v.address || "",
                            vendorGst: v.gstNumber || "",
                            vendorContact: v.phone || "",
                          }));
                        }
                      }}
                      placeholder="Choose vendor..."
                      className="w-full"
                      data-ocid="company-po.select"
                    />
                  </div>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <Label>Vendor Name *</Label>
                    <Input
                      value={form.vendorName}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, vendorName: e.target.value }))
                      }
                      placeholder="Vendor name"
                      data-ocid="company-po.input"
                    />
                  </div>
                  <div>
                    <Label>Vendor GST</Label>
                    <Input
                      value={form.vendorGst}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, vendorGst: e.target.value }))
                      }
                      placeholder="GST number"
                    />
                  </div>
                </div>
                <div>
                  <Label>Vendor Address</Label>
                  <Textarea
                    rows={2}
                    value={form.vendorAddress}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, vendorAddress: e.target.value }))
                    }
                    placeholder="Vendor address"
                    data-ocid="company-po.textarea"
                  />
                </div>
                <div>
                  <Label>Vendor Contact</Label>
                  <Input
                    value={form.vendorContact}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, vendorContact: e.target.value }))
                    }
                    placeholder="Phone / email"
                  />
                </div>
              </div>

              {/* Delivery */}
              <div className="space-y-3">
                <h3 className="font-semibold text-sm">Delivery Details</h3>
                <div className="space-y-1.5">
                  <Label>Delivery Address</Label>
                  <Select
                    value=""
                    onValueChange={(v) => {
                      if (v === "our_company") {
                        setForm((f) => ({
                          ...f,
                          deliveryAddress: ourCompanyAddress,
                        }));
                      }
                    }}
                  >
                    <SelectTrigger data-ocid="company-po.delivery_address.select">
                      <SelectValue placeholder="Select address..." />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="our_company">
                        Our Company
                        {settings.companyName
                          ? ` — ${settings.companyName}`
                          : ""}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <Textarea
                    rows={3}
                    value={form.deliveryAddress}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        deliveryAddress: e.target.value,
                      }))
                    }
                    placeholder="Delivery address"
                    data-ocid="company-po.delivery_address.textarea"
                  />
                </div>
                <div>
                  <Label>Expected Delivery Date</Label>
                  <Input
                    type="date"
                    value={form.expectedDeliveryDate}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        expectedDeliveryDate: e.target.value,
                      }))
                    }
                  />
                </div>
              </div>

              {/* Items */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold text-sm">Items</h3>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={addItem}
                  >
                    <Plus className="w-3.5 h-3.5 mr-1" /> Add Item
                  </Button>
                </div>
                <div className="table-wrapper">
                  <div className="border rounded overflow-hidden">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="min-w-56">
                            Description
                          </TableHead>
                          <TableHead className="w-24">HSN/SAC</TableHead>
                          <TableHead className="w-20">Qty</TableHead>
                          <TableHead className="w-20">Unit</TableHead>
                          <TableHead className="w-24">Rate</TableHead>
                          <TableHead className="w-24">Amount</TableHead>
                          <TableHead className="w-8" />
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {formItems.map((item) => (
                          <TableRow key={item.id}>
                            <TableCell className="p-1 align-top">
                              <LineDescription
                                desc={item.description}
                                secondary={item.secondaryDesc}
                                projectText={linkedText}
                                projects={projects}
                                onDesc={(v) =>
                                  updateItem(item.id, "description", v)
                                }
                                onSecondary={(v) =>
                                  updateItem(item.id, "secondaryDesc", v)
                                }
                                idPrefix="company_pos.item"
                              />
                            </TableCell>
                            <TableCell className="p-1">
                              <Input
                                aria-label="HSN/SAC"
                                value={item.hsn ?? ""}
                                onChange={(e) =>
                                  updateItem(item.id, "hsn", e.target.value)
                                }
                                className="h-8"
                              />
                            </TableCell>
                            <TableCell className="p-1">
                              <Input
                                type="number"
                                min={0}
                                value={item.quantity}
                                onChange={(e) =>
                                  updateItem(
                                    item.id,
                                    "quantity",
                                    Number(e.target.value),
                                  )
                                }
                                className="h-8"
                              />
                            </TableCell>
                            <TableCell className="p-1">
                              <Input
                                value={item.unit}
                                onChange={(e) =>
                                  updateItem(item.id, "unit", e.target.value)
                                }
                                className="h-8"
                              />
                            </TableCell>
                            <TableCell className="p-1">
                              <Input
                                type="number"
                                min={0}
                                step="0.01"
                                value={item.rate}
                                onChange={(e) =>
                                  // Pass the raw string through - coercing
                                  // to Number() on every keystroke drops
                                  // a trailing "." (Number("0.") === 0),
                                  // making a decimal like 0.45
                                  // untypeable. updateItem/amount/
                                  // subtotal all coerce defensively, and
                                  // the save path normalizes rate back to
                                  // a real number before persisting.
                                  updateItem(item.id, "rate", e.target.value)
                                }
                                className="h-8"
                              />
                            </TableCell>
                            <TableCell className="p-1 text-right text-sm">
                              ₹{fmt(item.quantity * item.rate)}
                            </TableCell>
                            <TableCell className="p-1">
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 text-destructive hover:text-destructive"
                                onClick={() => removeItem(item.id)}
                                title="Remove item"
                                aria-label="Remove item"
                              >
                                <X className="w-3.5 h-3.5" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              </div>

              {/* Totals */}
              <div className="flex justify-between items-end gap-4">
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="cpo-apply-gst"
                      data-ocid="company_pos.form.gst.checkbox"
                      checked={form.applyGST}
                      onCheckedChange={(v) =>
                        setForm((f) => ({
                          ...f,
                          applyGST: !!v,
                          applyIGST: v ? false : f.applyIGST,
                        }))
                      }
                    />
                    <Label htmlFor="cpo-apply-gst" className="text-xs">
                      Apply GST (CGST {GST_HALF_RATE}% + SGST {GST_HALF_RATE}
                      %)
                    </Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="cpo-apply-igst"
                      data-ocid="company_pos.form.igst.checkbox"
                      checked={form.applyIGST}
                      onCheckedChange={(v) =>
                        setForm((f) => ({
                          ...f,
                          applyIGST: !!v,
                          applyGST: v ? false : f.applyGST,
                        }))
                      }
                    />
                    <Label htmlFor="cpo-apply-igst" className="text-xs">
                      Apply IGST ({IGST_RATE}%)
                    </Label>
                  </div>
                </div>
                <div className="w-72 space-y-2">
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Subtotal</span>
                    <span>₹{fmt(subtotal)}</span>
                  </div>
                  {form.applyGST && (
                    <>
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">
                          CGST ({cgstRate}%)
                        </span>
                        <span>₹{fmt(cgstAmt)}</span>
                      </div>
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">
                          SGST ({sgstRate}%)
                        </span>
                        <span>₹{fmt(sgstAmt)}</span>
                      </div>
                    </>
                  )}
                  {form.applyIGST && (
                    <div className="flex justify-between text-sm">
                      <span className="text-muted-foreground">
                        IGST ({igstRate}%)
                      </span>
                      <span>₹{fmt(igstAmt)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-bold text-sm border-t pt-1">
                    <span>Grand Total</span>
                    <span>₹{fmt(grandTotal)}</span>
                  </div>
                </div>
              </div>

              {/* Terms */}
              <div>
                <Label>Terms & Conditions</Label>
                <Textarea
                  rows={3}
                  value={form.termsAndConditions}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      termsAndConditions: e.target.value,
                    }))
                  }
                  placeholder="Payment terms, delivery conditions, etc."
                />
              </div>

              {/* Status */}
              <div>
                <Label>Status</Label>
                <Select
                  value={form.status}
                  onValueChange={(val) =>
                    setForm((f) => ({ ...f, status: val as CompanyPOStatus }))
                  }
                >
                  <SelectTrigger data-ocid="company-po.select">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Draft">Draft</SelectItem>
                    <SelectItem value="Sent">Sent</SelectItem>
                    <SelectItem value="Received">Received</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* File Attachment */}
              <div>
                <Label>File Attachment (optional)</Label>
                <div className="flex items-center gap-3 mt-1">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                    data-ocid="company-po.upload_button"
                  >
                    <Paperclip className="w-3.5 h-3.5 mr-1" /> Attach File
                  </Button>
                  {formFile && (
                    <span className="text-sm text-muted-foreground flex items-center gap-1">
                      <FileText className="w-3.5 h-3.5" />
                      {formFile.name}
                      <button
                        type="button"
                        onClick={() => setFormFile(undefined)}
                        className="ml-1 text-destructive hover:text-destructive"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  )}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png"
                    className="hidden"
                    onChange={handleFileChange}
                  />
                </div>
              </div>

              {/* Notes */}
              <div>
                <Label>Notes (optional, printed on the PO)</Label>
                <Textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, notes: e.target.value }))
                  }
                  placeholder="Printed on the purchase order as NOTE:-"
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
                data-ocid="company-po.cancel_button"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isSaving}
                data-ocid="company-po.submit_button"
              >
                {editing ? "Update PO" : "Create PO"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDeleteDialog
        open={!!deletePOTarget}
        onOpenChange={(o) => !o && setDeletePOTarget(null)}
        title="Delete Purchase Order?"
        description="This Purchase Order will be permanently deleted."
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}

export default function CompanyPOs() {
  return (
    <CompanyPOErrorBoundary>
      <CompanyPOsInner />
    </CompanyPOErrorBoundary>
  );
}
