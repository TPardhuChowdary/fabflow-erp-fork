import { AssetPhotoGallery } from "@/components/AssetPhotoGallery";
import {
  CostingLineItemsTable,
  createBlankLineItemRow,
  isLineItemRowMeaningful,
} from "@/components/CostingLineItemsTable";
import type {
  CostingLineItemField,
  CostingLineItemRow,
} from "@/components/CostingLineItemsTable";
import { EmployeeSelect } from "@/components/EmployeeSelect";
import { MachineSelect } from "@/components/MachineSelect";
import { ProjectDrawingFiles } from "@/components/ProjectDrawingFiles";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { Textarea } from "@/components/ui/textarea";
import { todayIST } from "@/lib/businessDate";
import { isCustomerProfileComplete } from "@/lib/customersApi";
import { printDocument } from "@/lib/documentUtils";
import { cn } from "@/lib/utils";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  FileText,
  FolderKanban,
  ImageIcon,
  Paperclip,
  Pencil,
  Plus,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "../AuthContext";
import { ConfirmDeleteDialog } from "../components/ConfirmDeleteDialog";
import { DesignFilePreviewDialog } from "../components/DesignFilePreviewDialog";
import { PoTrackingCard } from "../components/PoTrackingCard";
import { ProductionStageInspectionControl } from "../components/ProductionStageInspectionControl";
import { ProjectDocumentsTab } from "../components/ProjectDocumentsTab";
import { ProjectItemsTab } from "../components/ProjectItemsTab";
import {
  SubprojectsCard,
  WorkSpecsCard,
} from "../components/ProjectStructureCards";
import { ProjectTimelineCard } from "../components/ProjectTimelineCard";
import { RecordNotesButton, RecordNotesPanel } from "../components/RecordNotes";
import { StatusBadge } from "../components/StatusBadge";
import { VendorSelect } from "../components/VendorSelect";
import { WorkDrawingPreviewDialog } from "../components/WorkDrawingPreviewDialog";
import { getChildDrawings } from "../drawingEditor/api/drawings";
import { DrawingTreeRow } from "../drawingEditor/components/DrawingTreeNode";
import { buildDrawingSubtree } from "../drawingEditor/lib/drawingTree";
import { loadPdf } from "../drawingEditor/lib/pdfRenderer";
import { composeLatestView } from "../drawingEditor/lib/workOrderPreview";
import { useDrawingEditorStore } from "../drawingEditor/store/useDrawingEditorStore";
import type { DrawingDocument } from "../drawingEditor/types";
import {
  getAssetPhotoSignedUrl,
  resolveCoverStoragePath,
} from "../lib/assetPhotosApi";
import {
  createBomItemRemote,
  deleteBomItemRemote,
  recordMaterialPurchaseRemote,
  updateBomItemRemote,
} from "../lib/bomItemsApi";
import {
  hydrateBomRequisitions,
  hydrateMaterialPurchases,
} from "../lib/hydration";
import { createInventoryItemRemote } from "../lib/inventoryApi";
import {
  deleteInventoryPurchaseRemote,
  updateInventoryPurchaseRemote,
} from "../lib/inventoryPurchasesApi";
import {
  createInventoryUsageRemote,
  deleteInventoryUsageRemote,
  restoreInventoryStockRemote,
  updateInventoryUsageRemote,
} from "../lib/inventoryUsagesApi";
import {
  isTaxInvoice,
  projectFinancials,
  projectShare,
} from "../lib/invoiceFinancials";
import {
  createOutsourcedWorkRemote,
  deleteOutsourcedWorkRemote,
  updateOutsourcedWorkRemote,
} from "../lib/outsourcedWorksApi";
import { createPaymentRemote } from "../lib/paymentsApi";
import {
  invoiceReferenceSummary,
  projectCommercial,
} from "../lib/projectCommercial";
import {
  addProjectDieRemote,
  removeProjectDieRemote,
} from "../lib/projectDiesApi";
import {
  addProjectEmployeeRemote,
  removeProjectEmployeeRemote,
} from "../lib/projectEmployeesApi";
import {
  addProjectMachineRemote,
  removeProjectMachineRemote,
} from "../lib/projectMachineryApi";
import { updateProjectRemote } from "../lib/projectsApi";
import { updateProjectPurchaseOrderStatusRemote } from "../lib/purchaseOrdersApi";
import { getCustomerVisibleName } from "../lib/utils";
import { createVendorRemote } from "../lib/vendorsApi";
import {
  canCreate,
  canDelete,
  canEdit,
  canView,
  hasPermission,
} from "../permissions";
import { QmsGateOverrideDialog } from "../qms/components/QmsGateOverrideDialog";
import { getStageInspectionGate } from "../qms/lib/productionGate";
import { ProjectInspectionTab } from "../qms/pages/ProjectInspectionTab";
import { ProjectQmsInspectionsTab } from "../qms/pages/ProjectQmsInspectionsTab";
import { useQmsStore } from "../qms/store/useQmsStore";
import { useStore } from "../store";
import type {
  BomItem,
  CostBasis,
  CustomCostEntry,
  DesignFile,
  FinishingItem,
  HardwareItem,
  InternalCosting,
  InventoryItem,
  Invoice,
  ManualAdjustment,
  ManufacturingItem,
  MaterialPurchase,
  MaterialUsage,
  Project,
  ProjectDelivery,
  ProjectItem,
  ProjectItemStatus,
  ProjectPO,
  ProjectPOStatus,
  ProjectProduction,
  ProjectProductionStage,
  ProjectStageStatus,
  PurchaseAttachment,
  RawMaterialItem,
  StageTransaction,
} from "../types";

interface Props {
  projectId: string;
  onBack: () => void;
  onGenerateReport?: (projectId: string, projectName: string) => void;
  onOpenDrawingEditor?: (context: {
    projectId: string;
    drawingId?: string;
  }) => void;
  onViewInvoices?: () => void;
  onViewProject?: (projectId: string) => void;
  /** Universal cross-module linking (Master ERP Architecture, Phase 2)
   * — opens one exact invoice (App.tsx's navigateToRecord("invoice",
   * id)), distinct from onViewInvoices above which just lands on the
   * unfiltered Invoices list. */
  onViewInvoice?: (invoiceId: string) => void;
  /** Master ERP Architecture, remaining Phase 2 links — opens one exact
   * job card / quotation / material usage row via App.tsx's
   * navigateToRecord, same pattern as onViewInvoice above. */
  onViewJobCard?: (jobCardId: string) => void;
  onViewQuotation?: (quotationId: string) => void;
  onViewInventoryUsage?: (usageId: string) => void;
  onViewPurchaseOrder?: (purchaseOrderId: string) => void;
  onViewDeliveryChallan?: (deliveryChallanId: string) => void;
}

const fmt = (n: number) => `₹${n.toLocaleString("en-IN")}`;

// Internal Costing — field configs for the 4 legacy cost fields that have
// a real repeatable line-item array behind them. Same field lists used in
// three places: the small "+" beside each field's label (creates a blank
// row via createBlankLineItemRow), the CostingLineItemsTable that renders
// the rows, and handleSaveCosting's isLineItemRowMeaningful filter — one
// constant per category keeps all three in sync.
const RAW_MATERIAL_FIELDS: CostingLineItemField[] = [
  { key: "material", label: "Material" },
  { key: "size", label: "Size", placeholder: "1000×2000×2mm" },
];
const HARDWARE_FIELDS: CostingLineItemField[] = [
  { key: "item", label: "Item" },
  { key: "specification", label: "Specification" },
];
// Shared by all 10 categories that itemize into the one generic
// manufacturingItems array (see ManufacturingCostCategory in types.ts) —
// "process" is the storage key (unchanged, for backward compat with rows
// saved before this generic model existed); "Description" is just its
// display label here, matching the Description/Specification shape the
// audit's own mockup used for every non-Raw-Material/Hardware category.
const MANUFACTURING_FIELDS: CostingLineItemField[] = [
  { key: "process", label: "Description" },
  { key: "specification", label: "Specification" },
];
// Every legacy cost field whose line items live in manufacturingItems,
// distinguished from each other only by the `category` tag on each row —
// one generic jsonb array standing in for what would otherwise be 10
// separate ones. "machineCost" is also the default a row with no
// `category` (saved before this field existed) is treated as.
const MANUFACTURING_CATEGORIES = new Set<keyof InternalCosting>([
  "cncCost",
  "assemblyCost",
  "packingCost",
  "labourCost",
  "machineCost",
  "outsourceCost",
  "consumablesCost",
  "electricityCost",
  "scrapLossCost",
  "transportCost",
]);
const manufacturingCategoryOf = (item: ManufacturingItem) =>
  item.category ?? "machineCost";
const FINISHING_FIELDS: CostingLineItemField[] = [
  {
    key: "process",
    label: "Process",
    placeholder: "Powder Coating, Galvanizing, Painting, …",
  },
];

// Phase 57 (Group 2, Master Monster Prompt) — same labels as
// Projects.tsx's WORK_TYPES, defined locally here too rather than
// shared, matching this codebase's existing convention of small
// per-file constant arrays (e.g. DieStatus's DIE_STATUSES).
const WORK_TYPE_OPTIONS: {
  value: NonNullable<Project["workType"]>;
  label: string;
}[] = [
  { value: "full_manufacturing", label: "Full Manufacturing" },
  { value: "sample", label: "Sample" },
  { value: "prototype", label: "Prototype" },
  { value: "trial", label: "Trial / Development" },
  { value: "production", label: "Production" },
  { value: "service", label: "Service / Processing" },
  { value: "partial_manufacturing", label: "Partial Manufacturing" },
  { value: "subcontract", label: "Subcontract / External Work" },
  { value: "other", label: "Other" },
];

// Project Timeline — "Add Timeline Event" event type suggestions (see
// audit: add_project_activity()'s p_type is plain text, no DB enum, so
// this is a curated suggestion list for the picker, not an exhaustive
// or enforced set — the picker itself stays creatable so a genuinely
// custom type is just whatever free text the user types. "note" is the
// pre-existing type the old "+ Add Note" button already used (kept so
// old-style entries and new "General Note" entries share one icon/
// label); "production_started" is likewise already written by other,
// unmodified parts of the app — picking it here just adds another entry
// of that same existing type, it does not touch those other writers.
const TIMELINE_EVENT_TYPE_OPTIONS: { value: string; label: string }[] = [
  { value: "note", label: "General Note" },
  { value: "sample_requested", label: "Sample Requested" },
  { value: "sample_submitted", label: "Sample Submitted" },
  { value: "customer_feedback", label: "Customer Feedback" },
  { value: "sample_revised", label: "Sample Revised" },
  { value: "sample_approved", label: "Sample Approved" },
  { value: "production_started", label: "Production Started" },
  { value: "production_milestone", label: "Production Milestone" },
  { value: "production_completed", label: "Production Completed" },
];
const TIMELINE_EVENT_TYPE_LABELS: Record<string, string> = Object.fromEntries(
  TIMELINE_EVENT_TYPE_OPTIONS.map((o) => [o.value, o.label]),
);

// Backward compatibility (see audit §8) — every existing system-written
// activity type (quotation_created, po_received, etc., see
// ProjectActivityType in types.ts) also needs a readable label, since
// the timeline now shows an explicit type badge on every entry, not
// just an icon. A type not listed here (an older type this map hasn't
// caught, or genuinely custom free text from "Other") falls back to
// prettifying the raw string instead of guessing further.
const SYSTEM_ACTIVITY_TYPE_LABELS: Record<string, string> = {
  project_created: "Project Created",
  quotation_created: "Quotation Created",
  quotation_approved: "Quotation Approved",
  po_received: "PO Received",
  production_stage_update: "Production Stage Update",
  material_purchased: "Material Purchased",
  material_requisition: "Material Requisition",
  qc_passed: "QC Passed",
  qc_failed: "QC Failed",
  dispatch: "Dispatch",
  invoice_generated: "Invoice Generated",
  payment_received: "Payment Received",
  machine_breakdown: "Machine Breakdown",
  report_exported: "Report Exported",
  deadline_updated: "Deadline Updated",
};

/** Human label for any activity `type` string, known or not — never
 * throws, never returns blank. Known types (new Timeline types + the
 * pre-existing system types) get their curated label; anything else
 * (an old type this map doesn't list, or free-text "Other" custom
 * input) is prettified from snake_case, or shown verbatim if it isn't
 * snake_case to begin with. */
function activityTypeLabel(type: string): string {
  if (TIMELINE_EVENT_TYPE_LABELS[type]) return TIMELINE_EVENT_TYPE_LABELS[type];
  if (SYSTEM_ACTIVITY_TYPE_LABELS[type])
    return SYSTEM_ACTIVITY_TYPE_LABELS[type];
  if (!type) return "Activity";
  if (!type.includes("_")) return type;
  return type
    .split("_")
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

/** Parses a plain "YYYY-MM-DD" string (this codebase's universal date-
 * string convention, see lib/deadlinePriority.ts's own parseDeadlineDate)
 * as a LOCAL calendar day via the 3-arg Date constructor — never
 * `new Date(ymd)`, which parses as UTC midnight and can display as the
 * previous day for any timezone ahead of UTC's own date-change moment.
 * Returns null for missing/malformed input; never fabricates a date. */
function formatEventDate(ymd: string | undefined): string | null {
  if (!ymd) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  if (!match) return null;
  const [, y, m, d] = match;
  const date = new Date(Number(y), Number(m) - 1, Number(d));
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

const STAGE_STATUS_COLORS: Record<ProjectStageStatus, string> = {
  NotStarted: "bg-muted text-muted-foreground",
  Sent: "bg-info/10 text-info",
  InProgress: "bg-warning/15 text-warning",
  Completed: "bg-success/10 text-success",
  Received: "bg-success/10 text-success",
};

const STAGE_STATUS_LABELS: Record<ProjectStageStatus, string> = {
  NotStarted: "Not Started",
  Sent: "Sent",
  InProgress: "In Progress",
  Completed: "Completed",
  Received: "Received",
};

const makeStage = (stageName: string): ProjectProductionStage => ({
  stageName,
  status: "NotStarted",
  notes: "",
  quantitySent: 0,
  sentDateTime: "",
  sentToVendorId: "",
  sentToVendorName: "",
  receivedQuantity: 0,
  receivedDateTime: "",
  startTime: "",
  endTime: "",
});

// Phase 11 (Group 2) — display unit per costing basis, used both in the
// Add Custom Cost form and the extra-costs table's "Qty × Rate" column.
const BASIS_UNIT: Record<CostBasis, string> = {
  fixed: "",
  per_piece: "pcs",
  per_kg: "kg",
  per_hour: "hr",
  per_meter: "m",
  per_unit: "unit",
};

const DEFAULT_STAGES: ProjectProductionStage[] = [
  makeStage("Cutting (CNC / Laser)"),
  makeStage("Bending"),
  makeStage("Welding"),
  makeStage("Finishing"),
  makeStage("Powder Coating"),
  makeStage("Assembly"),
];

function SentToSelect({
  vendorId,
  onChange,
  stageIdx,
}: {
  vendorId: string;
  onChange: (id: string, name: string) => void;
  stageIdx: number;
}) {
  const { vendors, addVendor } = useStore();
  const { currentUser } = useAuth();
  // Phase 21A — this component has no prior useAuth() call; the "sent to"
  // vendor picker's quick-add gets its own vendors.create check here.
  const pCreateVendor = canCreate(currentUser, "vendors");
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newVendorName, setNewVendorName] = useState("");
  const [isSavingVendor, setIsSavingVendor] = useState(false);

  const handleSelect = (val: string) => {
    if (val === "__add_new__") {
      if (!pCreateVendor) return;
      setAddModalOpen(true);
      return;
    }
    if (val === "inhouse") {
      onChange("inhouse", "In-house");
      return;
    }
    const v = vendors.find((x) => x.id === val);
    if (v) onChange(v.id, v.name);
  };

  const handleAddVendor = async () => {
    // Phase 21A — defensive re-check, mirrors the trigger-hiding gate
    // below.
    if (!pCreateVendor) {
      toast.error("You do not have permission to add vendors");
      return;
    }
    if (!newVendorName.trim()) return;
    const exists = vendors.find(
      (v) => v.name.trim().toLowerCase() === newVendorName.trim().toLowerCase(),
    );
    if (exists) {
      onChange(exists.id, exists.name);
      setAddModalOpen(false);
      setNewVendorName("");
      return;
    }
    if (isSavingVendor) return;
    setIsSavingVendor(true);
    try {
      // Phase 21A — remote-first, same contract as Vendors.tsx.
      const result = await createVendorRemote({
        name: newVendorName.trim(),
        phone: "",
        address: "",
      });
      if (result.status === "unauthenticated") {
        toast.error("Not signed in to the server - vendor was not saved");
        return;
      }
      if (result.status === "denied" || result.status === "error") {
        toast.error(result.error ?? "Could not save vendor");
        return;
      }
      if (!result.data) {
        toast.error("Could not save vendor");
        return;
      }
      addVendor(result.data);
      onChange(result.data.id, result.data.name);
      setAddModalOpen(false);
      setNewVendorName("");
    } finally {
      setIsSavingVendor(false);
    }
  };

  const displayValue = vendorId === "inhouse" ? "inhouse" : vendorId || "";

  return (
    <>
      <SearchableSelect
        value={displayValue}
        onChange={handleSelect}
        options={[
          { value: "inhouse", label: "🏭 In-house" },
          ...vendors.map((v) => ({
            value: v.id,
            label: v.name,
            searchText: `${v.phone ?? ""} ${v.gstNumber ?? ""}`,
          })),
          ...(pCreateVendor
            ? [{ value: "__add_new__", label: "+ Add New Vendor" }]
            : []),
        ]}
        placeholder="Select..."
        searchPlaceholder="Search vendors…"
        emptyText="No vendors found."
        className="h-8 text-xs"
        data-ocid={`project-detail.production.sent_to.${stageIdx + 1}`}
        renderOption={(o) =>
          o.value === "__add_new__" ? (
            <span className="text-primary font-medium">{o.label}</span>
          ) : (
            <span className="flex-1 truncate">{o.label}</span>
          )
        }
      />

      <Dialog open={addModalOpen} onOpenChange={setAddModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add New Vendor</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label className="text-xs">Vendor Name *</Label>
            <Input
              value={newVendorName}
              onChange={(e) => setNewVendorName(e.target.value)}
              placeholder="Vendor name"
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setAddModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleAddVendor}
              disabled={isSavingVendor}
            >
              Add
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// Phase 8 — Project Workspace hub anchor-chip primitives (blueprint §10.2,
// §12's "section anchors as a horizontal chip row"). Plain scroll-to
// navigation, not Radix Tabs — every section below is always mounted and
// visible, these just jump the viewport to one.
function SectionChipGroup({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground px-1 mr-1 select-none shrink-0">
        {label}
      </span>
      {children}
    </div>
  );
}

function SectionChip({
  id,
  label,
  active,
  onClick,
}: {
  id: string;
  label: string;
  active: string;
  onClick: (id: string) => void;
}) {
  return (
    <button
      type="button"
      data-ocid={`project-detail.${id}.tab`}
      aria-current={active === id ? "true" : undefined}
      onClick={() => onClick(id)}
      className={cn(
        "inline-flex items-center rounded-md px-2.5 py-1 text-xs font-medium border transition-colors whitespace-nowrap",
        active === id
          ? "bg-primary text-primary-foreground border-primary"
          : "bg-transparent text-muted-foreground border-transparent hover:bg-muted hover:text-foreground",
      )}
    >
      {label}
    </button>
  );
}

export function ProjectDetail({
  projectId,
  onBack,
  onGenerateReport,
  onOpenDrawingEditor,
  onViewInvoices,
  onViewProject,
  onViewInvoice,
  onViewJobCard,
  onViewQuotation,
  onViewInventoryUsage,
  onViewPurchaseOrder,
  onViewDeliveryChallan,
}: Props) {
  const {
    projects,
    customers,
    assetPhotos,
    designFiles,
    internalCostings,
    materialPurchases,
    outsourcedWorks,
    projectProductions,
    projectDeliveries,
    deleteDesignFile,
    upsertInternalCosting,
    deleteMaterialPurchase,
    setMaterialPurchasesFromServer,
    addOutsourcedWork,
    updateOutsourcedWork,
    deleteOutsourcedWork,
    upsertProjectProduction,
    addStageTransaction,
    updateProjectStagesV2,
    upsertProjectDelivery,
    updateProject,
    updateProjectPO,
    employees,
    machines,
    dies,
    billableServices,
    machineServiceUsage,
    inventoryItems,
    materialUsages,
    addMaterialUsage,
    deleteMaterialUsage,
    updateMaterialUsage,
    bomItems,
    addBomItem,
    updateBomItem,
    deleteBomItem,
    setBomRequisitionsFromServer,
    setBomRequisitionsHydrationStatus,
    projectItems,
    addProjectItem,
    updateProjectItem,
    deleteProjectItem,
    masterPOs,
    jobCards,
    quotations,
    deliveryChallans,
    addInventoryItem,
    invoices,
    updateInvoice,
    addPayment,
    pettyExpenses,
    vendors,
    addProjectActivity,
    repeatProject,
    addProductionMovement,
    productionMovements,
    addAuditLog,
    settings,
  } = useStore();

  const { currentUser } = useAuth();
  const pView = canView(currentUser, "projects");
  const pEdit = canEdit(currentUser, "projects");
  const pCreate = canCreate(currentUser, "projects");
  const pDelete = canDelete(currentUser, "projects");
  const pAddOutsourced = pCreate;
  // Model 3 Workspace comparison (see chat) — the one adopted gap: the
  // real Payment record system stays in Payments.tsx/pages/Invoices.tsx;
  // this only gates the inline "Record Payment" quick action below,
  // matching the same canCreate("payments") check Payments.tsx uses.
  const pCreatePayment = canCreate(currentUser, "payments");
  // The BOM tab writes to project_bom_items, whose RLS (database/phase-11/
  // phase11_production_persistence_FINAL.sql) is keyed to
  // material_requisitions.*, not projects.* — a different module than
  // most of this page's other tabs (outsourced_works, project_machinery,
  // project_dies, internal_costings all correctly use projects.* since
  // that's what their own RLS actually checks). Using pEdit/pCreate/
  // pDelete here would show BOM controls to any role with projects.edit
  // (e.g. Sales) even without material_requisitions.edit, and hide them
  // from roles that DO hold material_requisitions.edit but not
  // projects.edit — the write would then silently fail RLS either way.
  const bomCreate = canCreate(currentUser, "material_requisitions");
  const bomEdit = canEdit(currentUser, "material_requisitions");
  const bomDelete = canDelete(currentUser, "material_requisitions");
  // Material Usage (inventory_usages) and editing/deleting an existing
  // Material Purchase (inventory_purchases) are both keyed to
  // inventory.*, not projects.* — same mismatch class as BOM above.
  // Recording a NEW purchase is intentionally left on pCreate: that path
  // goes through record_material_purchase(), whose own permission check
  // accepts inventory.create OR production.create OR projects.create.
  // (pCreateInventory below already covers the create case for Material
  // Usage's own "Add Usage" button — same inventory.create permission.)
  const inventoryEdit = canEdit(currentUser, "inventory");
  const inventoryDelete = canDelete(currentUser, "inventory");
  // Production Stage writes (add/reorder/remove/complete/notes/status)
  // all funnel through updateProjectStagesV2 -> upsertProjectionStagesRemote
  // -> the upsert_project_production_stages() RPC (database/phase-45/
  // phase45_production_stages_activate.sql), whose own permission check
  // is has_permission('production','edit') alone, not projects.edit.
  const productionEdit = canEdit(currentUser, "production");
  // Phase 20 — the "Add New Material" quick-add below writes a real
  // inventory_items row via the same RLS as Inventory.tsx, so it needs
  // its own inventory.create check, not the projects-module one above.
  const pCreateInventory = canCreate(currentUser, "inventory");

  const dView = canView(currentUser, "drawing_editor");
  const dEdit = canEdit(currentUser, "drawing_editor");
  const dDelete = canDelete(currentUser, "drawing_editor");
  const dCreate = canCreate(currentUser, "drawing_editor");
  const revView = canView(currentUser, "machine_revenue");
  // Machine/Service Revenue (Phase 40) — readonly, grouped and labeled
  // by billable *service* name only, never by machine asset name (§17,
  // §25). Reads machine_service_usage directly; never derived from or
  // written by Assigned Machinery (§11, §22 — assignment != revenue).
  const projectServiceRevenue = useMemo(() => {
    const rows = (machineServiceUsage || []).filter(
      (u) => u.projectId === projectId,
    );
    const byService = new Map<
      string,
      {
        serviceName: string;
        unit?: string;
        totalQty: number;
        totalRevenue: number;
      }
    >();
    for (const u of rows) {
      const svc = (billableServices || []).find(
        (s) => s.id === u.billableServiceId,
      );
      const key = u.billableServiceId;
      const existing = byService.get(key) ?? {
        serviceName: svc?.name ?? "Unknown Service",
        unit: svc?.unitLabel,
        totalQty: 0,
        totalRevenue: 0,
      };
      existing.totalQty += u.quantity;
      existing.totalRevenue += u.revenueAmount;
      byService.set(key, existing);
    }
    return Array.from(byService.values());
  }, [machineServiceUsage, billableServices, projectId]);
  const projectServiceRevenueTotal = projectServiceRevenue.reduce(
    (sum, r) => sum + r.totalRevenue,
    0,
  );
  const {
    drawings: allDrawings,
    links: drawingLinks,
    loaded: drawingsLoaded,
    linksLoaded,
    loadDrawings,
    loadLinks,
    deleteDrawing: deleteDrawingDoc,
    findOrCreateMasterDrawing,
    uploadDrawing: uploadDrawingDoc,
    addLink: addDrawingLink,
    removeLink: removeDrawingLink,
    updateDrawing: updateDrawingDoc,
  } = useDrawingEditorStore();

  // biome-ignore lint/correctness/useExhaustiveDependencies: load once on mount
  useEffect(() => {
    if (!drawingsLoaded) loadDrawings();
    if (!linksLoaded) loadLinks();
  }, [drawingsLoaded, linksLoaded]);

  // Feeds the dispatch-readiness badge and Production Summary panel below —
  // replaces the legacy standalone Quality Inspection module's per-project
  // Approved/Rejected Qty, now sourced from QMS instead.
  const { inspectionSheets, stageCompletions, loadInspectionSheets } =
    useQmsStore();
  // Phase 32 (Task #174) - the QMS Library (InspectionStageDefinition) and
  // this project's Phase 32 inspection instances, for the Production
  // Stage "Inspection Required" linking control below. inspectionStages
  // is the same Library list StageSelector.tsx already uses;
  // projectQmsInspections is Supabase-hydrated app-wide (Task #172), no
  // manual load needed here.
  const {
    inspectionStages,
    inspectionStagesLoaded,
    loadInspectionStages,
    projectQmsInspections,
    projectQmsInspectionOverrides,
    createProjectQmsInspectionOverride,
  } = useQmsStore();
  // biome-ignore lint/correctness/useExhaustiveDependencies: load once on mount
  useEffect(() => {
    loadInspectionSheets();
    useQmsStore.getState().loadStageCompletions();
    if (!inspectionStagesLoaded) loadInspectionStages();
  }, []);
  const canManageInspectionLink =
    hasPermission(currentUser, "inspection_sheets.generate") ||
    hasPermission(currentUser, "inspection_sheets.complete");
  // Phase 32 (Task #176) - supervisor/admin Production-gate override.
  // Raw hasPermission() call, matching the inspection_sheets module's
  // established non-standard action vocabulary convention (see
  // canManageInspectionLink above) - admin always passes regardless of
  // this key's presence in any per-user permission map.
  const canOverrideGate = hasPermission(
    currentUser,
    "inspection_sheets.override",
  );
  const projectQmsInspectionsForThisProject = projectQmsInspections.filter(
    (i) => i.projectId === projectId,
  );
  const projectQmsInspectionOverridesForThisProject =
    projectQmsInspectionOverrides.filter((o) =>
      projectQmsInspectionsForThisProject.some(
        (i) => i.id === o.projectQmsInspectionId,
      ),
    );

  /** Sums accepted/rejected piece counts across every stage of this
   * project's current inspection sheet (highest revision — same selection
   * rule ProjectInspectionTab uses). Returns zeros if no sheet exists yet. */
  const getQualityQtyTotals = (projId: string) => {
    const projectSheets = inspectionSheets.filter(
      (s) => s.projectId === projId,
    );
    const sheet =
      projectSheets.length > 0
        ? projectSheets.reduce((latest, s) =>
            s.revision > latest.revision ? s : latest,
          )
        : undefined;
    const completions = sheet
      ? stageCompletions.filter((c) => c.sheetId === sheet.id)
      : [];
    return {
      acceptedQtyTotal: completions.reduce(
        (sum, c) => sum + (c.acceptedQty || 0),
        0,
      ),
      rejectedQtyTotal: completions.reduce(
        (sum, c) => sum + (c.rejectedQty || 0),
        0,
      ),
    };
  };

  const userId = currentUser?.id ?? "";
  const userName = currentUser?.username ?? "unknown";

  const [deleteDrawingTarget, setDeleteDrawingTarget] = useState<
    (typeof allDrawings)[number] | null
  >(null);
  const [deleteOutsourcedTarget, setDeleteOutsourcedTarget] = useState<
    string | null
  >(null);
  const [deletePurchaseTarget, setDeletePurchaseTarget] = useState<
    string | null
  >(null);

  // Model 3 Workspace comparison (see chat) — in-context "Record Payment"
  // quick action, same reuse-boundary pattern as Production's "Advance"/
  // QMS's inline actions elsewhere in this file: calls the exact same
  // createPaymentRemote() + addPayment/updateInvoice real store path
  // Payments.tsx uses (including its server-side trg_overpayment guard),
  // never a second implementation of payment recording. The full editor
  // (mode, reference no, notes, proof-of-payment upload) stays in
  // Payments.tsx — this is deliberately just the one-field common case.
  const [payAmountByInvoiceId, setPayAmountByInvoiceId] = useState<
    Record<string, string>
  >({});
  const [payingInvoiceId, setPayingInvoiceId] = useState<string | null>(null);

  const handleRecordPaymentInline = async (inv: Invoice) => {
    if (!pCreatePayment) {
      toast.error("Access restricted: create permission required");
      return;
    }
    const raw = payAmountByInvoiceId[inv.id];
    const amt = Number.parseFloat(raw ?? "");
    const remaining = (inv.totalAmount ?? 0) - (inv.paidAmount ?? 0);
    if (!raw || !amt || amt <= 0) {
      toast.error("Enter a valid payment amount");
      return;
    }
    if (amt > remaining + 0.001) {
      toast.error(
        `Amount exceeds remaining balance of ₹${remaining.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`,
      );
      return;
    }
    setPayingInvoiceId(inv.id);
    try {
      const result = await createPaymentRemote({
        invoiceId: inv.id,
        amount: amt,
        paymentDate: todayIST(),
        mode: "Cash",
        referenceNo: "",
        notes: "Recorded from Project Workspace",
      });
      if (result.status === "unauthenticated") {
        toast.error("You must be signed in to record a payment");
        return;
      }
      if (result.status === "denied") {
        toast.error("You do not have permission to record payments");
        return;
      }
      if (result.status === "error" || !result.data) {
        toast.error(result.error || "Failed to record payment");
        return;
      }
      addPayment(result.data.payment);
      updateInvoice(result.data.invoice);
      toast.success("Payment recorded");
      setPayAmountByInvoiceId((p) => ({ ...p, [inv.id]: "" }));
    } finally {
      setPayingInvoiceId(null);
    }
  };

  const handleDrawingDelete = async (drawing: (typeof allDrawings)[number]) => {
    const children = await getChildDrawings(drawing.id);
    if (children.length > 0) {
      toast.error(
        `Can't delete "${drawing.fileName}" — ${children.length} Production Drawing${children.length === 1 ? "" : "s"} still linked to it. Delete those first.`,
      );
      return;
    }
    setDeleteDrawingTarget(drawing);
  };

  const handleConfirmDrawingDelete = async () => {
    const drawing = deleteDrawingTarget;
    if (!drawing) return;
    await deleteDrawingDoc(drawing.id);
    addAuditLog({
      module: "drawing_editor",
      action: "delete",
      entityId: drawing.id,
      entityLabel: drawing.fileName,
      changedBy: userName,
    });
    toast.success("Drawing deleted");
    setDeleteDrawingTarget(null);
  };

  // Legacy role aliases (kept for backward compat) - now derived from permissions
  const isRestrictedRole = !pEdit;
  const isAdmin = pEdit;
  const project = projects.find((p) => p.id === projectId);
  const customer = customers.find((c) => c.id === project?.customerId);

  // Project Cover (see AssetPhoto in types.ts / assetPhotosApi.ts) — the
  // asset_photos row for this project with is_primary=true, resolved to
  // a fresh signed URL exactly like AssetPhotoGallery's own internal
  // resolution below does for the full gallery. Read directly from the
  // already-hydrated `assetPhotos` store slice (org-wide, one query at
  // app load) rather than a second per-project query.
  const projectCoverPhoto = assetPhotos.find(
    (p) => p.ownerType === "project" && p.ownerId === projectId && p.isPrimary,
  );
  const [projectCoverUrl, setProjectCoverUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (!projectCoverPhoto) {
      setProjectCoverUrl(null);
      return;
    }
    getAssetPhotoSignedUrl(resolveCoverStoragePath(projectCoverPhoto)).then(
      (url) => {
        if (!cancelled) setProjectCoverUrl(url);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [projectCoverPhoto]);

  const projDesignFiles = designFiles.filter((f) => f.projectId === projectId);
  const [previewFile, setPreviewFile] = useState<DesignFile | null>(null);
  const [previewWorkDrawing, setPreviewWorkDrawing] =
    useState<DrawingDocument | null>(null);
  const existingCosting = internalCostings.find(
    (c) => c.projectId === projectId,
  );
  const projMaterials = materialPurchases.filter(
    (m) => m.projectId === projectId,
  );
  const projOutsourced = outsourcedWorks.filter(
    (o) => o.projectId === projectId,
  );
  const projUsages = materialUsages.filter((u) => u.projectId === projectId);
  const projBomItems = bomItems.filter((b) => b.projectId === projectId);
  const existingProduction = projectProductions.find(
    (p) => p.projectId === projectId,
  );
  const existingDelivery = projectDeliveries.find(
    (d) => d.projectId === projectId,
  );

  // Model 3 Workspace comparison (see chat) — every real invoice for this
  // project, hoisted to component scope so both the Overview "At a
  // Glance" strip and the full Profit & Costing list read the exact same
  // single computation (no second source of truth). An invoice's
  // top-level projectId is optional — a real invoice can also reach this
  // project only through one "+ Add Projects" line item
  // (InvLineItem.projectId, a real FK distinct from the invoice's own),
  // for genuinely multi-project invoices. Both are checked so a real
  // invoice never silently fails to show here.
  // Quotations, invoices and customer POs all come from one relationship-only
  // computation (lib/projectCommercial.ts) so no card can disagree with another.
  const commercial = projectCommercial(projectId, project, {
    quotations: quotations || [],
    invoices: invoices || [],
    masterPOs: masterPOs || [],
  });
  const allProjectInvoices = [...commercial.invoices].sort(
    (a, b) => b.createdAt - a.createdAt,
  );
  // What this project still owes on its share of each tax invoice (GST included;
  // payments split pro-rata) — same figures as the Profit & Costing tab.
  const projectInvoiceBalanceDue = projectFinancials(
    allProjectInvoices,
    projectId,
  ).totals.outstanding;

  // Internal costing state
  const [costing, setCosting] = useState<
    Omit<InternalCosting, "id" | "projectId">
  >({
    rawMaterialCost: existingCosting?.rawMaterialCost ?? 0,
    cncCost: existingCosting?.cncCost ?? 0,
    hardwareCost: existingCosting?.hardwareCost ?? 0,
    powderCoatingCost: existingCosting?.powderCoatingCost ?? 0,
    assemblyCost: existingCosting?.assemblyCost ?? 0,
    packingCost: existingCosting?.packingCost ?? 0,
    labourCost: existingCosting?.labourCost ?? 0,
    transportCost: existingCosting?.transportCost ?? 0,
    // These 5 were missing from both this initial state and the
    // useEffect sync below — a pre-existing bug, confirmed live: each
    // field saved correctly to Supabase (handleSaveCosting's `...costing`
    // spread already includes them) but always displayed as 0 after a
    // reload since local state never actually picked the saved value
    // back up.
    machineCost: existingCosting?.machineCost ?? 0,
    outsourceCost: existingCosting?.outsourceCost ?? 0,
    consumablesCost: existingCosting?.consumablesCost ?? 0,
    electricityCost: existingCosting?.electricityCost ?? 0,
    scrapLossCost: existingCosting?.scrapLossCost ?? 0,
    extraCosts: existingCosting?.extraCosts ?? [],
    rawMaterials: existingCosting?.rawMaterials ?? [],
    hardwareItems: existingCosting?.hardwareItems ?? [],
    manufacturingItems: existingCosting?.manufacturingItems ?? [],
    finishingItems: existingCosting?.finishingItems ?? [],
  });

  useEffect(() => {
    if (existingCosting) {
      setCosting({
        rawMaterialCost: existingCosting.rawMaterialCost,
        cncCost: existingCosting.cncCost,
        hardwareCost: existingCosting.hardwareCost,
        powderCoatingCost: existingCosting.powderCoatingCost,
        assemblyCost: existingCosting.assemblyCost,
        packingCost: existingCosting.packingCost,
        labourCost: existingCosting.labourCost ?? 0,
        transportCost: existingCosting.transportCost ?? 0,
        machineCost: existingCosting.machineCost ?? 0,
        outsourceCost: existingCosting.outsourceCost ?? 0,
        consumablesCost: existingCosting.consumablesCost ?? 0,
        electricityCost: existingCosting.electricityCost ?? 0,
        scrapLossCost: existingCosting.scrapLossCost ?? 0,
        extraCosts: existingCosting.extraCosts ?? [],
        rawMaterials: existingCosting.rawMaterials ?? [],
        hardwareItems: existingCosting.hardwareItems ?? [],
        manufacturingItems: existingCosting.manufacturingItems ?? [],
        finishingItems: existingCosting.finishingItems ?? [],
      });
    }
  }, [existingCosting]);

  // Phase 10 (Group 2) — Project Lifecycle Dates state, same
  // useState-seeded-then-resynced-by-useEffect pattern as costing above.
  const [projectDates, setProjectDates] = useState({
    plannedStartDate: project?.plannedStartDate ?? "",
    actualProductionStartDate: project?.actualProductionStartDate ?? "",
    targetCompletionDate: project?.targetCompletionDate ?? "",
    customerCommittedDeliveryDate: project?.customerCommittedDeliveryDate ?? "",
    actualCompletionDate: project?.actualCompletionDate ?? "",
  });
  const [isSavingDates, setIsSavingDates] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: only resync when the project identity changes, not on every field edit
  useEffect(() => {
    if (project) {
      setProjectDates({
        plannedStartDate: project.plannedStartDate ?? "",
        actualProductionStartDate: project.actualProductionStartDate ?? "",
        targetCompletionDate: project.targetCompletionDate ?? "",
        customerCommittedDeliveryDate:
          project.customerCommittedDeliveryDate ?? "",
        actualCompletionDate: project.actualCompletionDate ?? "",
      });
    }
  }, [project?.id]);

  const handleSaveProjectDates = async () => {
    if (!project || isSavingDates) return;
    setIsSavingDates(true);
    try {
      const result = await updateProjectRemote({
        ...project,
        ...projectDates,
      });
      if (result.status === "unauthenticated") {
        toast.error("Not signed in to the server - dates were not saved");
        return;
      }
      if (result.status === "denied" || result.status === "error") {
        toast.error(result.error ?? "Could not save project dates");
        return;
      }
      if (!result.data) {
        toast.error("Could not save project dates");
        return;
      }
      // Same re-attach as Projects.tsx's handleEditSave — the returned row
      // never carries the local-only fields.
      updateProject({
        ...result.data,
        assignedEmployeeIds: project.assignedEmployeeIds,
        pos: project.pos,
        poNumber: project.poNumber,
        poDate: project.poDate,
        poFiles: project.poFiles,
      });
      toast.success("Project dates saved");
    } finally {
      setIsSavingDates(false);
    }
  };

  // Phase 57 (Group 2, Master Monster Prompt) — Classification &
  // Quantities. Same useState-seeded-then-resynced-by-useEffect pattern
  // as Project Dates above. overproductionQuantity is deliberately NOT
  // part of this editable state - it's a Postgres GENERATED column
  // (always max(produced-ordered,0)), read directly from `project` for
  // display only, never sent on save.
  const [classification, setClassification] = useState({
    workType: project?.workType ?? "full_manufacturing",
    lifecycleStage: project?.lifecycleStage ?? "",
    materialOwnership: project?.materialOwnership ?? "company",
    receivedQuantity: project?.receivedQuantity?.toString() ?? "",
    orderedQuantity: project?.orderedQuantity?.toString() ?? "",
    plannedQuantity: project?.plannedQuantity?.toString() ?? "",
    producedQuantity: project?.producedQuantity?.toString() ?? "",
    acceptedQuantity: project?.acceptedQuantity?.toString() ?? "",
    rejectedQuantity: project?.rejectedQuantity?.toString() ?? "",
    reworkQuantity: project?.reworkQuantity?.toString() ?? "",
    returnedQuantity: project?.returnedQuantity?.toString() ?? "",
    remainingQuantity: project?.remainingQuantity?.toString() ?? "",
  });
  const [isSavingClassification, setIsSavingClassification] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: only resync when the project identity changes, not on every field edit
  useEffect(() => {
    if (project) {
      setClassification({
        workType: project.workType ?? "full_manufacturing",
        lifecycleStage: project.lifecycleStage ?? "",
        materialOwnership: project.materialOwnership ?? "company",
        receivedQuantity: project.receivedQuantity?.toString() ?? "",
        orderedQuantity: project.orderedQuantity?.toString() ?? "",
        plannedQuantity: project.plannedQuantity?.toString() ?? "",
        producedQuantity: project.producedQuantity?.toString() ?? "",
        acceptedQuantity: project.acceptedQuantity?.toString() ?? "",
        rejectedQuantity: project.rejectedQuantity?.toString() ?? "",
        reworkQuantity: project.reworkQuantity?.toString() ?? "",
        returnedQuantity: project.returnedQuantity?.toString() ?? "",
        remainingQuantity: project.remainingQuantity?.toString() ?? "",
      });
    }
  }, [project?.id]);

  const handleSaveClassification = async () => {
    if (!project || isSavingClassification) return;
    const num = (v: string) => (v === "" ? undefined : Number(v));
    const parsed = {
      receivedQuantity: num(classification.receivedQuantity),
      orderedQuantity: num(classification.orderedQuantity),
      plannedQuantity: num(classification.plannedQuantity),
      producedQuantity: num(classification.producedQuantity),
      acceptedQuantity: num(classification.acceptedQuantity),
      rejectedQuantity: num(classification.rejectedQuantity),
      reworkQuantity: num(classification.reworkQuantity),
      returnedQuantity: num(classification.returnedQuantity),
      remainingQuantity: num(classification.remainingQuantity),
    };
    for (const [label, v] of Object.entries(parsed)) {
      if (v !== undefined && (Number.isNaN(v) || v < 0)) {
        toast.error(`${label} cannot be negative`);
        return;
      }
    }
    // Logical-sense check (Phase 57 requirement 11): what actually left
    // the process as accepted/rejected/rework cannot exceed what was
    // produced. Only enforced once produced is actually set - never
    // blocks a project that hasn't recorded production yet.
    if (parsed.producedQuantity !== undefined) {
      const disposed =
        (parsed.acceptedQuantity ?? 0) +
        (parsed.rejectedQuantity ?? 0) +
        (parsed.reworkQuantity ?? 0);
      if (disposed > parsed.producedQuantity) {
        toast.error(
          "Accepted + Rejected + Rework cannot exceed Produced Quantity",
        );
        return;
      }
    }
    setIsSavingClassification(true);
    try {
      const result = await updateProjectRemote({
        ...project,
        workType: classification.workType,
        lifecycleStage: (classification.lifecycleStage ||
          undefined) as Project["lifecycleStage"],
        materialOwnership: classification.materialOwnership,
        ...parsed,
      });
      if (result.status === "unauthenticated") {
        toast.error(
          "Not signed in to the server - classification was not saved",
        );
        return;
      }
      if (result.status === "denied" || result.status === "error") {
        toast.error(result.error ?? "Could not save classification");
        return;
      }
      if (!result.data) {
        toast.error("Could not save classification");
        return;
      }
      updateProject({
        ...result.data,
        assignedEmployeeIds: project.assignedEmployeeIds,
        pos: project.pos,
        poNumber: project.poNumber,
        poDate: project.poDate,
        poFiles: project.poFiles,
      });
      toast.success("Project classification saved");
    } finally {
      setIsSavingClassification(false);
    }
  };

  // Production state
  const [newCustomCost, setNewCustomCost] = useState<{
    name: string;
    amount: string;
    category: CustomCostEntry["category"];
    basis: CostBasis;
    quantity: string;
    rate: string;
    machineId: string;
    employeeId: string;
  }>({
    name: "",
    amount: "",
    category: "Misc",
    basis: "fixed",
    quantity: "",
    rate: "",
    machineId: "",
    employeeId: "",
  });
  const [showAddCustomCost, setShowAddCustomCost] = useState(false);

  const [stages, setStages] = useState<ProjectProductionStage[]>(
    existingProduction?.stages ?? DEFAULT_STAGES,
  );

  useEffect(() => {
    setStages(existingProduction?.stages ?? DEFAULT_STAGES);
  }, [existingProduction]);

  const [expandedStage, setExpandedStage] = useState<number | null>(0);

  // Real section/view switch (not scroll-to-anchor): exactly one of the 15
  // <section id="section-{activeTab}"> blocks below is ever mounted at a
  // time, each wrapped in `{activeTab === "<id>" && (...)}` — clicking a
  // different nav chip un-mounts the old section's JSX entirely and mounts
  // the new one, so scrolling the now-short page can never reach another
  // module's content. All per-section form state (costing, bomForm,
  // matForm, usageForm, outForm, etc.) is declared here at the top level
  // of this same component, not inside any section's own subtree, so
  // switching which section is mounted never resets it — unsaved input
  // (e.g. a half-filled Internal Costing row) survives a round trip to
  // another tab and back, same as it always has.
  const [activeTab, setActiveTab] = useState("overview");
  const scrollToSection = (id: string) => {
    setActiveTab(id);
    // The newly-mounted section starts at the top of #main-content's
    // document flow (right after the sticky nav); previous scroll depth
    // has no meaningful relationship to the new section's content, so
    // reset to the top rather than leaving an arbitrary mid-scroll
    // position pointing at whatever now happens to be there.
    document
      .getElementById("main-content")
      ?.scrollTo({ top: 0, behavior: "instant" });
  };

  // Phase 32 (Task #176) - supervisor/admin override dialog for a blocked
  // Production Stage gate. Set only when a gate-blocked "Mark Complete"
  // attempt is made by a user holding inspection_sheets.override.
  const [gateOverrideDialog, setGateOverrideDialog] = useState<{
    idx: number;
    stageName: string;
    stageId: string;
    gate: Extract<ReturnType<typeof getStageInspectionGate>, { linked: true }>;
  } | null>(null);

  // V2 production state
  const isV2 = project?.productionVersion === "v2";
  const v2Stages = existingProduction?.stages ?? [];
  const [sendMaterialDialog, setSendMaterialDialog] = useState<{
    stageIdx: number;
  } | null>(null);
  const [receiveMaterialDialog, setReceiveMaterialDialog] = useState<{
    stageIdx: number;
  } | null>(null);
  const [addStageDialog, setAddStageDialog] = useState(false);
  const [newStageName, setNewStageName] = useState("");
  const [newStageRequiresMaterial, setNewStageRequiresMaterial] =
    useState(false);
  // Production <-> Job Card <-> Quantity integration (database/
  // 20260906060000). stageType has no default — the UI must explicitly
  // establish In-House vs External for every new stage (existing stages
  // stay untouched, stageType null, no inference). targetQty is seeded
  // from the project's own orderedQuantity when the dialog opens, but
  // stays freely editable and is never written back to the project.
  const [newStageType, setNewStageType] = useState<"inhouse" | "external" | "">(
    "",
  );
  const [newStageTargetQty, setNewStageTargetQty] = useState("");
  const [sendForm, setSendForm] = useState({
    quantity: 0,
    dateTime: "",
    vendorId: "",
    vendorName: "",
  });
  const [receiveForm, setReceiveForm] = useState({ quantity: 0, dateTime: "" });

  // Delivery state
  const [delivery, setDelivery] = useState({
    deliveryDate: existingDelivery?.deliveryDate ?? "",
    deliveryDestination: existingDelivery?.deliveryDestination ?? "",
    vehicleNumber: existingDelivery?.vehicleNumber ?? "",
    deliveryChallan: existingDelivery?.deliveryChallan ?? "",
  });

  useEffect(() => {
    if (existingDelivery) {
      setDelivery({
        deliveryDate: existingDelivery.deliveryDate,
        deliveryDestination: existingDelivery.deliveryDestination,
        vehicleNumber: existingDelivery.vehicleNumber,
        deliveryChallan: existingDelivery.deliveryChallan,
      });
    }
  }, [existingDelivery]);

  // BOM dialog state
  const [bomDialog, setBomDialog] = useState(false);
  const [editingBomId, setEditingBomId] = useState<string | null>(null);
  const [bomForm, setBomForm] = useState({
    inventoryItemId: "",
    requiredQuantity: "",
  });
  const [newMatDialog, setNewMatDialog] = useState(false);
  const [newMatForm, setNewMatForm] = useState({
    name: "",
    unit: "pcs",
    estimatedPrice: "",
  });

  const selectedBomItem = inventoryItems.find(
    (x) => x.id === bomForm.inventoryItemId,
  );

  // Phase 20 — this quick-add writes a real inventory_items row through
  // the same remote-first API/RLS boundary as Inventory.tsx's own Add
  // Material flow, gated by inventory.create (checked here defensively
  // even though the trigger button below is already hidden for
  // unauthorized users - same defense-in-depth pattern as Employees.tsx).
  const handleAddNewMaterial = async () => {
    if (!pCreateInventory) {
      toast.error("Access restricted: inventory create permission required");
      return;
    }
    if (!newMatForm.name.trim()) {
      toast.error("Material name is required");
      return;
    }
    const existing = inventoryItems.find(
      (x) =>
        x.name.trim().toLowerCase() === newMatForm.name.trim().toLowerCase(),
    );
    if (existing) {
      setBomForm((f) => ({ ...f, inventoryItemId: existing.id }));
      setNewMatDialog(false);
      setNewMatForm({ name: "", unit: "pcs", estimatedPrice: "" });
      toast.info("Material already exists — selected in dropdown");
      return;
    }
    const estPrice = Number(newMatForm.estimatedPrice || 0);
    const result = await createInventoryItemRemote({
      name: newMatForm.name.trim(),
      unit: newMatForm.unit,
      reorderLevel: undefined,
      unitCost: undefined,
      estimatedPrice: estPrice || undefined,
    });
    if (result.status === "unauthenticated") {
      toast.error("Sign in required to add inventory items");
      return;
    }
    if (result.status === "error" || !result.data) {
      toast.error(result.error || "Failed to add inventory item");
      return;
    }
    addInventoryItem(result.data);
    setBomForm((f) => ({ ...f, inventoryItemId: result.data!.id }));
    setNewMatDialog(false);
    setNewMatForm({ name: "", unit: "pcs", estimatedPrice: "" });
    toast.success(`${result.data.name} added to material list`);
  };

  const openAddBom = () => {
    setEditingBomId(null);
    setBomForm({ inventoryItemId: "", requiredQuantity: "" });
    setBomDialog(true);
  };

  const openEditBom = (item: BomItem) => {
    if (!bomEdit) {
      toast.error("No permission to edit BOM");
      return;
    }
    setEditingBomId(item.id);
    setBomForm({
      inventoryItemId: item.inventoryItemId,
      requiredQuantity: String(item.requiredQuantity),
    });
    setBomDialog(true);
  };

  // After any project_bom_items write, trg_project_bom_items_recompute
  // upserts/deletes the matching bom_requisitions row server-side (see
  // lib/bomItemsApi.ts) - re-hydrate bom_requisitions on demand to see
  // the result, never compute it locally anymore.
  const refreshBomRequisitions = async () => {
    const result = await hydrateBomRequisitions();
    if (result.status === "success" && result.data) {
      setBomRequisitionsFromServer(result.data);
    } else {
      setBomRequisitionsHydrationStatus(result.status, result.error);
    }
  };

  const handleSaveBom = async () => {
    if (editingBomId ? !bomEdit : !bomCreate) {
      toast.error(
        editingBomId
          ? "No permission to edit BOM"
          : "No permission to add BOM items",
      );
      return;
    }
    if (!bomForm.inventoryItemId) {
      toast.error("Please select a material");
      return;
    }
    const qty = Number(bomForm.requiredQuantity);
    if (!qty || qty <= 0) {
      toast.error("Enter a valid required quantity");
      return;
    }
    const invItem = inventoryItems.find(
      (x) => x.id === bomForm.inventoryItemId,
    );
    if (!invItem) return;
    const estimatedPrice = Number(
      invItem?.unitCost ?? invItem?.estimatedPrice ?? 0,
    );
    if (editingBomId) {
      const existing = bomItems.find((b) => b.id === editingBomId);
      if (!existing) return;
      const result = await updateBomItemRemote({
        ...existing,
        inventoryItemId: bomForm.inventoryItemId,
        materialName: invItem.name,
        requiredQuantity: qty,
        estimatedPrice: estimatedPrice,
      });
      if (result.status === "unauthenticated") {
        toast.error("Not signed in to the server - BOM item was not saved");
        return;
      }
      if (result.status === "denied" || result.status === "error") {
        toast.error(result.error ?? "Could not save BOM item");
        return;
      }
      if (!result.data) {
        toast.error("Could not save BOM item");
        return;
      }
      updateBomItem(editingBomId, result.data);
      toast.success("BOM item updated");
      await refreshBomRequisitions();
    } else {
      const result = await createBomItemRemote({
        projectId: projectId!,
        inventoryItemId: bomForm.inventoryItemId,
        materialName: invItem.name,
        requiredQuantity: qty,
        estimatedPrice: estimatedPrice,
      });
      if (result.status === "unauthenticated") {
        toast.error("Not signed in to the server - BOM item was not saved");
        return;
      }
      if (result.status === "denied" || result.status === "error") {
        toast.error(result.error ?? "Could not save BOM item");
        return;
      }
      if (!result.data) {
        toast.error("Could not save BOM item");
        return;
      }
      addBomItem(result.data);
      toast.success("BOM item added");
      await refreshBomRequisitions();
    }
    setBomDialog(false);
  };

  // Material Usage dialog
  const [usageDialog, setUsageDialog] = useState(false);
  const [usageForm, setUsageForm] = useState({
    inventoryItemId: "",
    quantityUsed: "",
    usedDate: todayIST(),
    notes: "",
  });
  const selectedUsageItem: InventoryItem | undefined = inventoryItems.find(
    (x) => x.id === usageForm.inventoryItemId,
  );

  const handleAddUsage = async () => {
    if (!usageForm.inventoryItemId) {
      toast.error("Please select a material");
      return;
    }
    const qty = Number(usageForm.quantityUsed);
    if (!qty || qty <= 0) {
      toast.error("Enter a valid quantity");
      return;
    }
    // Fast-path client guard - the DB's trg_negative_stock is the real,
    // authoritative gate (see lib/inventoryUsagesApi.ts); this just
    // avoids an obviously-doomed round trip.
    if (selectedUsageItem && qty > selectedUsageItem.quantityAvailable) {
      toast.error(
        `Insufficient stock. Available: ${selectedUsageItem.quantityAvailable} ${selectedUsageItem.unit}`,
      );
      return;
    }
    const result = await createInventoryUsageRemote({
      projectId,
      inventoryItemId: usageForm.inventoryItemId,
      materialName: selectedUsageItem?.name ?? "",
      quantityUsed: qty,
      usedDate: usageForm.usedDate,
      notes: usageForm.notes,
    });
    if (result.status === "unauthenticated") {
      toast.error("Not signed in to the server - usage was not saved");
      return;
    }
    if (result.status === "denied" || result.status === "error") {
      toast.error(result.error ?? "Insufficient stock. Cannot save usage.");
      return;
    }
    if (!result.data) {
      toast.error("Could not save usage");
      return;
    }
    addMaterialUsage(result.data);
    toast.success("Material usage recorded");
    setUsageForm({
      inventoryItemId: "",
      quantityUsed: "",
      usedDate: todayIST(),
      notes: "",
    });
    setUsageDialog(false);
  };

  // Material purchase dialog
  const [matDialog, setMatDialog] = useState(false);
  const [isSavingMaterial, setIsSavingMaterial] = useState(false);
  const [matForm, setMatForm] = useState({
    materialType: "",
    thickness: "",
    quantity: 0,
    unit: "units",
    supplierName: "",
    vendorId: "",
    purchaseDate: "",
  });
  const matFileInputRef = useRef<HTMLInputElement>(null);
  const [matPendingAttachments, setMatPendingAttachments] = useState<
    PurchaseAttachment[]
  >([]);

  // Outsourced work dialog
  const [outDialog, setOutDialog] = useState(false);
  const [outEditId, setOutEditId] = useState<string | null>(null);
  const [editPurchaseId, setEditPurchaseId] = useState<string | null>(null);
  const [editPurchaseForm, setEditPurchaseForm] = useState<{
    materialType: string;
    thickness: string;
    quantity: number;
    unit: string;
    vendorId: string;
    supplierName: string;
    purchaseDate: string;
  } | null>(null);
  const [editUsageId, setEditUsageId] = useState<string | null>(null);
  const [editUsageForm, setEditUsageForm] = useState<{
    quantityUsed: string;
    usedDate: string;
    notes: string;
  } | null>(null);
  const [outForm, setOutForm] = useState({
    vendorId: "",
    vendorName: "",
    materialSent: "",
    quantitySent: 0,
    dateSent: "",
    dateReceived: "",
    processCost: 0,
  });

  const [adjForm, setAdjForm] = useState<{
    name: string;
    amount: string;
    type: "Add Cost" | "Reduce Cost";
  }>({ name: "", amount: "", type: "Add Cost" });
  const [showAdjForm, setShowAdjForm] = useState(false);

  // Repeat Order state
  const [repeatDialog, setRepeatDialog] = useState(false);
  const [repeatForm, setRepeatForm] = useState({
    newName: "",
    copyDesignFiles: true,
    copyBOM: true,
    copyCosting: true,
    copyStages: true,
    copyQC: true,
    copyNotes: true,
  });
  // WIP Move Qty state
  const [moveQtyDialog, setMoveQtyDialog] = useState(false);
  const [moveForm, setMoveForm] = useState({
    fromStage: "",
    toStage: "",
    qty: 0,
    notes: "",
  });

  // Project Timeline — "Add Timeline Event" dialog (replaces the old
  // window.prompt() "+ Add Note"). Still writes through the existing
  // addProjectActivity()/add_project_activity() RPC — no new table, no
  // migration. eventDate defaults to today in LOCAL time (not
  // toISOString(), which is UTC and can read as "yesterday" near
  // midnight IST).
  const [addEventDialog, setAddEventDialog] = useState(false);
  const todayLocalYMD = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const [eventForm, setEventForm] = useState({
    type: "",
    title: "",
    description: "",
    eventDate: todayLocalYMD(),
  });
  const [isSavingEvent, setIsSavingEvent] = useState(false);
  // Phase 2 (photo attachment) — set to the just-created activity's own
  // id once add_project_activity() succeeds; its presence switches the
  // dialog from the create form to "Photos". Reset to null whenever the
  // dialog (re)opens for a new event. This is the SAME id
  // add_project_activity() already generates for every entry
  // (gen_random_uuid(), see the RPC) — never a separate client-side id.
  const [createdEventId, setCreatedEventId] = useState<string | null>(null);

  // Validates, then writes through the existing addProjectActivity() ->
  // add_project_activity() RPC exactly like the old "+ Add Note" button
  // did — same RPC, same permission model (the RPC itself checks
  // has_permission('projects','edit') or has_permission('production',
  // 'edit') server-side regardless of the pEdit-gated button here), same
  // attribution source. Only the title/eventDate/source keys are new,
  // and they travel in the RPC's own pre-existing p_metadata parameter —
  // no new persistence path.
  const handleAddTimelineEvent = async () => {
    if (isSavingEvent) return; // guards against a double-click submitting twice
    const type = eventForm.type.trim();
    const title = eventForm.title.trim();
    if (!type) {
      toast.error("Event Type is required");
      return;
    }
    if (!title) {
      toast.error("Title is required");
      return;
    }
    if (!eventForm.eventDate) {
      toast.error("Date is required");
      return;
    }
    setIsSavingEvent(true);
    try {
      const description = eventForm.description.trim() || title;
      const before =
        useStore.getState().projects.find((p) => p.id === projectId)
          ?.activityLog ?? [];
      await addProjectActivity(
        projectId,
        type,
        description,
        currentUser?.username ?? "unknown",
        {
          title,
          eventDate: eventForm.eventDate,
          source: "project_timeline",
        },
      );
      // addProjectActivity() (see store.ts) never fabricates success and
      // returns void either way — comparing the refreshed activityLog
      // against the pre-call snapshot via the store's own getState() is
      // how this detects a silent RPC failure (no session, RLS denial)
      // without widening that shared, multi-writer action's return type.
      // The newly-created entry is identified by its own server-generated
      // id (whichever id exists after the call but didn't before) —
      // never guessed from array position, since add_project_activity()
      // already assigns a stable gen_random_uuid() id to every entry.
      const after =
        useStore.getState().projects.find((p) => p.id === projectId)
          ?.activityLog ?? [];
      const beforeIds = new Set(before.map((a) => a.id));
      const newEntry = after.find((a) => !beforeIds.has(a.id));
      if (newEntry) {
        toast.success("Timeline event added");
        setCreatedEventId(newEntry.id);
      } else {
        toast.error(
          "Could not save the timeline event (check your permissions and connection).",
        );
      }
    } finally {
      setIsSavingEvent(false);
    }
  };

  const openRepeatOrder = () => {
    if (!project) return;
    const rootId =
      project.parentProjectId || project.sourceProjectId || project.id;
    const existingRepeats = (projects || []).filter(
      (p) => p.parentProjectId === rootId || p.sourceProjectId === rootId,
    ).length;
    const nextSeq = existingRepeats + 1;
    const baseName = getCustomerVisibleName(project);
    const internalCode = `ORD-${String(nextSeq).padStart(3, "0")}`;
    setRepeatForm({
      newName: `${baseName} - ${internalCode}`,
      copyDesignFiles: true,
      copyBOM: true,
      copyCosting: true,
      copyStages: true,
      copyQC: true,
      copyNotes: true,
    });
    setRepeatDialog(true);
  };

  const handleCreateRepeatOrder = async () => {
    if (!project) return;
    if (!repeatForm.newName.trim()) {
      toast.error("Project name is required");
      return;
    }
    const newId = await repeatProject(project.id, {
      ...repeatForm,
      byUserId: userId,
      byUserName: userName,
    });
    if (newId) {
      toast.success(`Repeat order "${repeatForm.newName}" created`);
      setRepeatDialog(false);
    } else {
      toast.error("Failed to create repeat order");
    }
  };

  // Phase 27 Batch 2 — the standalone "Add PO" flow was retired: DB
  // project_purchase_orders.master_po_id is NOT NULL by design (see
  // database/phase-03/phase3_quotations_company_pos_FINAL.sql), so every
  // project PO must now originate from a Quotation's "Record PO" flow,
  // which always creates a real master_pos row first. Explicit user
  // decision (Phase 27 Batch 2) - not a silent removal.
  const handleUpdatePOStatus = async (
    po: ProjectPO,
    newStatus: ProjectPOStatus,
  ) => {
    if (!project) return;
    const result = await updateProjectPurchaseOrderStatusRemote(
      po.id,
      newStatus,
    );
    if (result.status === "unauthenticated") {
      toast.error("Not signed in to the server - status was not updated");
      return;
    }
    if (result.status === "denied" || result.status === "error") {
      toast.error(result.error ?? "Could not update PO status");
      return;
    }
    if (!result.data) {
      toast.error("Could not update PO status");
      return;
    }
    updateProjectPO(project.id, result.data.po);
  };

  if (!pView) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4">
        <div className="flex items-center justify-center w-16 h-16 rounded-full bg-destructive/10">
          <span className="text-2xl">🔒</span>
        </div>
        <div className="text-center">
          <h2 className="text-lg font-bold">Access Restricted</h2>
          <p className="text-sm text-muted-foreground mt-1">
            You do not have permission to view this module.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={onBack}>
          Go Back
        </Button>
      </div>
    );
  }

  if (!project) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-muted-foreground">
        <p>Project not found.</p>
        <Button variant="outline" size="sm" className="mt-4" onClick={onBack}>
          Back
        </Button>
      </div>
    );
  }

  const extraCostsTotal = (costing.extraCosts || []).reduce(
    (s, c) => s + (Number(c.amount) || 0),
    0,
  );
  // Line-item totals (Phase 1, Master ERP Architecture) — additive
  // alongside the legacy single-number *Cost fields above, exactly like
  // extraCosts already is: a project can use the quick single-number
  // entry, the detailed line items, or both, and everything folds into
  // one Total Manufacturing Cost below rather than the two ever being
  // presented as competing/exclusive entry modes.
  const rawMaterialsTotal = (costing.rawMaterials || []).reduce(
    (s, r) => s + (Number(r.amount) || 0),
    0,
  );
  const hardwareItemsTotal = (costing.hardwareItems || []).reduce(
    (s, h) => s + (Number(h.amount) || 0),
    0,
  );
  const manufacturingItemsTotal = (costing.manufacturingItems || []).reduce(
    (s, m) => s + (Number(m.amount) || 0),
    0,
  );
  const finishingItemsTotal = (costing.finishingItems || []).reduce(
    (s, f) => s + (Number(f.amount) || 0),
    0,
  );
  const totalCosting =
    (costing.rawMaterialCost || 0) +
    (costing.cncCost || 0) +
    (costing.hardwareCost || 0) +
    (costing.powderCoatingCost || 0) +
    (costing.assemblyCost || 0) +
    (costing.packingCost || 0) +
    (costing.labourCost || 0) +
    (costing.transportCost || 0) +
    // machineCost/outsourceCost/consumablesCost/electricityCost/
    // scrapLossCost were missing from this sum entirely (a pre-existing
    // bug, confirmed live: setting Outsourced Work Cost's own ₹ field did
    // not move Total Internal Cost at all) — all 13 legacy fields must
    // contribute, same as the other 8 already did.
    (costing.machineCost || 0) +
    (costing.outsourceCost || 0) +
    (costing.consumablesCost || 0) +
    (costing.electricityCost || 0) +
    (costing.scrapLossCost || 0) +
    extraCostsTotal +
    rawMaterialsTotal +
    hardwareItemsTotal +
    manufacturingItemsTotal +
    finishingItemsTotal;

  const handleDownloadFile = (f: DesignFile) => {
    const a = document.createElement("a");
    a.href = f.fileData;
    a.download = f.fileName;
    a.click();
  };

  /** "Edit" on a Design File — the original upload is never touched.
   * Resolves the file's existing Master Drawing (if this is a repeat
   * click) or promotes it into a new one, then opens the Engineering
   * Drawing Editor in Context Mode already pointed at it.
   *
   * Phase 34 (Universal Edit) — PDF, DXF, and PNG/JPG/JPEG all route
   * through this exact same Master Drawing + Drawing Editor pipeline;
   * `sourceKind` only changes how the editor's loading step interprets
   * the blob (see drawingEditor/pages/DrawingEditorPage.tsx's
   * openDrawing/loadPage). Every other format (DOCX, XLSX/XLS, CSV, TXT,
   * and anything else) has no editing surface at all — per the approved
   * scope, Edit simply opens the same existing Preview those types
   * already use, with a toast explaining why, rather than doing nothing. */
  const handleEditDesignFile = async (f: DesignFile) => {
    const lowerName = f.fileName.toLowerCase();
    const isPdf =
      f.fileType === "application/pdf" || lowerName.endsWith(".pdf");
    const isDxf = lowerName.endsWith(".dxf");
    const isImage =
      f.fileType.startsWith("image/") ||
      lowerName.endsWith(".png") ||
      lowerName.endsWith(".jpg") ||
      lowerName.endsWith(".jpeg");

    if (!isPdf && !isDxf && !isImage) {
      toast.error(
        "Editing isn't available for this file type — opening Preview instead.",
      );
      setPreviewFile(f);
      return;
    }

    try {
      const blob = await (await fetch(f.fileData)).blob();
      let numPages = 1;
      if (isPdf) {
        const pdf = await loadPdf(blob);
        numPages = pdf.numPages;
      }
      const master = await findOrCreateMasterDrawing({
        sourceDesignFileId: f.id,
        fileName: f.fileName,
        pdfBlob: blob,
        numPages,
        uploadedBy: userId,
        uploadedByName: userName,
        ownerType: "project",
        ownerId: projectId,
        sourceKind: isPdf ? "pdf" : isDxf ? "dxf" : "image",
      });
      onOpenDrawingEditor?.({ projectId, drawingId: master.id });
    } catch {
      toast.error("Could not open this file in the Drawing Editor.");
    }
  };

  /** Prints exactly what Preview would show for a Work Drawing — composed
   * fresh from its latest saved state, no export dialog. */
  const handlePrintWorkDrawing = async (drawing: DrawingDocument) => {
    const canvas = await composeLatestView(drawing, {
      companyName: settings?.companyName || "Your Company",
      companyLogoDataUrl: settings?.companyLogo || undefined,
    });
    if (!canvas) {
      toast.error(`"${drawing.fileName}" hasn't been saved yet.`);
      return;
    }
    const containerId = `work-drawing-print-${Date.now()}`;
    const container = document.createElement("div");
    container.id = containerId;
    container.style.cssText = "position:fixed;left:-9999px;top:-9999px;";
    const img = document.createElement("img");
    img.src = canvas.toDataURL("image/png");
    img.style.cssText = "display:block;width:100%;";
    container.appendChild(img);
    document.body.appendChild(container);
    await printDocument(containerId);
    container.remove();
  };

  const handleSaveCosting = async () => {
    if (!pEdit) {
      toast.error("Access restricted: edit permission required");
      return;
    }
    // Drop only fully-blank draft rows (every field untouched) — a row
    // with just Size, or just Quantity+Rate, or any other single field
    // filled in is meaningful and must be kept. isLineItemRowMeaningful
    // uses the same field list each CostingLineItemsTable instance above
    // renders, so this matches exactly what the user sees on screen.
    const ok = await upsertInternalCosting({
      projectId,
      ...costing,
      labourCost: costing.labourCost ?? 0,
      transportCost: costing.transportCost ?? 0,
      extraCosts: costing.extraCosts ?? [],
      rawMaterials: (costing.rawMaterials ?? []).filter((r) =>
        isLineItemRowMeaningful(
          r as unknown as CostingLineItemRow,
          RAW_MATERIAL_FIELDS,
        ),
      ),
      hardwareItems: (costing.hardwareItems ?? []).filter((r) =>
        isLineItemRowMeaningful(
          r as unknown as CostingLineItemRow,
          HARDWARE_FIELDS,
        ),
      ),
      manufacturingItems: (costing.manufacturingItems ?? []).filter((r) =>
        isLineItemRowMeaningful(
          r as unknown as CostingLineItemRow,
          MANUFACTURING_FIELDS,
        ),
      ),
      finishingItems: (costing.finishingItems ?? []).filter((r) =>
        isLineItemRowMeaningful(
          r as unknown as CostingLineItemRow,
          FINISHING_FIELDS,
        ),
      ),
    });
    if (!ok) {
      toast.error("Could not save costing — please try again");
      return;
    }
    toast.success("Costing saved");
  };

  const handleAddCustomCost = () => {
    const isQtyBasis = newCustomCost.basis !== "fixed";
    const amt = isQtyBasis
      ? Number(newCustomCost.quantity) * Number(newCustomCost.rate)
      : Number(newCustomCost.amount);
    if (!newCustomCost.name.trim() || !(amt > 0)) return;
    const entry: CustomCostEntry = {
      id: `cc-${Date.now()}`,
      name: newCustomCost.name.trim(),
      amount: amt,
      category: newCustomCost.category,
      basis: newCustomCost.basis,
      ...(isQtyBasis
        ? {
            quantity: Number(newCustomCost.quantity),
            rate: Number(newCustomCost.rate),
          }
        : {}),
      ...(newCustomCost.category === "Machine" && newCustomCost.machineId
        ? { machineId: newCustomCost.machineId }
        : {}),
      ...(newCustomCost.category === "Labour" && newCustomCost.employeeId
        ? { employeeId: newCustomCost.employeeId }
        : {}),
    };
    setCosting((c) => ({ ...c, extraCosts: [...(c.extraCosts || []), entry] }));
    setNewCustomCost({
      name: "",
      amount: "",
      category: "Misc",
      basis: "fixed",
      quantity: "",
      rate: "",
      machineId: "",
      employeeId: "",
    });
    setShowAddCustomCost(false);
  };

  const handleDeleteCustomCost = (id: string) => {
    setCosting((c) => ({
      ...c,
      extraCosts: (c.extraCosts || []).filter((x) => x.id !== id),
    }));
  };

  // Monster-1 — remote-first via record_material_purchase() (already
  // built, already tested to match this exact local behavior — see
  // database/phase-11/phase11_completion_report.md — it just had no
  // caller). Re-hydrates the whole list afterward rather than
  // reconstructing the row locally, since the RPC only returns the new
  // row's id, not its full shape.
  const handleAddMaterial = async () => {
    if (isSavingMaterial) return;
    if (!matForm.materialType.trim()) {
      toast.error("Material type is required");
      return;
    }
    setIsSavingMaterial(true);
    try {
      const result = await recordMaterialPurchaseRemote({
        projectId,
        materialType: matForm.materialType,
        thickness: matForm.thickness || undefined,
        quantity: matForm.quantity,
        unit: matForm.unit,
        supplierName: matForm.supplierName || undefined,
        vendorId: matForm.vendorId || undefined,
        purchaseDate: matForm.purchaseDate,
        attachments:
          matPendingAttachments.length > 0
            ? [...matPendingAttachments]
            : undefined,
      });
      if (result.status === "unauthenticated") {
        toast.error("Not signed in to the server - purchase was not saved");
        return;
      }
      if (result.status === "denied" || result.status === "error") {
        toast.error(result.error ?? "Could not record material purchase");
        return;
      }
      const refreshed = await hydrateMaterialPurchases();
      if (refreshed.status === "success" && refreshed.data) {
        setMaterialPurchasesFromServer(refreshed.data);
      }
      toast.success(
        "Material purchase recorded — inventory updated automatically",
      );
    } finally {
      setIsSavingMaterial(false);
    }
    setMatDialog(false);
    setMatPendingAttachments([]);
    setMatForm({
      materialType: "",
      thickness: "",
      quantity: 0,
      unit: "units",
      supplierName: "",
      vendorId: "",
      purchaseDate: "",
    });
  };

  const handleMatAttachFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    const readFile = (file: File): Promise<PurchaseAttachment> =>
      new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => {
          resolve({
            ref: reader.result as string,
            type: file.type === "application/pdf" ? "pdf" : "image",
            name: file.name,
          });
        };
        reader.readAsDataURL(file);
      });

    Promise.all(files.map(readFile)).then((newAttachments) => {
      setMatPendingAttachments((prev) => [...prev, ...newAttachments]);
    });
    if (matFileInputRef.current) matFileInputRef.current.value = "";
  };

  const removeMatAttachment = (ref: string) => {
    setMatPendingAttachments((prev) => prev.filter((a) => a.ref !== ref));
  };

  const handleVendorSelect = (vendorId: string) => {
    const vendor = vendors.find((v) => v.id === vendorId);
    if (!vendor) return;
    setOutForm((prev) => ({
      ...prev,
      vendorId: vendor.id,
      vendorName: vendor.name,
    }));
  };

  const handleAddOutsourced = async () => {
    if (!outForm.vendorId) {
      toast.error("Please select a vendor");
      return;
    }
    const resetForm = () => {
      setOutDialog(false);
      setOutEditId(null);
      setOutForm({
        vendorId: "",
        vendorName: "",
        materialSent: "",
        quantitySent: 0,
        dateSent: "",
        dateReceived: "",
        processCost: 0,
      });
    };
    if (outEditId) {
      if (!pEdit) {
        alert("Access restricted");
        return;
      }
      const result = await updateOutsourcedWorkRemote({
        id: outEditId,
        projectId: project.id,
        ...outForm,
      });
      if (result.status === "unauthenticated") {
        toast.error(
          "Not signed in to the server - outsourced work was not saved",
        );
        return;
      }
      if (result.status === "denied" || result.status === "error") {
        toast.error(result.error ?? "Could not save outsourced work");
        return;
      }
      if (!result.data) {
        toast.error("Could not save outsourced work");
        return;
      }
      updateOutsourcedWork(result.data);
      toast.success("Outsourced work updated");
      resetForm();
    } else {
      if (!pAddOutsourced) {
        alert("Access restricted");
        return;
      }
      const result = await createOutsourcedWorkRemote({
        projectId: project.id,
        ...outForm,
      });
      if (result.status === "unauthenticated") {
        toast.error(
          "Not signed in to the server - outsourced work was not saved",
        );
        return;
      }
      if (result.status === "denied" || result.status === "error") {
        toast.error(result.error ?? "Could not save outsourced work");
        return;
      }
      if (!result.data) {
        toast.error("Could not save outsourced work");
        return;
      }
      addOutsourcedWork(result.data);
      toast.success("Outsourced work recorded");
      resetForm();
    }
  };

  const handleDeleteOutsourced = (id: string) => {
    if (!pDelete) {
      alert("Access restricted");
      return;
    }
    setDeleteOutsourcedTarget(id);
  };

  const handleConfirmDeleteOutsourced = async () => {
    const id = deleteOutsourcedTarget;
    if (!id) return;
    const result = await deleteOutsourcedWorkRemote(id);
    if (result.status === "unauthenticated") {
      toast.error(
        "Not signed in to the server - outsourced work was not deleted",
      );
      setDeleteOutsourcedTarget(null);
      return;
    }
    if (result.status === "denied" || result.status === "error") {
      toast.error(result.error ?? "Could not delete outsourced work");
      setDeleteOutsourcedTarget(null);
      return;
    }
    deleteOutsourcedWork(id);
    toast.success("Outsourced work deleted");
    setDeleteOutsourcedTarget(null);
  };

  const _handleSaveProduction = async () => {
    const prod: ProjectProduction = {
      id: existingProduction?.id ?? `pp-${Date.now()}`,
      projectId,
      stages,
    };
    const ok = await upsertProjectProduction(prod);
    if (ok) {
      toast.success("Production status saved");
    } else {
      toast.error("Could not save production status - please try again");
    }
  };

  const handleSendMaterial = async () => {
    if (!sendMaterialDialog) return;
    if (sendForm.quantity <= 0) {
      toast.error("Enter a valid quantity");
      return;
    }
    const tx: StageTransaction = {
      id: `tx-${Date.now()}`,
      type: "send",
      quantity: sendForm.quantity,
      dateTime: sendForm.dateTime || new Date().toISOString(),
      sentToVendorId: sendForm.vendorId,
      sentToVendorName: sendForm.vendorName,
    };
    const ok = await addStageTransaction(
      projectId,
      sendMaterialDialog.stageIdx,
      tx,
    );
    if (!ok) {
      toast.error("Could not record material sent - please try again");
      return;
    }
    setSendMaterialDialog(null);
    setSendForm({ quantity: 0, dateTime: "", vendorId: "", vendorName: "" });
    toast.success("Material sent recorded");
  };

  const handleReceiveMaterial = async () => {
    if (!receiveMaterialDialog) return;
    if (receiveForm.quantity <= 0) {
      toast.error("Enter a valid quantity");
      return;
    }
    const stage = v2Stages[receiveMaterialDialog.stageIdx];
    const totalSent = (stage?.transactions || [])
      .filter((t) => t.type === "send")
      .reduce((a, t) => a + t.quantity, 0);
    const totalReceived = (stage?.transactions || [])
      .filter((t) => t.type === "receive")
      .reduce((a, t) => a + t.quantity, 0);
    if (totalReceived + receiveForm.quantity > totalSent) {
      toast.error("Cannot receive more than sent");
      return;
    }
    const tx: StageTransaction = {
      id: `tx-${Date.now()}`,
      type: "receive",
      quantity: receiveForm.quantity,
      dateTime: receiveForm.dateTime || new Date().toISOString(),
    };
    const ok = await addStageTransaction(
      projectId,
      receiveMaterialDialog.stageIdx,
      tx,
    );
    if (!ok) {
      toast.error("Could not record material received - please try again");
      return;
    }
    setReceiveMaterialDialog(null);
    setReceiveForm({ quantity: 0, dateTime: "" });
    toast.success("Material received recorded");
  };

  const handleAddStage = async () => {
    if (!newStageName.trim()) {
      toast.error("Enter a stage name");
      return;
    }
    if (!newStageType) {
      toast.error("Select whether this stage is In-House or External");
      return;
    }
    const parsedTargetQty = newStageTargetQty
      ? Number.parseFloat(newStageTargetQty)
      : undefined;
    if (parsedTargetQty !== undefined && !(parsedTargetQty > 0)) {
      toast.error("Target quantity must be greater than 0");
      return;
    }
    const newStage: ProjectProductionStage = {
      stageName: newStageName.trim(),
      status: "NotStarted",
      notes: "",
      quantitySent: 0,
      sentDateTime: "",
      sentToVendorId: "",
      sentToVendorName: "",
      receivedQuantity: 0,
      receivedDateTime: "",
      startTime: "",
      endTime: "",
      requiresMaterialTracking: newStageRequiresMaterial,
      transactions: [],
      // Phase 32 (Task #173) - stable identity, generated once here, never
      // touched by reorder/edit/remove.
      stageId: crypto.randomUUID(),
      // Production <-> Job Card <-> Quantity integration (database/
      // 20260906060000) - explicit choice at creation, never inferred.
      stageType: newStageType,
      targetQty: parsedTargetQty,
    };
    const ok = await updateProjectStagesV2(projectId, [...v2Stages, newStage]);
    if (!ok) {
      toast.error("Could not add stage - please try again");
      return;
    }
    setAddStageDialog(false);
    setNewStageName("");
    setNewStageType("");
    setNewStageTargetQty("");
    setNewStageRequiresMaterial(false);
    toast.success("Stage added");
  };

  const handleRemoveStage = async (idx: number) => {
    const removedStage = v2Stages[idx];
    const updated = v2Stages.filter((_, i) => i !== idx);
    const ok = await updateProjectStagesV2(projectId, updated);
    if (!ok) {
      toast.error("Could not remove stage - please try again");
      return;
    }
    toast.success("Stage removed");

    // Phase 32 (Task #174) - approved rule: deleting a Production Stage
    // must not delete its linked QMS inspection or history, only the
    // stage-relationship. Clear the link (never the inspection itself)
    // if this stage had one - the inspection remains in the project's
    // QMS data, now independent, exactly as if it had never been linked.
    if (removedStage.stageId) {
      const linked = projectQmsInspectionsForThisProject.find(
        (i) => i.requiredProductionStageId === removedStage.stageId,
      );
      if (linked) {
        useQmsStore.getState().updateProjectQmsInspection(linked.id, {
          requiredProductionStageId: null,
        });
      }
    }
  };

  const handleMoveStage = async (idx: number, dir: "up" | "down") => {
    const updated = [...v2Stages];
    const target = dir === "up" ? idx - 1 : idx + 1;
    if (target < 0 || target >= updated.length) return;
    [updated[idx], updated[target]] = [updated[target], updated[idx]];
    const ok = await updateProjectStagesV2(projectId, updated);
    if (!ok) toast.error("Could not reorder stages - please try again");
  };

  const handleCompleteStage = async (idx: number) => {
    const stage = v2Stages[idx];
    // Phase 32 (Task #176) - QMS inspection gate: an additional condition
    // alongside whatever validation already applies to this stage. Follows
    // the inspection's server-derived status only (rule §6) - never
    // recalculated here.
    const gate = getStageInspectionGate(
      stage?.stageId,
      projectQmsInspectionsForThisProject,
      projectQmsInspectionOverridesForThisProject,
    );
    if (gate.linked && !gate.canProceed) {
      if (canOverrideGate) {
        setGateOverrideDialog({
          idx,
          stageName: stage.stageName,
          stageId: stage.stageId as string,
          gate,
        });
      } else {
        toast.error(
          `Cannot complete "${stage.stageName}": ${gate.blockReason}`,
        );
      }
      return;
    }
    const updated = v2Stages.map((s, i) =>
      i === idx ? { ...s, status: "Completed" as ProjectStageStatus } : s,
    );
    const ok = await updateProjectStagesV2(projectId, updated);
    if (ok) {
      toast.success("Stage marked complete");
    } else {
      toast.error("Could not save stage completion - please try again");
    }
  };

  const handleSaveDelivery = () => {
    const d: ProjectDelivery = {
      id: existingDelivery?.id ?? `pd-${Date.now()}`,
      projectId,
      ...delivery,
    };
    upsertProjectDelivery(d);
    toast.success("Delivery details saved");
  };

  const _updateStage = (
    idx: number,
    field: keyof ProjectProductionStage,
    value: string | number,
  ) => {
    setStages((prev) =>
      prev.map((s, i) => (i === idx ? { ...s, [field]: value } : s)),
    );
  };

  return (
    <div className="space-y-5" data-ocid="project-detail.page">
      {/* Header */}
      <div className="flex items-start gap-3">
        <Button
          variant="ghost"
          size="sm"
          onClick={onBack}
          className="mt-0.5"
          data-ocid="project-detail.back.button"
        >
          <ArrowLeft className="w-4 h-4 mr-1" /> Back
        </Button>
        {/* Project Cover — small header thumbnail. Prominent but not
            page-bloating (see full gallery further down for the large
            view). Derived from projectCoverUrl above; a plain neutral
            placeholder when no cover exists yet, never a broken image. */}
        <div
          className="w-14 h-14 rounded-lg border bg-muted/40 shrink-0 overflow-hidden flex items-center justify-center mt-0.5"
          data-ocid="project-detail.cover.thumbnail"
        >
          {projectCoverUrl ? (
            <img
              src={projectCoverUrl}
              alt={`${getCustomerVisibleName(project)} cover`}
              className="w-full h-full object-cover"
            />
          ) : (
            <ImageIcon className="w-5 h-5 text-muted-foreground/50" />
          )}
        </div>
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <span className="text-xs font-mono text-muted-foreground">
              {project.projectNo}
            </span>
            <Badge variant="outline" className="text-xs">
              {customer?.name ?? "Unknown"}
            </Badge>
            {customer && !isCustomerProfileComplete(customer) && (
              <Badge
                variant="outline"
                className="text-[10px] bg-warning/10 text-warning border-warning/30"
                data-ocid="project-detail.customer_profile_pending"
              >
                Customer Profile Pending
              </Badge>
            )}
          </div>
          <div className="flex items-center gap-2 mt-0.5 flex-wrap">
            <h1 className="text-xl font-bold">
              {getCustomerVisibleName(project)}
            </h1>
            {project.internalOrderCode && (
              <span className="text-xs font-mono text-info bg-info/10 border border-info/30 px-2 py-0.5 rounded-full shrink-0">
                {project.internalOrderCode}
              </span>
            )}
            {(() => {
              const prodRecord = projectProductions.find(
                (pp) => pp.projectId === project.id,
              );
              const pStages = prodRecord?.stages || [];
              const { acceptedQtyTotal, rejectedQtyTotal } =
                getQualityQtyTotals(project.id);
              const hasRework = pStages.some(
                (s) => s.isRework && s.status !== "Completed",
              );
              const allProduced =
                pStages.filter((s) => !s.isRework).length > 0 &&
                pStages
                  .filter((s) => !s.isRework)
                  .every((s) => s.status === "Completed");
              const hasRejected =
                rejectedQtyTotal > 0 && acceptedQtyTotal === 0;
              const dispQty = (deliveryChallans || []).reduce(
                (sum, dc) =>
                  sum +
                  ((dc.projectEntries || []).find(
                    (e) => e.projectId === project.id,
                  )?.dispatchQty || 0),
                0,
              );
              const isReadyForDispatch =
                allProduced &&
                !hasRework &&
                !hasRejected &&
                dispQty < (project.totalQty || 0);
              let statusLabel = "Material Waiting";
              let statusClass = "bg-muted text-muted-foreground border-border";
              if (isReadyForDispatch) {
                statusLabel = "Ready for Dispatch";
                statusClass = "bg-success/10 text-success border-success/30";
              } else if (hasRejected) {
                statusLabel = "Quality Pending";
                statusClass = "bg-warning/15 text-warning border-warning/30";
              } else if (hasRework) {
                statusLabel = "Rework";
                statusClass = "bg-warning/15 text-warning border-warning/30";
              } else if (pStages.some((s) => s.status === "InProgress")) {
                statusLabel = "In Production";
                statusClass = "bg-info/10 text-info border-info/30";
              }
              return (
                <span
                  className={`text-xs px-2 py-0.5 rounded-full border font-medium ${statusClass}`}
                >
                  {statusLabel}
                </span>
              );
            })()}
          </div>
          {project.workDescription && (
            <p className="text-sm text-muted-foreground mt-0.5">
              {project.workDescription}
            </p>
          )}
        </div>
        {pCreate && (
          <button
            type="button"
            onClick={openRepeatOrder}
            className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-border bg-card hover:bg-muted text-sm font-medium transition-colors"
            title="Create repeat order from this project"
          >
            <Plus className="w-4 h-4" />
            Repeat Order
          </button>
        )}
        {onGenerateReport && (
          <button
            type="button"
            onClick={() => onGenerateReport(project.id, project.projectName)}
            className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-border bg-card hover:bg-muted text-sm font-medium transition-colors"
            title="Generate project report / dossier"
          >
            <svg
              className="w-4 h-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14,2 14,8 20,8" />
              <line x1="16" y1="13" x2="8" y2="13" />
              <line x1="16" y1="17" x2="8" y2="17" />
              <polyline points="10,9 9,9 8,9" />
            </svg>
            Generate Report
          </button>
        )}
      </div>

      <div data-ocid="project-detail.panel">
        {/* Phase 8 — section-anchor chip row (blueprint §10.2/§12),
            replacing the old click-one-tab-see-one-section switcher.
            Same real Planning/Materials/Execution/Closure grouping and
            the same isRestrictedRole gating as before — only the
            mechanism changed, from "hide the other 13 sections" to
            "scroll to this one." Sticky so it stays reachable while
            scrolling a long project. */}
        <div
          id="project-section-nav"
          className="sticky top-0 z-10 -mx-4 md:-mx-6 px-4 md:px-6 py-2 bg-background/95 backdrop-blur border-b border-border space-y-1 overflow-x-auto"
        >
          <SectionChipGroup label="Planning">
            <SectionChip
              id="overview"
              label="Overview"
              onClick={scrollToSection}
              active={activeTab}
            />
            <SectionChip
              id="design"
              label="Design Files"
              onClick={scrollToSection}
              active={activeTab}
            />
            <SectionChip
              id="photos"
              label="Photos"
              onClick={scrollToSection}
              active={activeTab}
            />
            <SectionChip
              id="bom"
              label="BOM"
              onClick={scrollToSection}
              active={activeTab}
            />
            <SectionChip
              id="items"
              label="Items"
              onClick={scrollToSection}
              active={activeTab}
            />
            {!isRestrictedRole && (
              <SectionChip
                id="costing"
                label="Internal Costing"
                onClick={scrollToSection}
                active={activeTab}
              />
            )}
          </SectionChipGroup>
          <SectionChipGroup label="Materials">
            <SectionChip
              id="materials"
              label="Materials"
              onClick={scrollToSection}
              active={activeTab}
            />
            <SectionChip
              id="material-usage"
              label="Material Usage"
              onClick={scrollToSection}
              active={activeTab}
            />
          </SectionChipGroup>
          <SectionChipGroup label="Execution">
            <SectionChip
              id="production"
              label="Production"
              onClick={scrollToSection}
              active={activeTab}
            />
            <SectionChip
              id="outsourced"
              label="Outsourced"
              onClick={scrollToSection}
              active={activeTab}
            />
            <SectionChip
              id="inspection"
              label="Inspection"
              onClick={scrollToSection}
              active={activeTab}
            />
            <SectionChip
              id="qms"
              label="QMS"
              onClick={scrollToSection}
              active={activeTab}
            />
          </SectionChipGroup>
          <SectionChipGroup label="Closure">
            <SectionChip
              id="delivery"
              label="Delivery"
              onClick={scrollToSection}
              active={activeTab}
            />
            {!isRestrictedRole && (
              <SectionChip
                id="profit"
                label="Profit & Costing"
                onClick={scrollToSection}
                active={activeTab}
              />
            )}
            <SectionChip
              id="timeline"
              label="Timeline"
              onClick={scrollToSection}
              active={activeTab}
            />
          </SectionChipGroup>
          <SectionChipGroup label="Documents">
            <SectionChip
              id="documents"
              label="Related Documents"
              onClick={scrollToSection}
              active={activeTab}
            />
          </SectionChipGroup>
        </div>
        <div className="space-y-6 mt-4">
          {/* Tab 1 — Overview */}
          {activeTab === "overview" && (
            <section id="section-overview" className="mt-4 scroll-mt-24">
              <div className="mb-4 grid gap-4 lg:grid-cols-2">
                <SubprojectsCard project={project} onOpen={onViewProject} />
                <WorkSpecsCard project={project} />
                <PoTrackingCard subjectType="project" subjectId={project.id} />
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">
                      Additional information
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <RecordNotesPanel type="project" id={project.id} />
                  </CardContent>
                </Card>
              </div>
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Project Overview</CardTitle>
                </CardHeader>
                <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                  <div>
                    <p className="text-xs text-muted-foreground uppercase tracking-wide">
                      Project No
                    </p>
                    <p className="font-mono font-semibold mt-0.5">
                      {project.projectNo}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground uppercase tracking-wide">
                      Customer
                    </p>
                    <p className="font-medium mt-0.5">
                      {customer?.name ?? "—"}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground uppercase tracking-wide">
                      Project Name
                    </p>
                    <p className="font-medium mt-0.5">{project.projectName}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground uppercase tracking-wide">
                      Created Date
                    </p>
                    <p className="mt-0.5">
                      {new Date(project.createdAt).toLocaleDateString("en-IN")}
                    </p>
                  </div>
                  <div className="sm:col-span-2">
                    <p className="text-xs text-muted-foreground uppercase tracking-wide">
                      Work Description
                    </p>
                    <p className="mt-0.5">{project.workDescription || "—"}</p>
                  </div>
                  {project.projectType === "REPEAT_ORDER" && (
                    <div className="sm:col-span-2">
                      <p className="text-xs text-muted-foreground uppercase tracking-wide">
                        Repeat Order
                      </p>
                      <div className="mt-0.5 flex items-center gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-info/10 border border-info/30 text-info text-xs font-medium">
                          <span className="font-mono">
                            {project.internalOrderCode}
                          </span>
                          <span>·</span>
                          <span>
                            Internal tracking code — not shown to customer
                          </span>
                        </span>
                        {project.originalProjectName && (
                          <span className="text-xs text-muted-foreground">
                            Customer sees:{" "}
                            <strong>{project.originalProjectName}</strong>
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                  <div className="sm:col-span-2">
                    {(() => {
                      if (project.totalQty == null) {
                        return (
                          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-warning/15 border border-warning/30 text-warning text-xs font-medium">
                            ⚠ Quantity not set
                          </div>
                        );
                      }
                      const dispatchedQty = (deliveryChallans || []).reduce(
                        (sum, dc) =>
                          sum +
                          ((dc.projectEntries || []).find(
                            (e) => e.projectId === project.id,
                          )?.dispatchQty || 0),
                        0,
                      );
                      const remainingQty = project.totalQty - dispatchedQty;
                      return (
                        <div className="flex gap-3 flex-wrap">
                          <div className="flex-1 min-w-[80px] rounded-md bg-muted/50 border border-border p-2 text-center">
                            <p className="text-xs text-muted-foreground uppercase tracking-wide">
                              Total Qty
                            </p>
                            <p className="text-base font-bold mt-0.5">
                              {project.totalQty}
                            </p>
                          </div>
                          <div className="flex-1 min-w-[80px] rounded-md bg-muted/50 border border-border p-2 text-center">
                            <p className="text-xs text-muted-foreground uppercase tracking-wide">
                              Dispatched
                            </p>
                            <p className="text-base font-bold mt-0.5">
                              {dispatchedQty}
                            </p>
                          </div>
                          <div className="flex-1 min-w-[80px] rounded-md bg-muted/50 border border-border p-2 text-center">
                            <p className="text-xs text-muted-foreground uppercase tracking-wide">
                              Remaining
                            </p>
                            <p
                              className={`text-base font-bold mt-0.5 ${remainingQty <= 0 ? "text-destructive" : "text-success"}`}
                            >
                              {remainingQty}
                            </p>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                  {/* Production Summary */}
                  {(() => {
                    const prodRecord = projectProductions.find(
                      (pp) => pp.projectId === project.id,
                    );
                    const pStages = prodRecord?.stages || [];
                    const {
                      acceptedQtyTotal: approvedQtyTotal,
                      rejectedQtyTotal,
                    } = getQualityQtyTotals(project.id);
                    const producedQty = pStages
                      .filter((s) => s.status === "Completed" && !s.isRework)
                      .reduce((sum, s) => sum + (s.receivedQty || 0), 0);
                    const reworkCount = pStages.filter(
                      (s) => s.isRework,
                    ).length;
                    const dispatchedQtySummary = (
                      deliveryChallans || []
                    ).reduce(
                      (sum, dc) =>
                        sum +
                        ((dc.projectEntries || []).find(
                          (e) => e.projectId === project.id,
                        )?.dispatchQty || 0),
                      0,
                    );
                    return (
                      <div className="sm:col-span-2 pt-2 border-t border-border">
                        <p className="text-xs text-muted-foreground uppercase tracking-wide font-semibold mb-2">
                          Production Summary
                        </p>
                        <div className="flex gap-2 flex-wrap">
                          <div className="flex-1 min-w-[70px] rounded-md bg-info/10 border border-info/30 p-2 text-center">
                            <p className="text-[10px] text-info uppercase tracking-wide">
                              Produced
                            </p>
                            <p className="text-base font-bold text-info mt-0.5">
                              {producedQty}
                            </p>
                          </div>
                          <div className="flex-1 min-w-[70px] rounded-md bg-success/10 border border-success/30 p-2 text-center">
                            <p className="text-[10px] text-success uppercase tracking-wide">
                              Approved
                            </p>
                            <p className="text-base font-bold text-success mt-0.5">
                              {approvedQtyTotal}
                            </p>
                          </div>
                          <div className="flex-1 min-w-[70px] rounded-md bg-destructive/10 border border-destructive/30 p-2 text-center">
                            <p className="text-[10px] text-destructive uppercase tracking-wide">
                              Rejected
                            </p>
                            <p className="text-base font-bold text-destructive mt-0.5">
                              {rejectedQtyTotal}
                            </p>
                          </div>
                          <div className="flex-1 min-w-[70px] rounded-md bg-warning/15 border border-warning/30 p-2 text-center">
                            <p className="text-[10px] text-warning uppercase tracking-wide">
                              Rework
                            </p>
                            <p className="text-base font-bold text-warning mt-0.5">
                              {reworkCount}
                            </p>
                          </div>
                          <div className="flex-1 min-w-[70px] rounded-md bg-muted/50 border border-border p-2 text-center">
                            <p className="text-[10px] text-muted-foreground uppercase tracking-wide">
                              Dispatched
                            </p>
                            <p className="text-base font-bold mt-0.5">
                              {dispatchedQtySummary}
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                  {/* Model 3 Workspace comparison (see chat) — the one
                    genuine "at a glance" gap: financial/invoice state was
                    otherwise only visible after scrolling past Design/BOM/
                    Items/Costing/Materials/Production to reach the Profit
                    & Costing section. Same real, already-hoisted
                    allProjectInvoices/projectInvoiceBalanceDue the full
                    list below uses — this is a summary of that same data,
                    not a second computation of it. Jumps to the existing
                    "profit" section rather than duplicating the list or
                    the payment action here. */}
                  {allProjectInvoices.length > 0 && (
                    <div className="sm:col-span-2 pt-2 border-t border-border">
                      <p className="text-xs text-muted-foreground uppercase tracking-wide font-semibold mb-2">
                        Invoices
                      </p>
                      <button
                        type="button"
                        onClick={() => scrollToSection("profit")}
                        className="w-full flex items-center justify-between gap-3 rounded-md border border-border bg-muted/30 hover:bg-muted/60 transition-colors p-2.5 text-left"
                      >
                        <span className="text-sm">
                          <span className="font-semibold">
                            {allProjectInvoices.length}
                          </span>{" "}
                          invoice{allProjectInvoices.length !== 1 ? "s" : ""}
                          {projectInvoiceBalanceDue > 0 ? (
                            <>
                              {" "}
                              —{" "}
                              <span className="text-warning font-semibold">
                                ₹
                                {projectInvoiceBalanceDue.toLocaleString(
                                  "en-IN",
                                  { minimumFractionDigits: 2 },
                                )}{" "}
                                due
                              </span>
                            </>
                          ) : (
                            <span className="text-success font-medium">
                              {" "}
                              — fully paid
                            </span>
                          )}
                        </span>
                        <span className="text-xs text-muted-foreground shrink-0">
                          View →
                        </span>
                      </button>
                    </div>
                  )}
                  {customer && (
                    <>
                      <div>
                        <p className="text-xs text-muted-foreground uppercase tracking-wide">
                          Contact Person
                        </p>
                        <p className="mt-0.5">
                          {customer.contactPerson || "—"}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground uppercase tracking-wide">
                          Phone
                        </p>
                        <p className="mt-0.5">{customer.phone || "—"}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground uppercase tracking-wide">
                          Address
                        </p>
                        <p className="mt-0.5">{customer.address || "—"}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground uppercase tracking-wide">
                          GSTIN
                        </p>
                        <p className="font-mono mt-0.5">
                          {customer.gstin || "—"}
                        </p>
                      </div>
                    </>
                  )}
                  <div className="sm:col-span-2 pt-2 border-t border-border space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-xs text-muted-foreground uppercase tracking-wide font-semibold">
                        Purchase Orders
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        Recorded from the Quotations module
                      </p>
                    </div>

                    {(project.pos || []).length === 0 ? (
                      <p
                        className="text-[11px] text-muted-foreground"
                        data-ocid="project-detail.po.empty_state"
                      >
                        No purchase orders added yet
                      </p>
                    ) : (
                      <div className="table-wrapper">
                        <table
                          className="w-full text-xs border-collapse"
                          style={{ minWidth: "400px" }}
                        >
                          <thead>
                            <tr className="border-b border-border bg-muted/30">
                              <th className="text-left py-1.5 px-2 font-medium text-muted-foreground">
                                PO Number
                              </th>
                              <th className="text-left py-1.5 px-2 font-medium text-muted-foreground">
                                Date
                              </th>
                              <th className="text-right py-1.5 px-2 font-medium text-muted-foreground">
                                Qty
                              </th>
                              <th className="text-left py-1.5 px-2 font-medium text-muted-foreground">
                                Status
                              </th>
                              <th className="text-left py-1.5 px-2 font-medium text-muted-foreground">
                                File
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {(project.pos || []).map((po, idx) => (
                              <tr
                                key={po.id}
                                className="border-b border-border/50 hover:bg-muted/20"
                                data-ocid={`project-detail.po.item.${idx + 1}`}
                              >
                                <td className="py-1.5 px-2 font-medium">
                                  {po.poNumber}
                                </td>
                                <td className="py-1.5 px-2 text-muted-foreground">
                                  {po.poDate || "—"}
                                </td>
                                <td className="py-1.5 px-2 text-right">
                                  {po.quantity}
                                </td>
                                <td className="py-1.5 px-2">
                                  {!isRestrictedRole ? (
                                    <Select
                                      value={po.status}
                                      onValueChange={(v) =>
                                        handleUpdatePOStatus(
                                          po,
                                          v as ProjectPOStatus,
                                        )
                                      }
                                    >
                                      <SelectTrigger className="h-6 text-xs w-28 border-0 bg-transparent p-0 shadow-none focus:ring-0">
                                        <span
                                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                            po.status === "Open"
                                              ? "bg-info/10 text-info"
                                              : po.status === "In Progress"
                                                ? "bg-warning/15 text-warning"
                                                : "bg-success/10 text-success"
                                          }`}
                                        >
                                          {po.status}
                                        </span>
                                      </SelectTrigger>
                                      <SelectContent>
                                        <SelectItem
                                          value="Open"
                                          className="text-xs"
                                        >
                                          Open
                                        </SelectItem>
                                        <SelectItem
                                          value="In Progress"
                                          className="text-xs"
                                        >
                                          In Progress
                                        </SelectItem>
                                        <SelectItem
                                          value="Completed"
                                          className="text-xs"
                                        >
                                          Completed
                                        </SelectItem>
                                      </SelectContent>
                                    </Select>
                                  ) : (
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                        po.status === "Open"
                                          ? "bg-info/10 text-info"
                                          : po.status === "In Progress"
                                            ? "bg-warning/15 text-warning"
                                            : "bg-success/10 text-success"
                                      }`}
                                    >
                                      {po.status}
                                    </span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2">
                                  {(() => {
                                    const masterPO = po.sharedPoId
                                      ? (masterPOs || []).find(
                                          (m) => m.sharedPoId === po.sharedPoId,
                                        )
                                      : null;
                                    const files = masterPO?.files || [];
                                    if (files.length === 0)
                                      return (
                                        <span className="text-muted-foreground">
                                          —
                                        </span>
                                      );
                                    return (
                                      <div className="flex flex-col gap-1">
                                        {files.map((f, fi) => {
                                          const isImage =
                                            f.type === "image" ||
                                            /\.(png|jpg|jpeg|gif|webp)$/i.test(
                                              f.name || "",
                                            );
                                          const handleView = () => {
                                            if (!f?.ref) {
                                              alert("File not available");
                                              return;
                                            }
                                            const byteString = atob(
                                              f.ref.split(",")[1],
                                            );
                                            const mimeType =
                                              f.type === "pdf"
                                                ? "application/pdf"
                                                : "image/jpeg";
                                            const ab = new ArrayBuffer(
                                              byteString.length,
                                            );
                                            const ia = new Uint8Array(ab);
                                            for (
                                              let i = 0;
                                              i < byteString.length;
                                              i++
                                            )
                                              ia[i] = byteString.charCodeAt(i);
                                            const blob = new Blob([ab], {
                                              type: mimeType,
                                            });
                                            const url =
                                              URL.createObjectURL(blob);
                                            window.open(url, "_blank");
                                          };
                                          const handleDownload = () => {
                                            const a =
                                              document.createElement("a");
                                            a.href = f.ref;
                                            a.download =
                                              f.name || `po-file-${fi + 1}`;
                                            a.click();
                                          };
                                          return (
                                            <div
                                              key={`${fi}-${f.name || fi}`}
                                              className="flex items-center gap-1"
                                            >
                                              {isImage ? (
                                                <img
                                                  src={f.ref}
                                                  alt={f.name}
                                                  className="max-h-6 rounded border cursor-pointer object-cover"
                                                  onClick={handleView}
                                                  onKeyDown={handleView}
                                                />
                                              ) : (
                                                <FileText className="w-3 h-3 text-info" />
                                              )}
                                              <button
                                                type="button"
                                                onClick={handleView}
                                                className="text-info underline text-[10px] hover:text-info/80"
                                              >
                                                View
                                              </button>
                                              <button
                                                type="button"
                                                onClick={handleDownload}
                                                className="text-success underline text-[10px] hover:text-success/80"
                                              >
                                                Download
                                              </button>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    );
                                  })()}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                  {isAdmin && (
                    <div className="sm:col-span-2 pt-2 border-t border-border">
                      <p className="text-xs text-muted-foreground uppercase tracking-wide mb-2">
                        Assigned Employees
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {employees
                          .filter(
                            (e) => e.role === "Designer" || e.role === "Worker",
                          )
                          .map((emp) => {
                            const isAssigned =
                              project.assignedEmployeeIds?.includes(emp.id) ??
                              false;
                            return (
                              <button
                                key={emp.id}
                                type="button"
                                onClick={async () => {
                                  // Diff-based single-pair write, never a
                                  // wholesale replace of the join table (see
                                  // lib/projectEmployeesApi.ts).
                                  const result = isAssigned
                                    ? await removeProjectEmployeeRemote(
                                        project.id,
                                        emp.id,
                                      )
                                    : await addProjectEmployeeRemote(
                                        project.id,
                                        emp.id,
                                      );
                                  if (result.status === "unauthenticated") {
                                    toast.error(
                                      "Not signed in to the server - assignment was not saved",
                                    );
                                    return;
                                  }
                                  if (
                                    result.status === "denied" ||
                                    result.status === "error"
                                  ) {
                                    toast.error(
                                      result.error ??
                                        "Could not save employee assignment",
                                    );
                                    return;
                                  }
                                  const current =
                                    project.assignedEmployeeIds ?? [];
                                  const updated = isAssigned
                                    ? current.filter((id) => id !== emp.id)
                                    : [...current, emp.id];
                                  updateProject({
                                    ...project,
                                    assignedEmployeeIds: updated,
                                  });
                                }}
                                className={`text-xs px-2.5 py-1 rounded-full border transition-colors ${
                                  isAssigned
                                    ? "bg-primary text-primary-foreground border-primary"
                                    : "bg-background text-muted-foreground border-border hover:border-primary hover:text-primary"
                                }`}
                                data-ocid="project-detail.assign.toggle"
                              >
                                {emp.name} ({emp.role})
                              </button>
                            );
                          })}
                        {employees.filter(
                          (e) => e.role === "Designer" || e.role === "Worker",
                        ).length === 0 && (
                          <p className="text-xs text-muted-foreground">
                            No designers or workers available
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                  {isAdmin && (
                    <div className="sm:col-span-2 pt-2 border-t border-border">
                      <p className="text-xs text-muted-foreground uppercase tracking-wide mb-2">
                        Assigned Machinery
                      </p>
                      <p className="text-[11px] text-muted-foreground mb-2">
                        Planning only — assigning a machine here does not create
                        usage or revenue.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {machines.map((m) => {
                          const isAssigned =
                            project.assignedMachineIds?.includes(m.id) ?? false;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={async () => {
                                // Diff-based single-pair write, never a
                                // wholesale replace of the join table (see
                                // lib/projectMachineryApi.ts).
                                const result = isAssigned
                                  ? await removeProjectMachineRemote(
                                      project.id,
                                      m.id,
                                    )
                                  : await addProjectMachineRemote(
                                      project.id,
                                      m.id,
                                    );
                                if (result.status === "unauthenticated") {
                                  toast.error(
                                    "Not signed in to the server - assignment was not saved",
                                  );
                                  return;
                                }
                                if (
                                  result.status === "denied" ||
                                  result.status === "error"
                                ) {
                                  toast.error(
                                    result.error ??
                                      "Could not save machine assignment",
                                  );
                                  return;
                                }
                                const current =
                                  project.assignedMachineIds ?? [];
                                const updated = isAssigned
                                  ? current.filter((id) => id !== m.id)
                                  : [...current, m.id];
                                updateProject({
                                  ...project,
                                  assignedMachineIds: updated,
                                });
                              }}
                              className={`text-xs px-2.5 py-1 rounded-full border transition-colors ${
                                isAssigned
                                  ? "bg-primary text-primary-foreground border-primary"
                                  : "bg-background text-muted-foreground border-border hover:border-primary hover:text-primary"
                              }`}
                              data-ocid="project-detail.assign-machine.toggle"
                            >
                              {m.name} ({m.machineCode})
                            </button>
                          );
                        })}
                        {machines.length === 0 && (
                          <p className="text-xs text-muted-foreground">
                            No machines registered
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                  {isAdmin && (
                    <div className="sm:col-span-2 pt-2 border-t border-border">
                      <p className="text-xs text-muted-foreground uppercase tracking-wide mb-2">
                        Assigned Dies/Tooling
                      </p>
                      <p className="text-[11px] text-muted-foreground mb-2">
                        Dies are reusable — assigning here is a planning
                        reference only, not ownership.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {dies.map((d) => {
                          const isAssigned =
                            project.assignedDieIds?.includes(d.id) ?? false;
                          return (
                            <button
                              key={d.id}
                              type="button"
                              onClick={async () => {
                                // Diff-based single-pair write, never a
                                // wholesale replace of the join table (see
                                // lib/projectDiesApi.ts).
                                const result = isAssigned
                                  ? await removeProjectDieRemote(
                                      project.id,
                                      d.id,
                                    )
                                  : await addProjectDieRemote(project.id, d.id);
                                if (result.status === "unauthenticated") {
                                  toast.error(
                                    "Not signed in to the server - assignment was not saved",
                                  );
                                  return;
                                }
                                if (
                                  result.status === "denied" ||
                                  result.status === "error"
                                ) {
                                  toast.error(
                                    result.error ??
                                      "Could not save die assignment",
                                  );
                                  return;
                                }
                                const current = project.assignedDieIds ?? [];
                                const updated = isAssigned
                                  ? current.filter((id) => id !== d.id)
                                  : [...current, d.id];
                                updateProject({
                                  ...project,
                                  assignedDieIds: updated,
                                });
                              }}
                              className={`text-xs px-2.5 py-1 rounded-full border transition-colors ${
                                isAssigned
                                  ? "bg-primary text-primary-foreground border-primary"
                                  : "bg-background text-muted-foreground border-border hover:border-primary hover:text-primary"
                              }`}
                              data-ocid="project-detail.assign-die.toggle"
                            >
                              {d.name} ({d.dieCode})
                            </button>
                          );
                        })}
                        {dies.length === 0 && (
                          <p className="text-xs text-muted-foreground">
                            No dies registered
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>

              {revView && projectServiceRevenue.length > 0 && (
                <Card data-ocid="project-detail.service_revenue.card">
                  <CardContent className="pt-6">
                    <p className="text-xs text-muted-foreground uppercase tracking-wide mb-1">
                      Machine / Service Revenue
                    </p>
                    <p className="text-[11px] text-muted-foreground mb-3">
                      Revenue only — separate from Profit &amp; Costing. Labeled
                      by billable service, never by machine asset.
                    </p>
                    <div className="space-y-2">
                      {projectServiceRevenue.map((r) => (
                        <div
                          key={r.serviceName}
                          className="flex items-center justify-between text-sm border-b border-border/60 pb-1.5 last:border-0"
                        >
                          <span>
                            {r.serviceName} — {r.totalQty} {r.unit || ""}
                          </span>
                          <span className="font-medium text-success">
                            ₹
                            {r.totalRevenue.toLocaleString("en-IN", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                          </span>
                        </div>
                      ))}
                      <div className="flex items-center justify-between text-sm font-semibold pt-1">
                        <span>Total</span>
                        <span className="text-success">
                          ₹
                          {projectServiceRevenueTotal.toLocaleString("en-IN", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </span>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              )}

              {/* Phase 10 (Group 2) — Project Lifecycle Dates. Quotation/
                design/planning does NOT mean production has started -
                Actual Production Start is a separate field the user sets
                explicitly, never auto-derived from anything else here. */}
              <Card className="mt-4">
                <CardHeader>
                  <CardTitle className="text-base flex items-center gap-2">
                    <CalendarClock className="w-4 h-4 text-primary" />
                    Project Dates
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {(
                    [
                      ["plannedStartDate", "Planned Start Date"],
                      [
                        "actualProductionStartDate",
                        "Actual Production Start Date",
                      ],
                      ["targetCompletionDate", "Target Completion Date"],
                      [
                        "customerCommittedDeliveryDate",
                        "Customer Committed Delivery Date",
                      ],
                      ["actualCompletionDate", "Actual Completion Date"],
                    ] as [keyof typeof projectDates, string][]
                  ).map(([field, label]) => (
                    <div key={field} className="space-y-1.5">
                      <Label htmlFor={`project-date-${field}`}>{label}</Label>
                      <Input
                        id={`project-date-${field}`}
                        type="date"
                        value={projectDates[field]}
                        disabled={!pEdit}
                        onChange={(e) =>
                          setProjectDates((d) => ({
                            ...d,
                            [field]: e.target.value,
                          }))
                        }
                        data-ocid="project-detail.dates.input"
                      />
                    </div>
                  ))}
                </CardContent>
                {pEdit && (
                  <div className="px-6 pb-6 flex justify-end">
                    <Button
                      onClick={handleSaveProjectDates}
                      disabled={isSavingDates}
                      data-ocid="project-detail.dates.save_button"
                    >
                      <Save className="w-4 h-4 mr-1.5" />
                      {isSavingDates ? "Saving…" : "Save Dates"}
                    </Button>
                  </div>
                )}
              </Card>

              {/* Phase 57 (Group 2, Master Monster Prompt) — Classification
                & Quantities. Work Type and Lifecycle Stage are kept as
                two separate controls (never merged into one field) so
                they can't be confused with each other - a Production
                work-type project never needs a lifecycle stage set at
                all. Moving lifecycleStage forward is an update to this
                same project row, never a new project. */}
              <Card className="mt-4">
                <CardHeader>
                  <CardTitle className="text-base flex items-center gap-2">
                    <FolderKanban className="w-4 h-4 text-primary" />
                    Classification &amp; Quantities
                  </CardTitle>
                  <p className="text-xs text-muted-foreground">
                    What kind of work this is, who owns the material, and how
                    much was ordered vs. actually produced. Overproduction is
                    calculated automatically and can't be edited.
                  </p>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="pc-worktype">Work Type</Label>
                      <Select
                        value={classification.workType}
                        disabled={!pEdit}
                        onValueChange={(v) =>
                          setClassification((c) => ({
                            ...c,
                            workType: v as NonNullable<Project["workType"]>,
                          }))
                        }
                      >
                        <SelectTrigger id="pc-worktype">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {WORK_TYPE_OPTIONS.map((t) => (
                            <SelectItem key={t.value} value={t.value}>
                              {t.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="pc-lifecycle">
                        Lifecycle Stage{" "}
                        <span className="text-muted-foreground font-normal">
                          (sample track only)
                        </span>
                      </Label>
                      <Select
                        value={classification.lifecycleStage || "none"}
                        disabled={!pEdit}
                        onValueChange={(v) =>
                          setClassification((c) => ({
                            ...c,
                            lifecycleStage: v === "none" ? "" : v,
                          }))
                        }
                      >
                        <SelectTrigger id="pc-lifecycle">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">Not applicable</SelectItem>
                          <SelectItem value="sample">Sample</SelectItem>
                          <SelectItem value="production_ready">
                            Production Ready
                          </SelectItem>
                          <SelectItem value="production">Production</SelectItem>
                          <SelectItem value="completed">Completed</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="pc-ownership">Material Ownership</Label>
                      <Select
                        value={classification.materialOwnership}
                        disabled={!pEdit}
                        onValueChange={(v) =>
                          setClassification((c) => ({
                            ...c,
                            materialOwnership: v as NonNullable<
                              Project["materialOwnership"]
                            >,
                          }))
                        }
                      >
                        <SelectTrigger id="pc-ownership">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="company">Company</SelectItem>
                          <SelectItem value="customer">Customer</SelectItem>
                          <SelectItem value="mixed">Mixed</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  {classification.materialOwnership !== "company" && (
                    <div className="rounded-md border bg-muted/30 p-3 space-y-1.5">
                      <Label htmlFor="pc-received">
                        Received from Customer
                      </Label>
                      <Input
                        id="pc-received"
                        type="number"
                        min={0}
                        disabled={!pEdit}
                        placeholder="e.g. 100 chairs, or 10 (kg of powder)"
                        value={classification.receivedQuantity}
                        onChange={(e) =>
                          setClassification((c) => ({
                            ...c,
                            receivedQuantity: e.target.value,
                          }))
                        }
                      />
                      <p className="text-xs text-muted-foreground">
                        Customer-owned goods/material entering FabFlow for
                        processing. Kept separate from company inventory - this
                        quantity is never added to Inventory stock.
                      </p>
                    </div>
                  )}

                  <div>
                    <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">
                      Quantity Breakdown
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {(
                        [
                          ["orderedQuantity", "Ordered"],
                          ["plannedQuantity", "Planned"],
                          ["producedQuantity", "Produced"],
                          ["acceptedQuantity", "Accepted"],
                          ["rejectedQuantity", "Rejected"],
                          ["reworkQuantity", "Rework"],
                          ["returnedQuantity", "Returned"],
                          ["remainingQuantity", "Remaining"],
                        ] as [
                          Exclude<
                            keyof typeof classification,
                            | "workType"
                            | "lifecycleStage"
                            | "materialOwnership"
                            | "receivedQuantity"
                          >,
                          string,
                        ][]
                      ).map(([field, label]) => (
                        <div key={field} className="space-y-1.5">
                          <Label htmlFor={`pc-${field}`} className="text-xs">
                            {label}
                          </Label>
                          <Input
                            id={`pc-${field}`}
                            type="number"
                            min={0}
                            disabled={!pEdit}
                            value={classification[field]}
                            onChange={(e) =>
                              setClassification((c) => ({
                                ...c,
                                [field]: e.target.value,
                              }))
                            }
                            data-ocid={`project-detail.classification.${field}`}
                          />
                        </div>
                      ))}
                      <div className="space-y-1.5">
                        <Label className="text-xs">Overproduction</Label>
                        <div className="h-9 flex items-center px-3 rounded-md border bg-muted/30 text-sm font-medium tabular-nums">
                          {/* Only meaningful once an ordered quantity
                            actually exists — greatest(produced-ordered,0)
                            treats a never-set ordered_quantity as 0,
                            which would otherwise show every unit
                            produced on a service/no-order project as
                            "overproduction". Confirmed live: a real
                            service-type test project with no ordered
                            quantity and producedQuantity=95 computed
                            overproductionQuantity=95 — correct per the
                            formula, misleading to display here. */}
                          {project.orderedQuantity !== undefined
                            ? (project.overproductionQuantity ?? 0)
                            : "—"}
                        </div>
                      </div>
                    </div>
                  </div>
                </CardContent>
                {pEdit && (
                  <div className="px-6 pb-6 flex justify-end">
                    <Button
                      onClick={handleSaveClassification}
                      disabled={isSavingClassification}
                      data-ocid="project-detail.classification.save_button"
                    >
                      <Save className="w-4 h-4 mr-1.5" />
                      {isSavingClassification
                        ? "Saving…"
                        : "Save Classification"}
                    </Button>
                  </div>
                )}
              </Card>
            </section>
          )}

          {/* Tab 2 — Design Files.
            Project → Design Files workflow (see chat): "+ Add Files" here
            uploads directly into the central Drawing Repository
            (drawings.project_id = this project) or links an existing
            Repository drawing (drawing_links, linked_type "project") — no
            second storage location, never a duplicate file. See
            components/ProjectDrawingFiles.tsx.
            The legacy local-only list below (Monster-1 — retired: base64
            blobs in the Zustand-persisted store, informal `df-${Date.now()}`
            ids) no longer accepts new uploads, but existing pre-this-change
            entries for this project stay visible and untouched, including
            "Edit in Drawing Editor" for any already promoted to a real
            Repository drawing. */}
          {activeTab === "design" && (
            <section
              id="section-design"
              className="mt-4 space-y-4 scroll-mt-24"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">
                  Design & Drawing Files
                </h2>
              </div>

              <ProjectDrawingFiles
                projectId={project.id}
                drawings={allDrawings}
                links={drawingLinks}
                canCreate={dCreate}
                canEdit={dEdit}
                canDelete={dDelete}
                userId={userId}
                userName={userName}
                onUpload={uploadDrawingDoc}
                onAddLink={addDrawingLink}
                onRemoveLink={removeDrawingLink}
                onUpdateDrawing={updateDrawingDoc}
                onDeleteDrawing={deleteDrawingDoc}
                onAudit={addAuditLog}
              />

              {projDesignFiles.length > 0 && (
                <>
                  <h3 className="text-xs font-semibold text-muted-foreground pt-2">
                    Legacy Files (pre-Repository)
                  </h3>
                  <div
                    className="rounded-md border border-warning/30 bg-warning/15 px-3 py-2 text-xs text-warning"
                    data-ocid="project-detail.design.retired_notice"
                  >
                    These files were uploaded before the Drawing Repository
                    workflow existed and no longer accept new uploads here — use
                    "+ Add Files" above instead. They remain accessible below.
                  </div>
                </>
              )}
              {projDesignFiles.length > 0 && (
                <div className="table-wrapper">
                  <div
                    className="rounded-md border"
                    data-ocid="project-detail.design.table"
                  >
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-muted/40">
                          <TableHead className="text-xs font-semibold">
                            File Name
                          </TableHead>
                          <TableHead className="text-xs font-semibold">
                            Uploaded
                          </TableHead>
                          <TableHead className="text-xs font-semibold w-24">
                            Actions
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {projDesignFiles.map((f, i) => {
                          // Read-only lookup — never findOrCreateMasterDrawing,
                          // which would create a hidden Working Drawing just from
                          // rendering this list. Only Edit (below) may create one.
                          const master = allDrawings.find(
                            (d) => d.sourceDesignFileId === f.id,
                          );
                          const workDrawings = master
                            ? buildDrawingSubtree(master, allDrawings).children
                            : [];
                          return (
                            <Fragment key={f.id}>
                              <TableRow
                                data-ocid={`project-detail.design.item.${i + 1}`}
                              >
                                <TableCell className="text-sm font-medium">
                                  <div className="flex items-center gap-1.5">
                                    <span>{f.fileName}</span>
                                    <Badge
                                      variant="outline"
                                      className="text-[10px] px-1 py-0"
                                    >
                                      Original
                                    </Badge>
                                    {master && (
                                      <Badge
                                        variant="outline"
                                        className="text-[10px] px-1 py-0 border-info/40 text-info"
                                      >
                                        Edited
                                      </Badge>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell className="text-xs text-muted-foreground">
                                  {new Date(f.uploadedAt).toLocaleDateString(
                                    "en-IN",
                                  )}
                                </TableCell>
                                <TableCell className="flex gap-1">
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-6 px-2"
                                    onClick={() =>
                                      master
                                        ? setPreviewWorkDrawing(master)
                                        : setPreviewFile(f)
                                    }
                                    title={
                                      master
                                        ? "Preview — latest saved edited version"
                                        : "Preview Original"
                                    }
                                    data-ocid={`project-detail.design.preview_button.${i + 1}`}
                                  >
                                    <Eye className="w-3.5 h-3.5" />
                                  </Button>
                                  {master && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-6 px-2"
                                      onClick={() => setPreviewFile(f)}
                                      title="Preview Original — untouched uploaded file"
                                      data-ocid={`project-detail.design.preview_original_button.${i + 1}`}
                                    >
                                      <FileText className="w-3.5 h-3.5" />
                                    </Button>
                                  )}
                                  {dEdit && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-6 px-2"
                                      onClick={() => handleEditDesignFile(f)}
                                      title="Edit"
                                      data-ocid={`project-detail.design.edit_button.${i + 1}`}
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </Button>
                                  )}
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-6 px-2"
                                    onClick={() => handleDownloadFile(f)}
                                    title="Download Original"
                                    data-ocid={`project-detail.design.secondary_button.${i + 1}`}
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                  </Button>
                                  {pDelete && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      className="h-6 px-2 text-destructive hover:text-destructive"
                                      onClick={() => {
                                        if (!pDelete) {
                                          alert("Access restricted");
                                          return;
                                        }
                                        deleteDesignFile(f.id);
                                        toast.success("File removed");
                                      }}
                                      data-ocid={`project-detail.design.delete_button.${i + 1}`}
                                    >
                                      ×
                                    </Button>
                                  )}
                                </TableCell>
                              </TableRow>
                              {dView &&
                                workDrawings.map((child) => (
                                  <DrawingTreeRow
                                    key={child.drawing.id}
                                    node={child}
                                    depth={1}
                                    canEdit={dEdit}
                                    canDelete={dDelete}
                                    onOpen={(d) =>
                                      onOpenDrawingEditor?.({
                                        projectId,
                                        drawingId: d.id,
                                      })
                                    }
                                    onDelete={handleDrawingDelete}
                                    onPreview={setPreviewWorkDrawing}
                                    onPrint={handlePrintWorkDrawing}
                                    showRename={false}
                                    showLink={false}
                                    showDuplicate={false}
                                    openLabel="Edit"
                                    compact
                                  />
                                ))}
                            </Fragment>
                          );
                        })}
                        {projDesignFiles.length === 0 && (
                          <TableRow>
                            <TableCell
                              colSpan={3}
                              className="text-center py-8 text-sm text-muted-foreground"
                              data-ocid="project-detail.design.empty_state"
                            >
                              No design files uploaded yet
                            </TableCell>
                          </TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}
              <DesignFilePreviewDialog
                file={previewFile}
                open={!!previewFile}
                onOpenChange={(o) => !o && setPreviewFile(null)}
                onDownload={handleDownloadFile}
              />
              <WorkDrawingPreviewDialog
                drawing={previewWorkDrawing}
                open={!!previewWorkDrawing}
                onOpenChange={(o) => !o && setPreviewWorkDrawing(null)}
                company={{
                  companyName: settings?.companyName || "Your Company",
                  companyLogoDataUrl: settings?.companyLogo || undefined,
                }}
              />
            </section>
          )}

          {/* Project Photos + Project Cover — reuses the existing
              asset_photos subsystem (AssetPhoto in types.ts,
              assetPhotosApi.ts, AssetPhotoGallery.tsx) already built for
              Machines/Dies/Tools/Inventory Items/Job Cards, widened here
              to owner_type "project" (see
              supabase/migrations/20260915130000_project_photos.sql) -
              no second gallery component, no second storage bucket. The
              gallery's own "star" control is Set Cover (is_primary),
              already DB-enforced to at most one primary per project via
              uq_asset_photos_one_primary. */}
          {activeTab === "photos" && (
            <section
              id="section-photos"
              className="mt-4 space-y-4 scroll-mt-24"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">Project Photos</h2>
              </div>
              <AssetPhotoGallery
                ownerType="project"
                ownerId={project.id}
                canEdit={pEdit}
                data-ocid="project-detail.photos"
              />
            </section>
          )}

          {/* Tab 3 — Internal Costing */}
          {activeTab === "costing" && (
            <section id="section-costing" className="mt-4 scroll-mt-24">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-warning" />
                    Internal Costing Sheet
                    <Badge
                      variant="outline"
                      className="text-xs font-normal ml-1"
                    >
                      Internal Use Only — Not visible to customer
                    </Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {(
                      [
                        ["rawMaterialCost", "Raw Material Cost"],
                        ["cncCost", "CNC / Laser Cutting Cost"],
                        ["hardwareCost", "Hardware Cost"],
                        ["powderCoatingCost", "Powder Coating Cost"],
                        ["assemblyCost", "Assembly Cost"],
                        ["packingCost", "Packing Cost"],
                        ["labourCost", "Labour Cost"],
                        ["machineCost", "Machine / Equipment Cost"],
                        ["outsourceCost", "Outsourced Work Cost"],
                        ["consumablesCost", "Consumables Cost"],
                        ["electricityCost", "Electricity Cost"],
                        ["scrapLossCost", "Scrap / Material Loss"],
                        ["transportCost", "Transport Cost"],
                      ] as [keyof typeof costing, string][]
                    ).map(([field, label]) => {
                      // Every one of the 13 categories gets a working "+".
                      // Raw Material Cost, Hardware Cost, and Powder Coating
                      // Cost each keep their own dedicated array (unchanged
                      // from before). The other 10 — CNC, Assembly, Packing,
                      // Labour, Machine/Equipment, Outsourced, Consumables,
                      // Electricity, Scrap, Transport — all itemize into the
                      // SAME manufacturingItems array, one generic/category-
                      // aware line-item model rather than 10 more unrelated
                      // arrays: each row carries a `category` tag (its own
                      // legacy field key) so rows can be filtered back out
                      // per category for display, editing, and totals.
                      const lineItems = MANUFACTURING_CATEGORIES.has(field)
                        ? {
                            fields: MANUFACTURING_FIELDS,
                            rows: (costing.manufacturingItems ?? []).filter(
                              (r) => manufacturingCategoryOf(r) === field,
                            ) as unknown as CostingLineItemRow[],
                            onAdd: () =>
                              setCosting((c) => ({
                                ...c,
                                manufacturingItems: [
                                  ...(c.manufacturingItems ?? []),
                                  {
                                    ...createBlankLineItemRow(
                                      MANUFACTURING_FIELDS,
                                    ),
                                    category: field,
                                  } as unknown as ManufacturingItem,
                                ],
                              })),
                            onChange: (rows: CostingLineItemRow[]) =>
                              setCosting((c) => {
                                const otherCategories = (
                                  c.manufacturingItems ?? []
                                ).filter(
                                  (r) => manufacturingCategoryOf(r) !== field,
                                );
                                const thisCategory = rows.map((r) => ({
                                  ...r,
                                  category: field,
                                })) as unknown as ManufacturingItem[];
                                return {
                                  ...c,
                                  manufacturingItems: [
                                    ...otherCategories,
                                    ...thisCategory,
                                  ],
                                };
                              }),
                            dataOcidPrefix: `project-detail.costing.manufacturing.${field}`,
                          }
                        : field === "rawMaterialCost"
                          ? {
                              fields: RAW_MATERIAL_FIELDS,
                              rows: (costing.rawMaterials ||
                                []) as unknown as CostingLineItemRow[],
                              onAdd: () =>
                                setCosting((c) => ({
                                  ...c,
                                  rawMaterials: [
                                    ...(c.rawMaterials ?? []),
                                    createBlankLineItemRow(
                                      RAW_MATERIAL_FIELDS,
                                    ) as unknown as RawMaterialItem,
                                  ],
                                })),
                              onChange: (rows: CostingLineItemRow[]) =>
                                setCosting((c) => ({
                                  ...c,
                                  rawMaterials:
                                    rows as unknown as RawMaterialItem[],
                                })),
                              dataOcidPrefix:
                                "project-detail.costing.raw_materials",
                            }
                          : field === "hardwareCost"
                            ? {
                                fields: HARDWARE_FIELDS,
                                rows: (costing.hardwareItems ||
                                  []) as unknown as CostingLineItemRow[],
                                onAdd: () =>
                                  setCosting((c) => ({
                                    ...c,
                                    hardwareItems: [
                                      ...(c.hardwareItems ?? []),
                                      createBlankLineItemRow(
                                        HARDWARE_FIELDS,
                                      ) as unknown as HardwareItem,
                                    ],
                                  })),
                                onChange: (rows: CostingLineItemRow[]) =>
                                  setCosting((c) => ({
                                    ...c,
                                    hardwareItems:
                                      rows as unknown as HardwareItem[],
                                  })),
                                dataOcidPrefix:
                                  "project-detail.costing.hardware",
                              }
                            : field === "powderCoatingCost"
                              ? {
                                  fields: FINISHING_FIELDS,
                                  rows: (costing.finishingItems ||
                                    []) as unknown as CostingLineItemRow[],
                                  onAdd: () =>
                                    setCosting((c) => ({
                                      ...c,
                                      finishingItems: [
                                        ...(c.finishingItems ?? []),
                                        createBlankLineItemRow(
                                          FINISHING_FIELDS,
                                        ) as unknown as FinishingItem,
                                      ],
                                    })),
                                  onChange: (rows: CostingLineItemRow[]) =>
                                    setCosting((c) => ({
                                      ...c,
                                      finishingItems:
                                        rows as unknown as FinishingItem[],
                                    })),
                                  dataOcidPrefix:
                                    "project-detail.costing.finishing",
                                }
                              : null;

                      return (
                        <Fragment key={field}>
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <Label htmlFor={`costing-${field}`}>
                                {label} (₹)
                              </Label>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-5 w-5 shrink-0"
                                disabled={!pEdit}
                                onClick={lineItems?.onAdd}
                                title={`Add a detailed ${label} row`}
                                data-ocid={`project-detail.costing.${field}.add_item`}
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </Button>
                            </div>
                            <Input
                              id={`costing-${field}`}
                              type="number"
                              min={0}
                              value={(costing[field] as number) ?? 0}
                              onChange={(e) =>
                                setCosting((c) => ({
                                  ...c,
                                  [field]: Number(e.target.value),
                                }))
                              }
                              data-ocid="project-detail.costing.input"
                            />
                          </div>
                          {lineItems && lineItems.rows.length > 0 && (
                            <div className="sm:col-span-2">
                              <CostingLineItemsTable
                                fields={lineItems.fields}
                                rows={lineItems.rows}
                                onChange={lineItems.onChange}
                                disabled={!pEdit}
                                dataOcidPrefix={lineItems.dataOcidPrefix}
                              />
                            </div>
                          )}
                        </Fragment>
                      );
                    })}
                  </div>
                  <p className="text-xs text-muted-foreground -mt-2">
                    Itemizing a category's rows above (via its small "+") adds
                    to that category's total below alongside its own ₹ field —
                    leave the ₹ field at 0 once you're itemizing it via rows to
                    avoid counting it twice. Same applies if you itemize machine
                    or labour costs as Extra Cost lines below instead: leave
                    Labour Cost / Machine Cost above at ₹0.
                  </p>

                  {/* Custom Costs Section */}
                  <div className="space-y-3 pt-2">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-foreground">
                        Extra Costs
                      </span>
                      {!showAddCustomCost && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setShowAddCustomCost(true)}
                          data-ocid="project-detail.costing.open_modal_button"
                        >
                          <Plus className="w-3.5 h-3.5 mr-1" /> Add Custom Cost
                        </Button>
                      )}
                    </div>
                    {(costing.extraCosts || []).length > 0 && (
                      <div className="table-wrapper">
                        <div className="rounded-md border overflow-hidden">
                          <table
                            className="w-full text-sm"
                            style={{ minWidth: "400px" }}
                          >
                            <thead className="bg-muted/50">
                              <tr>
                                <th className="px-3 py-2 text-left font-medium text-muted-foreground">
                                  #
                                </th>
                                <th className="px-3 py-2 text-left font-medium text-muted-foreground">
                                  Cost Name
                                </th>
                                <th className="px-3 py-2 text-left font-medium text-muted-foreground">
                                  Category
                                </th>
                                <th className="px-3 py-2 text-right font-medium text-muted-foreground">
                                  Qty × Rate
                                </th>
                                <th className="px-3 py-2 text-right font-medium text-muted-foreground">
                                  Amount
                                </th>
                                <th className="px-3 py-2 text-center font-medium text-muted-foreground">
                                  Del
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {(costing.extraCosts || []).map((entry, idx) => (
                                <tr
                                  key={entry.id}
                                  className="border-t"
                                  data-ocid={`project-detail.costing.item.${idx + 1}`}
                                >
                                  <td className="px-3 py-2 text-muted-foreground">
                                    {idx + 1}
                                  </td>
                                  <td className="px-3 py-2">{entry.name}</td>
                                  <td className="px-3 py-2">
                                    <span className="text-xs px-2 py-0.5 rounded-full bg-muted">
                                      {entry.category}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2 text-right text-xs text-muted-foreground">
                                    {entry.basis && entry.basis !== "fixed"
                                      ? `${entry.quantity} ${BASIS_UNIT[entry.basis]} × ${fmt(entry.rate ?? 0)}`
                                      : "—"}
                                  </td>
                                  <td className="px-3 py-2 text-right font-medium">
                                    {fmt(entry.amount)}
                                  </td>
                                  <td className="px-3 py-2 text-center">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleDeleteCustomCost(entry.id)
                                      }
                                      className="text-destructive hover:text-destructive/80"
                                      data-ocid={`project-detail.costing.delete_button.${idx + 1}`}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                    {showAddCustomCost && (
                      <div className="flex flex-col gap-2 p-3 rounded-md border bg-muted/30">
                        <div className="flex flex-col sm:flex-row gap-2">
                          <Input
                            placeholder="Cost Name"
                            value={newCustomCost.name}
                            onChange={(e) =>
                              setNewCustomCost((c) => ({
                                ...c,
                                name: e.target.value,
                              }))
                            }
                            className="flex-1"
                            data-ocid="project-detail.costing.input"
                          />
                          <select
                            value={newCustomCost.category}
                            onChange={(e) =>
                              setNewCustomCost((c) => ({
                                ...c,
                                category: e.target
                                  .value as CustomCostEntry["category"],
                                machineId: "",
                                employeeId: "",
                              }))
                            }
                            className="border border-input rounded-md px-3 py-2 text-sm bg-background"
                            data-ocid="project-detail.costing.category_select"
                          >
                            <option>Material</option>
                            <option>Process</option>
                            <option>Machine</option>
                            <option>Labour</option>
                            <option>Misc</option>
                          </select>
                          <select
                            value={newCustomCost.basis}
                            onChange={(e) =>
                              setNewCustomCost((c) => ({
                                ...c,
                                basis: e.target.value as CostBasis,
                              }))
                            }
                            className="border border-input rounded-md px-3 py-2 text-sm bg-background"
                            data-ocid="project-detail.costing.basis_select"
                          >
                            <option value="fixed">Fixed Amount</option>
                            <option value="per_piece">Per Piece</option>
                            <option value="per_kg">Per Kg</option>
                            <option value="per_hour">Per Hour</option>
                            <option value="per_meter">Per Meter</option>
                            <option value="per_unit">Per Unit</option>
                          </select>
                        </div>

                        {newCustomCost.category === "Machine" && (
                          <MachineSelect
                            value={newCustomCost.machineId}
                            onChange={(id) => {
                              const m = (machines || []).find(
                                (x) => x.id === id,
                              );
                              setNewCustomCost((c) => ({
                                ...c,
                                machineId: id,
                                rate:
                                  m?.hourlyRate != null
                                    ? String(m.hourlyRate)
                                    : c.rate,
                              }));
                            }}
                            placeholder="Select machine (optional, fills rate)"
                            data-ocid="project-detail.costing.machine_select"
                          />
                        )}
                        {newCustomCost.category === "Labour" && (
                          <EmployeeSelect
                            value={newCustomCost.employeeId}
                            onChange={(id) =>
                              setNewCustomCost((c) => ({
                                ...c,
                                employeeId: id,
                              }))
                            }
                            placeholder="Select employee (optional)"
                            data-ocid="project-detail.costing.employee_select"
                          />
                        )}

                        <div className="flex flex-wrap items-center gap-2">
                          {newCustomCost.basis === "fixed" ? (
                            <Input
                              type="number"
                              placeholder="Amount"
                              min={0}
                              value={newCustomCost.amount}
                              onChange={(e) =>
                                setNewCustomCost((c) => ({
                                  ...c,
                                  amount: e.target.value,
                                }))
                              }
                              className="w-28"
                              data-ocid="project-detail.costing.input"
                            />
                          ) : (
                            <>
                              <Input
                                type="number"
                                placeholder={`Qty (${BASIS_UNIT[newCustomCost.basis]})`}
                                min={0}
                                value={newCustomCost.quantity}
                                onChange={(e) =>
                                  setNewCustomCost((c) => ({
                                    ...c,
                                    quantity: e.target.value,
                                  }))
                                }
                                className="w-28"
                                data-ocid="project-detail.costing.quantity_input"
                              />
                              <span className="text-muted-foreground">×</span>
                              <Input
                                type="number"
                                placeholder="Rate (₹)"
                                min={0}
                                value={newCustomCost.rate}
                                onChange={(e) =>
                                  setNewCustomCost((c) => ({
                                    ...c,
                                    rate: e.target.value,
                                  }))
                                }
                                className="w-28"
                                data-ocid="project-detail.costing.rate_input"
                              />
                              <span className="text-sm font-medium">
                                ={" "}
                                {fmt(
                                  (Number(newCustomCost.quantity) || 0) *
                                    (Number(newCustomCost.rate) || 0),
                                )}
                              </span>
                            </>
                          )}
                          <Button
                            size="sm"
                            onClick={handleAddCustomCost}
                            data-ocid="project-detail.costing.save_button"
                          >
                            Add
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setShowAddCustomCost(false)}
                            data-ocid="project-detail.costing.cancel_button"
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="flex items-center justify-between pt-3 border-t">
                    <div>
                      <span className="text-sm text-muted-foreground">
                        Total Internal Cost:{" "}
                      </span>
                      <span className="text-lg font-bold">
                        {fmt(totalCosting)}
                      </span>
                    </div>
                    <Button
                      onClick={handleSaveCosting}
                      data-ocid="project-detail.costing.save_button"
                    >
                      <Save className="w-4 h-4 mr-1.5" /> Save Costing
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </section>
          )}

          {/* Tab 4 — Material Purchases */}
          {activeTab === "materials" && (
            <section
              id="section-materials"
              className="mt-4 space-y-4 scroll-mt-24"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">
                  Raw Material Purchases
                </h2>
                {pCreate && (
                  <Button
                    size="sm"
                    onClick={() => setMatDialog(true)}
                    data-ocid="project-detail.materials.open_modal_button"
                  >
                    <Plus className="w-3.5 h-3.5 mr-1" /> Add Purchase
                  </Button>
                )}
              </div>
              <div className="table-wrapper">
                <div
                  className="rounded-md border"
                  data-ocid="project-detail.materials.table"
                >
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/40">
                        <TableHead className="text-xs font-semibold">
                          Material
                        </TableHead>
                        <TableHead className="text-xs font-semibold">
                          Thickness
                        </TableHead>
                        <TableHead className="text-xs font-semibold">
                          Qty
                        </TableHead>
                        <TableHead className="text-xs font-semibold">
                          Supplier
                        </TableHead>
                        <TableHead className="text-xs font-semibold">
                          Date
                        </TableHead>
                        <TableHead className="text-xs font-semibold">
                          Attachments
                        </TableHead>
                        {(inventoryEdit || inventoryDelete) && (
                          <TableHead className="text-xs font-semibold w-20">
                            Actions
                          </TableHead>
                        )}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {projMaterials.map((m, i) => (
                        <TableRow
                          key={m.id}
                          data-ocid={`project-detail.materials.item.${i + 1}`}
                        >
                          <TableCell className="text-sm font-medium">
                            {m.materialType}
                          </TableCell>
                          <TableCell className="text-xs">
                            {m.thickness}
                          </TableCell>
                          <TableCell className="text-sm">
                            {m.quantity}
                          </TableCell>
                          <TableCell className="text-sm">
                            {m.supplierName}
                          </TableCell>
                          <TableCell className="text-xs">
                            {m.purchaseDate}
                          </TableCell>
                          <TableCell className="text-xs">
                            {(m.attachments ?? []).length > 0 ? (
                              <span className="flex items-center gap-1 text-muted-foreground">
                                <Paperclip className="w-3 h-3" />
                                {(m.attachments ?? []).length}
                              </span>
                            ) : (
                              "—"
                            )}
                          </TableCell>
                          {(inventoryEdit || inventoryDelete) && (
                            <TableCell>
                              <div className="flex gap-1">
                                {inventoryEdit && (
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7"
                                    title="Edit purchase"
                                    aria-label="Edit purchase"
                                    onClick={() => {
                                      setEditPurchaseId(m.id);
                                      setEditPurchaseForm({
                                        materialType: m.materialType,
                                        thickness: m.thickness,
                                        quantity: m.quantity,
                                        unit: m.unit || "",
                                        vendorId: m.vendorId || "",
                                        supplierName: m.supplierName,
                                        purchaseDate: m.purchaseDate,
                                      });
                                    }}
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </Button>
                                )}
                                {inventoryDelete && (
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7 text-destructive hover:text-destructive"
                                    onClick={() =>
                                      setDeletePurchaseTarget(m.id)
                                    }
                                    title="Delete purchase"
                                    aria-label="Delete purchase"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </Button>
                                )}
                              </div>
                            </TableCell>
                          )}
                        </TableRow>
                      ))}
                      {projMaterials.length === 0 && (
                        <TableRow>
                          <TableCell
                            colSpan={pEdit || pDelete ? 7 : 6}
                            className="text-center py-8 text-sm text-muted-foreground"
                            data-ocid="project-detail.materials.empty_state"
                          >
                            No material purchases recorded
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </div>
              </div>

              {/* Add Material Dialog */}
              <Dialog open={matDialog} onOpenChange={setMatDialog}>
                <DialogContent data-ocid="project-detail.materials.dialog">
                  <DialogHeader>
                    <DialogTitle>Add Material Purchase</DialogTitle>
                  </DialogHeader>
                  <div className="space-y-3 py-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label>Material Type *</Label>
                        <Input
                          placeholder="e.g. MS Sheet"
                          value={matForm.materialType}
                          onChange={(e) =>
                            setMatForm((f) => ({
                              ...f,
                              materialType: e.target.value,
                            }))
                          }
                          data-ocid="project-detail.materials.input"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Thickness</Label>
                        <Input
                          placeholder="e.g. 2mm"
                          value={matForm.thickness}
                          onChange={(e) =>
                            setMatForm((f) => ({
                              ...f,
                              thickness: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Quantity</Label>
                        <Input
                          type="number"
                          min={0}
                          value={matForm.quantity}
                          onChange={(e) =>
                            setMatForm((f) => ({
                              ...f,
                              quantity: Number(e.target.value),
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Unit</Label>
                        <Input
                          placeholder="e.g. kg, sheets, pcs"
                          value={matForm.unit}
                          onChange={(e) =>
                            setMatForm((f) => ({
                              ...f,
                              unit: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Supplier / Vendor</Label>
                        <VendorSelect
                          value={matForm.vendorId || undefined}
                          onChange={(id, name) =>
                            setMatForm((f) => ({
                              ...f,
                              vendorId: id,
                              supplierName: name,
                            }))
                          }
                          placeholder="Select vendor"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Purchase Date</Label>
                        <Input
                          type="date"
                          value={matForm.purchaseDate}
                          onChange={(e) =>
                            setMatForm((f) => ({
                              ...f,
                              purchaseDate: e.target.value,
                            }))
                          }
                        />
                      </div>
                    </div>
                    {/* Attachments */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <Label className="text-xs flex items-center gap-1.5">
                          <Paperclip className="w-3.5 h-3.5" />
                          Attach Invoices
                        </Label>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() => matFileInputRef.current?.click()}
                        >
                          <Plus className="w-3 h-3 mr-1" /> Add Files
                        </Button>
                        <input
                          ref={matFileInputRef}
                          type="file"
                          accept=".pdf,.jpg,.jpeg,.png"
                          multiple
                          className="hidden"
                          onChange={handleMatAttachFiles}
                        />
                      </div>
                      {matPendingAttachments.length > 0 && (
                        <div className="space-y-1.5">
                          {matPendingAttachments.map((att) => (
                            <div
                              key={att.ref}
                              className="flex items-center gap-2 p-2 rounded-md bg-muted/50 border border-border"
                            >
                              {att.type === "image" ? (
                                <img
                                  src={att.ref}
                                  alt={att.name}
                                  className="h-8 w-8 rounded object-cover shrink-0 border"
                                />
                              ) : (
                                <div className="h-8 w-8 rounded bg-info/10 flex items-center justify-center shrink-0">
                                  <FileText className="w-4 h-4 text-info" />
                                </div>
                              )}
                              <span className="text-xs flex-1 truncate">
                                {att.name}
                              </span>
                              {att.type === "pdf" && (
                                <Badge
                                  variant="secondary"
                                  className="text-[10px] px-1.5 py-0 shrink-0"
                                >
                                  PDF
                                </Badge>
                              )}
                              <button
                                type="button"
                                onClick={() => removeMatAttachment(att.ref)}
                                className="p-1 rounded hover:bg-muted transition-colors shrink-0"
                              >
                                <X className="w-3 h-3 text-muted-foreground" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      {matPendingAttachments.length === 0 && (
                        <p className="text-[11px] text-muted-foreground">
                          PDF, JPG or PNG — supports multiple files
                        </p>
                      )}
                    </div>
                  </div>
                  <DialogFooter>
                    <Button
                      variant="outline"
                      onClick={() => setMatDialog(false)}
                      data-ocid="project-detail.materials.cancel_button"
                    >
                      Cancel
                    </Button>
                    <Button
                      onClick={handleAddMaterial}
                      data-ocid="project-detail.materials.submit_button"
                    >
                      Save
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>

              {/* Edit Material Purchase Dialog */}
              <Dialog
                open={!!editPurchaseId}
                onOpenChange={(o) => {
                  if (!o) {
                    setEditPurchaseId(null);
                    setEditPurchaseForm(null);
                  }
                }}
              >
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Edit Material Purchase</DialogTitle>
                  </DialogHeader>
                  {editPurchaseForm && (
                    <div className="space-y-3 py-2">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                          <Label>Material Type *</Label>
                          <Input
                            value={editPurchaseForm.materialType}
                            onChange={(e) =>
                              setEditPurchaseForm((f) =>
                                f ? { ...f, materialType: e.target.value } : f,
                              )
                            }
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label>Thickness</Label>
                          <Input
                            value={editPurchaseForm.thickness}
                            onChange={(e) =>
                              setEditPurchaseForm((f) =>
                                f ? { ...f, thickness: e.target.value } : f,
                              )
                            }
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label>Quantity</Label>
                          <Input
                            type="number"
                            min={0}
                            value={editPurchaseForm.quantity}
                            onChange={(e) =>
                              setEditPurchaseForm((f) =>
                                f
                                  ? { ...f, quantity: Number(e.target.value) }
                                  : f,
                              )
                            }
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label>Unit</Label>
                          <Input
                            value={editPurchaseForm.unit}
                            onChange={(e) =>
                              setEditPurchaseForm((f) =>
                                f ? { ...f, unit: e.target.value } : f,
                              )
                            }
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label>Purchase Date</Label>
                          <Input
                            type="date"
                            value={editPurchaseForm.purchaseDate}
                            onChange={(e) =>
                              setEditPurchaseForm((f) =>
                                f ? { ...f, purchaseDate: e.target.value } : f,
                              )
                            }
                          />
                        </div>
                      </div>
                    </div>
                  )}
                  <DialogFooter>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setEditPurchaseId(null);
                        setEditPurchaseForm(null);
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      onClick={async () => {
                        if (!editPurchaseId || !editPurchaseForm) return;
                        const existing = materialPurchases.find(
                          (x) => x.id === editPurchaseId,
                        );
                        if (!existing) return;
                        if (!existing.inventoryItemId) {
                          toast.error(
                            "This purchase has no linked inventory item — cannot update.",
                          );
                          return;
                        }
                        // Monster-1 — remote-first via the same
                        // inventory_purchases row inventoryPurchasesApi.ts
                        // already manages. Note: this table has no per-purchase
                        // "unit" column (unit lives on inventory_items) — a
                        // pre-existing schema gap, not a new one, so a unit
                        // edited here is reflected locally but not persisted.
                        const result = await updateInventoryPurchaseRemote({
                          id: existing.id,
                          inventoryItemId: existing.inventoryItemId,
                          materialName: editPurchaseForm.materialType,
                          quantityPurchased: editPurchaseForm.quantity,
                          supplierName: editPurchaseForm.supplierName,
                          vendorId: editPurchaseForm.vendorId || undefined,
                          purchaseDate: editPurchaseForm.purchaseDate,
                          cost: 0,
                          attachments: existing.attachments,
                          createdAt: Date.now(),
                        });
                        if (result.status === "unauthenticated") {
                          toast.error(
                            "Not signed in to the server - purchase was not updated",
                          );
                          return;
                        }
                        if (
                          result.status === "denied" ||
                          result.status === "error"
                        ) {
                          toast.error(
                            result.error ?? "Could not update purchase",
                          );
                          return;
                        }
                        const refreshed = await hydrateMaterialPurchases();
                        if (refreshed.status === "success" && refreshed.data) {
                          setMaterialPurchasesFromServer(refreshed.data);
                        }
                        setEditPurchaseId(null);
                        setEditPurchaseForm(null);
                        toast.success("Purchase updated");
                      }}
                    >
                      Save
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </section>
          )}

          {/* Tab 5 — Outsourced Work */}
          {activeTab === "outsourced" && (
            <section
              id="section-outsourced"
              className="mt-4 space-y-4 scroll-mt-24"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">Outsourced Work</h2>
                {pAddOutsourced && (
                  <Button
                    size="sm"
                    onClick={() => setOutDialog(true)}
                    data-ocid="project-detail.outsourced.open_modal_button"
                  >
                    <Plus className="w-3.5 h-3.5 mr-1" /> Add Outsourced
                  </Button>
                )}
              </div>
              <div className="table-wrapper">
                <div
                  className="rounded-md border"
                  data-ocid="project-detail.outsourced.table"
                >
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/40">
                        <TableHead className="text-xs font-semibold">
                          Vendor
                        </TableHead>
                        <TableHead className="text-xs font-semibold">
                          Material Sent
                        </TableHead>
                        <TableHead className="text-xs font-semibold">
                          Qty
                        </TableHead>
                        <TableHead className="text-xs font-semibold">
                          Date Sent
                        </TableHead>
                        <TableHead className="text-xs font-semibold">
                          Date Received
                        </TableHead>
                        <TableHead className="text-xs font-semibold">
                          Cost
                        </TableHead>
                        {(pEdit || pDelete) && (
                          <TableHead className="text-xs font-semibold">
                            Actions
                          </TableHead>
                        )}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {projOutsourced.map((o, i) => (
                        <TableRow
                          key={o.id}
                          data-ocid={`project-detail.outsourced.item.${i + 1}`}
                        >
                          <TableCell className="text-sm font-medium">
                            {o.vendorName}
                          </TableCell>
                          <TableCell className="text-sm">
                            {o.materialSent}
                          </TableCell>
                          <TableCell className="text-sm">
                            {o.quantitySent}
                          </TableCell>
                          <TableCell className="text-xs">
                            {o.dateSent}
                          </TableCell>
                          <TableCell className="text-xs">
                            {o.dateReceived || "—"}
                          </TableCell>
                          <TableCell className="text-sm font-medium">
                            {fmt(o.processCost)}
                          </TableCell>
                          {(pEdit || pDelete) && (
                            <TableCell>
                              <div className="flex gap-1">
                                {pEdit && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 w-7 p-0"
                                    title="Edit outsourced work"
                                    aria-label="Edit outsourced work"
                                    data-ocid={`project-detail.outsourced.edit_button.${i + 1}`}
                                    onClick={() => {
                                      if (!canEdit(currentUser, "projects")) {
                                        alert("Access restricted");
                                        return;
                                      }
                                      setOutEditId(o.id);
                                      setOutForm({
                                        vendorId: o.vendorId || "",
                                        vendorName: o.vendorName,
                                        materialSent: o.materialSent || "",
                                        quantitySent: o.quantitySent || 0,
                                        dateSent: o.dateSent || "",
                                        dateReceived: o.dateReceived || "",
                                        processCost: o.processCost || 0,
                                      });
                                      setOutDialog(true);
                                    }}
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </Button>
                                )}
                                {pDelete && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 w-7 p-0 text-destructive hover:text-destructive"
                                    title="Delete outsourced work"
                                    aria-label="Delete outsourced work"
                                    data-ocid={`project-detail.outsourced.delete_button.${i + 1}`}
                                    onClick={() => handleDeleteOutsourced(o.id)}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </Button>
                                )}
                              </div>
                            </TableCell>
                          )}
                        </TableRow>
                      ))}
                      {projOutsourced.length === 0 && (
                        <TableRow>
                          <TableCell
                            colSpan={pEdit || pDelete ? 7 : 6}
                            className="text-center py-8 text-sm text-muted-foreground"
                            data-ocid="project-detail.outsourced.empty_state"
                          >
                            No outsourced work recorded
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </div>
              </div>

              {/* Add Outsourced Dialog */}
              <Dialog
                open={outDialog}
                onOpenChange={(open) => {
                  if (!open) {
                    setOutDialog(false);
                    setOutEditId(null);
                    setOutForm({
                      vendorId: "",
                      vendorName: "",
                      materialSent: "",
                      quantitySent: 0,
                      dateSent: "",
                      dateReceived: "",
                      processCost: 0,
                    });
                  }
                }}
              >
                <DialogContent data-ocid="project-detail.outsourced.dialog">
                  <DialogHeader>
                    <DialogTitle>
                      {outEditId
                        ? "Edit Outsourced Work"
                        : "Add Outsourced Work"}
                    </DialogTitle>
                  </DialogHeader>
                  <div className="space-y-3 py-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label>Vendor Name *</Label>
                        <VendorSelect
                          value={outForm.vendorId || ""}
                          onChange={(id) => handleVendorSelect(id)}
                          placeholder="Select Vendor"
                          className="w-full"
                          data-ocid="project-detail.outsourced.input"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Material Sent</Label>
                        <Input
                          placeholder="e.g. MS Sheet 2mm"
                          value={outForm.materialSent}
                          onChange={(e) =>
                            setOutForm((f) => ({
                              ...f,
                              materialSent: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Quantity Sent</Label>
                        <Input
                          type="number"
                          min={0}
                          value={outForm.quantitySent}
                          onChange={(e) =>
                            setOutForm((f) => ({
                              ...f,
                              quantitySent: Number(e.target.value),
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Process Cost (₹)</Label>
                        <Input
                          type="number"
                          min={0}
                          value={outForm.processCost}
                          onChange={(e) =>
                            setOutForm((f) => ({
                              ...f,
                              processCost: Number(e.target.value),
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Date Sent</Label>
                        <Input
                          type="date"
                          value={outForm.dateSent}
                          onChange={(e) =>
                            setOutForm((f) => ({
                              ...f,
                              dateSent: e.target.value,
                            }))
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Date Received</Label>
                        <Input
                          type="date"
                          value={outForm.dateReceived}
                          onChange={(e) =>
                            setOutForm((f) => ({
                              ...f,
                              dateReceived: e.target.value,
                            }))
                          }
                        />
                      </div>
                    </div>
                  </div>
                  <DialogFooter>
                    <Button
                      variant="outline"
                      onClick={() => setOutDialog(false)}
                      data-ocid="project-detail.outsourced.cancel_button"
                    >
                      Cancel
                    </Button>
                    <Button
                      onClick={handleAddOutsourced}
                      data-ocid="project-detail.outsourced.submit_button"
                    >
                      Save
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </section>
          )}

          {/* Tab 6 — Production Tracking */}
          {activeTab === "production" && (
            <section
              id="section-production"
              className="mt-4 space-y-3 scroll-mt-24"
            >
              {isV2 ? (
                /* V2 Production UI */
                <div className="space-y-3">
                  {(() => {
                    if (project.totalQty == null) {
                      return (
                        <div className="flex items-center gap-2 px-3 py-2 rounded-md bg-warning/15 border border-warning/30 text-warning text-xs font-medium">
                          ⚠ Quantity not set — please update project settings
                        </div>
                      );
                    }
                    const dispatchedQty = (deliveryChallans || []).reduce(
                      (sum, dc) =>
                        sum +
                        ((dc.projectEntries || []).find(
                          (e) => e.projectId === project.id,
                        )?.dispatchQty || 0),
                      0,
                    );
                    const progress = Math.round(
                      (dispatchedQty / project.totalQty) * 100,
                    );
                    return (
                      <div className="flex items-center gap-4 px-3 py-2 rounded-md bg-muted/50 border border-border text-sm">
                        <span>
                          Target: <strong>{project.totalQty} units</strong>
                        </span>
                        <span>
                          Dispatched: <strong>{dispatchedQty}</strong>
                        </span>
                        <span>
                          Progress: <strong>{progress}%</strong>
                        </span>
                      </div>
                    );
                  })()}
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold">
                      Production Stage Tracking
                    </h2>
                    {productionEdit && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setNewStageType("");
                          setNewStageTargetQty(
                            project?.orderedQuantity
                              ? String(project.orderedQuantity)
                              : "",
                          );
                          setAddStageDialog(true);
                        }}
                      >
                        <Plus className="w-3.5 h-3.5 mr-1.5" /> Add Stage
                      </Button>
                    )}
                  </div>

                  {v2Stages.length === 0 && (
                    <div className="text-center py-8 text-muted-foreground text-sm">
                      No stages defined. Click "Add Stage" to begin.
                    </div>
                  )}

                  <div className="space-y-2">
                    {v2Stages.map((stage, idx) => {
                      const prevStage = idx > 0 ? v2Stages[idx - 1] : null;
                      const isLocked =
                        prevStage !== null && prevStage.status !== "Completed";
                      const isExpanded = expandedStage === idx;
                      const txs = stage.transactions || [];
                      const totalSent = txs
                        .filter((t) => t.type === "send")
                        .reduce((a, t) => a + t.quantity, 0);
                      const totalReceived = txs
                        .filter((t) => t.type === "receive")
                        .reduce((a, t) => a + t.quantity, 0);
                      const pending = totalSent - totalReceived;
                      const isActive =
                        !isLocked && stage.status !== "Completed";

                      return (
                        <div
                          key={`${stage.stageName}-${idx}`}
                          className={`rounded-lg border ${isLocked ? "opacity-60" : ""} ${isActive ? "border-primary/40 shadow-sm" : ""}`}
                        >
                          {/* Stage Header */}
                          <div className="flex items-center justify-between px-4 py-3">
                            <button
                              type="button"
                              className="flex items-center gap-3 flex-1 text-left"
                              onClick={() =>
                                !isLocked &&
                                setExpandedStage(isExpanded ? null : idx)
                              }
                              disabled={isLocked}
                            >
                              <span
                                className={`flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold ${isActive ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
                              >
                                {idx + 1}
                              </span>
                              <div>
                                <span className="text-sm font-semibold">
                                  {stage.stageName}
                                </span>
                                {stage.requiresMaterialTracking && (
                                  <span className="ml-2 text-[10px] bg-warning/15 text-warning rounded px-1 py-0.5">
                                    Material
                                  </span>
                                )}
                                {stage.stageId &&
                                  projectQmsInspectionsForThisProject.some(
                                    (i) =>
                                      i.requiredProductionStageId ===
                                      stage.stageId,
                                  ) && (
                                    <span
                                      className="ml-2 text-[10px] bg-info/10 text-info rounded px-1 py-0.5"
                                      data-ocid={`project-detail.production.inspection_badge.${stage.stageId}`}
                                    >
                                      Inspection Required
                                    </span>
                                  )}
                                {isLocked && (
                                  <span className="ml-2 text-xs text-muted-foreground">
                                    (locked)
                                  </span>
                                )}
                              </div>
                            </button>
                            <div className="flex items-center gap-1">
                              <span
                                className={`text-xs px-2 py-0.5 rounded-full font-medium mr-2 ${STAGE_STATUS_COLORS[stage.status]}`}
                              >
                                {STAGE_STATUS_LABELS[stage.status]}
                              </span>
                              {productionEdit && (
                                <>
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-6 w-6"
                                    onClick={() => handleMoveStage(idx, "up")}
                                    disabled={idx === 0}
                                    title="Move stage up"
                                    aria-label="Move stage up"
                                  >
                                    <ChevronUp className="w-3 h-3" />
                                  </Button>
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-6 w-6"
                                    onClick={() => handleMoveStage(idx, "down")}
                                    disabled={idx === v2Stages.length - 1}
                                    title="Move stage down"
                                    aria-label="Move stage down"
                                  >
                                    <ChevronDown className="w-3 h-3" />
                                  </Button>
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-6 w-6 text-destructive hover:text-destructive/80"
                                    onClick={() => handleRemoveStage(idx)}
                                    title="Remove stage"
                                    aria-label="Remove stage"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </Button>
                                </>
                              )}
                              <Button
                                size="icon"
                                variant="ghost"
                                className="h-6 w-6"
                                onClick={() =>
                                  !isLocked &&
                                  setExpandedStage(isExpanded ? null : idx)
                                }
                                disabled={isLocked}
                                title={
                                  isExpanded ? "Collapse stage" : "Expand stage"
                                }
                                aria-label={
                                  isExpanded ? "Collapse stage" : "Expand stage"
                                }
                              >
                                {isExpanded ? (
                                  <ChevronUp className="w-4 h-4 text-muted-foreground" />
                                ) : (
                                  <ChevronDown className="w-4 h-4 text-muted-foreground" />
                                )}
                              </Button>
                            </div>
                          </div>

                          {/* Stage Body */}
                          {isExpanded && (
                            <div className="border-t px-4 py-4 space-y-4">
                              {/* Phase 32 (Task #174) - QMS inspection link.
                               * Optional, independent of material tracking.
                               * Task #176 added the actual gate enforcement
                               * (handleCompleteStage above) and the read-only
                               * gate status this control now displays. */}
                              {stage.stageId && (
                                <div className="border rounded-md px-3 py-2 bg-muted/20">
                                  <ProductionStageInspectionControl
                                    projectId={projectId}
                                    stageId={stage.stageId}
                                    stageName={stage.stageName}
                                    libraryInspections={inspectionStages}
                                    projectInspections={
                                      projectQmsInspectionsForThisProject
                                    }
                                    projectOverrides={
                                      projectQmsInspectionOverridesForThisProject
                                    }
                                    onOpenInspection={() =>
                                      scrollToSection("qms")
                                    }
                                    currentUserId={userId}
                                    currentUserName={userName}
                                    canManage={canManageInspectionLink}
                                  />
                                </div>
                              )}
                              {stage.requiresMaterialTracking ? (
                                <div className="space-y-3">
                                  {/* Totals */}
                                  <div className="grid grid-cols-3 gap-3">
                                    <div className="bg-info/10 border border-info/30 rounded-md p-2 text-center">
                                      <div className="text-xs text-info font-medium">
                                        Total Sent
                                      </div>
                                      <div className="text-lg font-bold text-info">
                                        {totalSent}
                                      </div>
                                    </div>
                                    <div className="bg-success/10 border border-success/30 rounded-md p-2 text-center">
                                      <div className="text-xs text-success font-medium">
                                        Total Received
                                      </div>
                                      <div className="text-lg font-bold text-success">
                                        {totalReceived}
                                      </div>
                                    </div>
                                    <div
                                      className={`border rounded-md p-2 text-center ${pending > 0 ? "bg-warning/15 border-warning/30" : "bg-muted border-border"}`}
                                    >
                                      <div
                                        className={`text-xs font-medium ${pending > 0 ? "text-warning" : "text-muted-foreground"}`}
                                      >
                                        Pending
                                      </div>
                                      <div
                                        className={`text-lg font-bold ${pending > 0 ? "text-warning" : "text-muted-foreground"}`}
                                      >
                                        {pending}
                                      </div>
                                    </div>
                                  </div>
                                  {/* Actions */}
                                  {productionEdit && (
                                    <div className="flex gap-2">
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => {
                                          setSendMaterialDialog({
                                            stageIdx: idx,
                                          });
                                          setSendForm({
                                            quantity: 0,
                                            dateTime: "",
                                            vendorId: "",
                                            vendorName: "",
                                          });
                                        }}
                                      >
                                        Send Material
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => {
                                          setReceiveMaterialDialog({
                                            stageIdx: idx,
                                          });
                                          setReceiveForm({
                                            quantity: 0,
                                            dateTime: "",
                                          });
                                        }}
                                        disabled={totalSent <= 0}
                                      >
                                        Mark Received
                                      </Button>
                                      {totalReceived >= totalSent &&
                                        totalSent > 0 &&
                                        stage.status !== "Completed" && (
                                          <Button
                                            size="sm"
                                            onClick={() =>
                                              handleCompleteStage(idx)
                                            }
                                          >
                                            Mark Complete
                                          </Button>
                                        )}
                                    </div>
                                  )}
                                  {/* Transaction History */}
                                  {txs.length > 0 && (
                                    <div className="space-y-1">
                                      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                                        Transaction History
                                      </p>
                                      <div className="border rounded-md overflow-hidden">
                                        <table className="w-full text-xs">
                                          <thead className="bg-muted">
                                            <tr>
                                              <th className="text-left px-2 py-1 font-medium">
                                                Type
                                              </th>
                                              <th className="text-left px-2 py-1 font-medium">
                                                Qty
                                              </th>
                                              <th className="text-left px-2 py-1 font-medium">
                                                Date & Time
                                              </th>
                                              <th className="text-left px-2 py-1 font-medium">
                                                Sent To
                                              </th>
                                            </tr>
                                          </thead>
                                          <tbody>
                                            {txs.map((tx) => (
                                              <tr
                                                key={tx.id}
                                                className="border-t"
                                              >
                                                <td className="px-2 py-1">
                                                  <span
                                                    className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${tx.type === "send" ? "bg-info/10 text-info" : "bg-success/10 text-success"}`}
                                                  >
                                                    {tx.type === "send"
                                                      ? "Sent"
                                                      : "Received"}
                                                  </span>
                                                </td>
                                                <td className="px-2 py-1">
                                                  {tx.quantity}
                                                </td>
                                                <td className="px-2 py-1">
                                                  {tx.dateTime
                                                    ? new Date(
                                                        tx.dateTime,
                                                      ).toLocaleString("en-IN")
                                                    : "—"}
                                                </td>
                                                <td className="px-2 py-1">
                                                  {tx.sentToVendorName ||
                                                    (tx.type === "receive"
                                                      ? "—"
                                                      : "In-house")}
                                                </td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              ) : (
                                /* Non-material stage */
                                <div className="space-y-3">
                                  <div className="space-y-1">
                                    <Label className="text-xs">Status</Label>
                                    <Select
                                      value={stage.status}
                                      disabled={!productionEdit}
                                      onValueChange={async (v) => {
                                        // Phase 32 (Task #176) - "Completed" is
                                        // the one transition the QMS gate can
                                        // block, so route it through the same
                                        // gated handler the "Mark as Complete"
                                        // button already uses below, instead of
                                        // writing the status directly here.
                                        if (v === "Completed") {
                                          handleCompleteStage(idx);
                                          return;
                                        }
                                        const updated = v2Stages.map((s, i) =>
                                          i === idx
                                            ? {
                                                ...s,
                                                status: v as ProjectStageStatus,
                                              }
                                            : s,
                                        );
                                        const ok = await updateProjectStagesV2(
                                          projectId,
                                          updated,
                                        );
                                        if (!ok) {
                                          toast.error(
                                            "Could not save stage status - please try again",
                                          );
                                        }
                                      }}
                                    >
                                      <SelectTrigger className="h-8 text-xs w-40">
                                        <SelectValue />
                                      </SelectTrigger>
                                      <SelectContent>
                                        {(
                                          [
                                            "NotStarted",
                                            "InProgress",
                                            "Completed",
                                          ] as ProjectStageStatus[]
                                        ).map((s) => (
                                          <SelectItem
                                            key={s}
                                            value={s}
                                            className="text-xs"
                                          >
                                            {STAGE_STATUS_LABELS[s]}
                                          </SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                  </div>

                                  {/* Quantity Tracking */}
                                  <div>
                                    <div className="flex items-center justify-between mb-2">
                                      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                                        Quantity Tracking
                                      </p>
                                      {project?.totalQty && (
                                        <span className="text-xs text-muted-foreground">
                                          Ordered:{" "}
                                          <strong>{project.totalQty}</strong>
                                        </span>
                                      )}
                                    </div>
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                      {[
                                        {
                                          label: "Input Qty",
                                          field: "sentQty" as const,
                                          color:
                                            "bg-info/10 border-info/30 text-info",
                                        },
                                        {
                                          label: "Completed",
                                          field: "okQty" as const,
                                          color:
                                            "bg-success/10 border-success/30 text-success",
                                        },
                                        {
                                          label: "Rejected",
                                          field: "rejectedQty" as const,
                                          color:
                                            "bg-destructive/10 border-destructive/30 text-destructive",
                                        },
                                        {
                                          label: "Rework",
                                          field: "reworkQty" as const,
                                          color:
                                            "bg-warning/15 border-warning/30 text-warning",
                                        },
                                      ].map(({ label, field, color }) => (
                                        <div
                                          key={field}
                                          className={`rounded-md border p-2 ${color}`}
                                        >
                                          <p className="text-[10px] font-medium mb-1">
                                            {label}
                                          </p>
                                          <input
                                            key={`${stage.stageId ?? idx}-${field}`}
                                            type="number"
                                            min={0}
                                            disabled={!productionEdit}
                                            className="w-full bg-transparent text-sm font-bold border-none outline-none p-0 rounded-sm focus-visible:ring-2 focus-visible:ring-primary/50 disabled:opacity-70"
                                            defaultValue={stage[field] ?? 0}
                                            // Fires on blur, not on every
                                            // keystroke - now that this goes
                                            // through the remote-first
                                            // updateProjectStagesV2, awaiting a
                                            // network round-trip per digit
                                            // typed would make the field
                                            // lag/drop keystrokes (same fix as
                                            // the Notes textarea above).
                                            onBlur={async (e) => {
                                              const nextValue = Math.max(
                                                0,
                                                Number(e.target.value),
                                              );
                                              if (
                                                (stage[field] ?? 0) ===
                                                nextValue
                                              )
                                                return;
                                              const updated = v2Stages.map(
                                                (s, i) =>
                                                  i === idx
                                                    ? {
                                                        ...s,
                                                        [field]: nextValue,
                                                      }
                                                    : s,
                                              );
                                              const ok =
                                                await updateProjectStagesV2(
                                                  projectId,
                                                  updated,
                                                );
                                              if (!ok) {
                                                toast.error(
                                                  `Could not save ${label} - please try again`,
                                                );
                                              }
                                            }}
                                          />
                                        </div>
                                      ))}
                                    </div>
                                    {/* Balance — auto-calculated */}
                                    {(() => {
                                      const input = stage.sentQty ?? 0;
                                      const completed = stage.okQty ?? 0;
                                      const rejected = stage.rejectedQty ?? 0;
                                      const rework = stage.reworkQty ?? 0;
                                      const balance = Math.max(
                                        0,
                                        input - completed - rejected - rework,
                                      );
                                      const stageMoves = (
                                        productionMovements || []
                                      ).filter(
                                        (m) =>
                                          m.projectId === projectId &&
                                          (m.fromStage === stage.stageName ||
                                            m.toStage === stage.stageName),
                                      );
                                      return (
                                        <>
                                          {input > 0 && (
                                            <div
                                              className={`mt-2 flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium ${balance > 0 ? "bg-warning/15 border border-warning/30 text-warning" : "bg-success/10 border border-success/30 text-success"}`}
                                            >
                                              <span>
                                                Balance:{" "}
                                                <strong>{balance}</strong>
                                              </span>
                                              {balance === 0 &&
                                                completed > 0 && (
                                                  <span>
                                                    · Stage fully accounted
                                                  </span>
                                                )}
                                            </div>
                                          )}
                                          {stageMoves.length > 0 && (
                                            <div className="mt-1.5 text-[11px] text-muted-foreground">
                                              {stageMoves.map((m) => (
                                                <span
                                                  key={m.id}
                                                  className="inline-flex items-center gap-1 mr-2"
                                                >
                                                  {m.fromStage ===
                                                  stage.stageName
                                                    ? `→ ${m.toStage}: ${m.qty}`
                                                    : `← ${m.fromStage}: ${m.qty}`}
                                                </span>
                                              ))}
                                            </div>
                                          )}
                                        </>
                                      );
                                    })()}
                                  </div>

                                  <div className="flex items-center gap-2 flex-wrap">
                                    {productionEdit &&
                                      stage.status !== "Completed" && (
                                        <Button
                                          size="sm"
                                          onClick={() =>
                                            handleCompleteStage(idx)
                                          }
                                        >
                                          Mark as Complete
                                        </Button>
                                      )}
                                    {productionEdit && (
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        onClick={() => {
                                          setMoveForm({
                                            fromStage: stage.stageName,
                                            toStage: "",
                                            qty: 0,
                                            notes: "",
                                          });
                                          setMoveQtyDialog(true);
                                        }}
                                      >
                                        Move Qty →
                                      </Button>
                                    )}
                                  </div>
                                </div>
                              )}
                              {/* Notes */}
                              <div className="space-y-1">
                                <Label className="text-xs">Notes</Label>
                                <Textarea
                                  key={stage.stageId ?? idx}
                                  rows={2}
                                  className="text-xs"
                                  placeholder="Notes for this stage..."
                                  disabled={!productionEdit}
                                  defaultValue={stage.notes}
                                  // Fires on blur, not on every keystroke - see
                                  // the matching fix earlier in this file.
                                  onBlur={async (e) => {
                                    if (stage.notes === e.target.value) return;
                                    const updated = v2Stages.map((s, i) =>
                                      i === idx
                                        ? { ...s, notes: e.target.value }
                                        : s,
                                    );
                                    const ok = await updateProjectStagesV2(
                                      projectId,
                                      updated,
                                    );
                                    if (!ok) {
                                      toast.error(
                                        "Could not save notes - please try again",
                                      );
                                    }
                                  }}
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Add Stage Dialog */}
                  <Dialog
                    open={addStageDialog}
                    onOpenChange={setAddStageDialog}
                  >
                    <DialogContent className="max-w-sm">
                      <DialogHeader>
                        <DialogTitle>Add Stage</DialogTitle>
                      </DialogHeader>
                      <div className="space-y-3 py-2">
                        <div className="space-y-1">
                          <Label className="text-xs">Stage Name</Label>
                          <Input
                            className="h-8 text-xs"
                            placeholder="e.g. Drilling"
                            value={newStageName}
                            onChange={(e) => setNewStageName(e.target.value)}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Workflow *</Label>
                          <div className="flex gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant={
                                newStageType === "inhouse"
                                  ? "default"
                                  : "outline"
                              }
                              className="flex-1"
                              onClick={() => setNewStageType("inhouse")}
                            >
                              🏭 In-House
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant={
                                newStageType === "external"
                                  ? "default"
                                  : "outline"
                              }
                              className="flex-1"
                              onClick={() => setNewStageType("external")}
                            >
                              External
                            </Button>
                          </div>
                          <p className="text-[11px] text-muted-foreground">
                            {newStageType === "inhouse"
                              ? "Job Cards will drive this stage's Accepted/Rejected/Rework."
                              : newStageType === "external"
                                ? "Send/Receive transactions will drive this stage's Sent/Received/Pending."
                                : "Choose which workflow this stage exposes — cannot be inferred later."}
                          </p>
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">
                            Target Quantity (pieces)
                          </Label>
                          <Input
                            type="number"
                            min={1}
                            className="h-8 text-xs"
                            placeholder="e.g. 100"
                            value={newStageTargetQty}
                            onChange={(e) =>
                              setNewStageTargetQty(e.target.value)
                            }
                          />
                          <p className="text-[11px] text-muted-foreground">
                            {project?.orderedQuantity
                              ? `Seeded from the project's Ordered Quantity (${project.orderedQuantity}) — editable, never synced back.`
                              : "How many output pieces this stage needs."}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            id="req-material"
                            checked={newStageRequiresMaterial}
                            onChange={(e) =>
                              setNewStageRequiresMaterial(e.target.checked)
                            }
                            className="w-4 h-4"
                          />
                          <Label
                            htmlFor="req-material"
                            className="text-xs cursor-pointer"
                          >
                            Requires Material Tracking
                          </Label>
                        </div>
                      </div>
                      <DialogFooter>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setAddStageDialog(false)}
                        >
                          Cancel
                        </Button>
                        <Button size="sm" onClick={handleAddStage}>
                          Add
                        </Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>

                  {/* Phase 32 (Task #176) - Supervisor/admin QMS gate override */}
                  {gateOverrideDialog && (
                    <QmsGateOverrideDialog
                      open={!!gateOverrideDialog}
                      onOpenChange={(open) =>
                        !open && setGateOverrideDialog(null)
                      }
                      stageName={gateOverrideDialog.stageName}
                      inspectionName={
                        gateOverrideDialog.gate.inspection.libraryInspectionName
                      }
                      blockReason={gateOverrideDialog.gate.blockReason ?? ""}
                      onConfirm={async (reason) => {
                        const result = await createProjectQmsInspectionOverride(
                          {
                            projectQmsInspectionId:
                              gateOverrideDialog.gate.inspection.id,
                            requiredProductionStageId:
                              gateOverrideDialog.stageId,
                            reason,
                            byUserId: userId,
                            byUserName: userName,
                          },
                        );
                        if (result.status !== "success") {
                          toast.error(
                            result.error || "Could not record override",
                          );
                          return false;
                        }
                        const idx = gateOverrideDialog.idx;
                        const updated = v2Stages.map((s, i) =>
                          i === idx
                            ? {
                                ...s,
                                status: "Completed" as ProjectStageStatus,
                              }
                            : s,
                        );
                        const ok = await updateProjectStagesV2(
                          projectId,
                          updated,
                        );
                        if (!ok) {
                          toast.error(
                            "Could not save stage completion - please try again",
                          );
                          return false;
                        }
                        toast.success(
                          "Stage marked complete (supervisor override recorded)",
                        );
                        return true;
                      }}
                    />
                  )}

                  {/* Send Material Dialog */}
                  <Dialog
                    open={!!sendMaterialDialog}
                    onOpenChange={(open) =>
                      !open && setSendMaterialDialog(null)
                    }
                  >
                    <DialogContent className="max-w-sm">
                      <DialogHeader>
                        <DialogTitle>Send Material</DialogTitle>
                      </DialogHeader>
                      <div className="space-y-3 py-2">
                        <div className="space-y-1">
                          <Label className="text-xs">Quantity</Label>
                          <Input
                            type="number"
                            className="h-8 text-xs"
                            min={1}
                            placeholder="0"
                            value={sendForm.quantity || ""}
                            onChange={(e) =>
                              setSendForm((f) => ({
                                ...f,
                                quantity: +e.target.value,
                              }))
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Date & Time</Label>
                          <Input
                            type="datetime-local"
                            className="h-8 text-xs"
                            value={sendForm.dateTime}
                            onChange={(e) =>
                              setSendForm((f) => ({
                                ...f,
                                dateTime: e.target.value,
                              }))
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Sent To</Label>
                          <SentToSelect
                            vendorId={sendForm.vendorId}
                            onChange={(id, name) =>
                              setSendForm((f) => ({
                                ...f,
                                vendorId: id,
                                vendorName: name,
                              }))
                            }
                            stageIdx={sendMaterialDialog?.stageIdx ?? 0}
                          />
                        </div>
                      </div>
                      <DialogFooter>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setSendMaterialDialog(null)}
                        >
                          Cancel
                        </Button>
                        <Button size="sm" onClick={handleSendMaterial}>
                          Save
                        </Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>

                  {/* Mark Received Dialog */}
                  <Dialog
                    open={!!receiveMaterialDialog}
                    onOpenChange={(open) =>
                      !open && setReceiveMaterialDialog(null)
                    }
                  >
                    <DialogContent className="max-w-sm">
                      <DialogHeader>
                        <DialogTitle>Mark as Received</DialogTitle>
                      </DialogHeader>
                      <div className="space-y-3 py-2">
                        <div className="space-y-1">
                          <Label className="text-xs">Received Quantity</Label>
                          <Input
                            type="number"
                            className="h-8 text-xs"
                            min={1}
                            placeholder="0"
                            value={receiveForm.quantity || ""}
                            onChange={(e) =>
                              setReceiveForm((f) => ({
                                ...f,
                                quantity: +e.target.value,
                              }))
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Date & Time</Label>
                          <Input
                            type="datetime-local"
                            className="h-8 text-xs"
                            value={receiveForm.dateTime}
                            onChange={(e) =>
                              setReceiveForm((f) => ({
                                ...f,
                                dateTime: e.target.value,
                              }))
                            }
                          />
                        </div>
                      </div>
                      <DialogFooter>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setReceiveMaterialDialog(null)}
                        >
                          Cancel
                        </Button>
                        <Button size="sm" onClick={handleReceiveMaterial}>
                          Save
                        </Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>
                </div>
              ) : (
                /* Legacy Production UI — Read-only */
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold">
                      Production Stage Tracking
                    </h2>
                    <span className="text-xs bg-warning/15 text-warning border border-warning/30 rounded px-2 py-0.5">
                      Legacy — Read Only
                    </span>
                  </div>
                  <div className="rounded-md border bg-warning/15 px-4 py-2 text-xs text-warning mb-2">
                    This project uses the legacy production system. Production
                    data is view-only.
                  </div>
                  <div className="space-y-2 pointer-events-none opacity-80">
                    {stages.map((stage, idx) => {
                      const prevStage = idx > 0 ? stages[idx - 1] : null;
                      const isLocked =
                        prevStage !== null &&
                        prevStage.status !== "Completed" &&
                        prevStage.status !== "Received";
                      const isExpanded = expandedStage === idx;
                      return (
                        <div
                          key={stage.stageName}
                          className={`rounded-lg border ${isLocked ? "opacity-50" : ""}`}
                        >
                          <button
                            type="button"
                            className="w-full flex items-center justify-between px-4 py-3 text-left"
                            onClick={() =>
                              setExpandedStage(isExpanded ? null : idx)
                            }
                          >
                            <div className="flex items-center gap-3">
                              <span className="flex items-center justify-center w-6 h-6 rounded-full bg-muted text-xs font-bold">
                                {idx + 1}
                              </span>
                              <span className="text-sm font-semibold">
                                {stage.stageName}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <span
                                className={`text-xs px-2 py-0.5 rounded-full font-medium ${STAGE_STATUS_COLORS[stage.status]}`}
                              >
                                {STAGE_STATUS_LABELS[stage.status]}
                              </span>
                              {isExpanded ? (
                                <ChevronUp className="w-4 h-4 text-muted-foreground" />
                              ) : (
                                <ChevronDown className="w-4 h-4 text-muted-foreground" />
                              )}
                            </div>
                          </button>
                          {isExpanded && (
                            <div className="border-t px-4 py-3 space-y-2 text-xs text-muted-foreground">
                              {stage.quantitySent > 0 && (
                                <div>Qty Sent: {stage.quantitySent}</div>
                              )}
                              {stage.receivedQuantity > 0 && (
                                <div>
                                  Qty Received: {stage.receivedQuantity}
                                </div>
                              )}
                              {stage.sentDateTime && (
                                <div>
                                  Sent:{" "}
                                  {new Date(stage.sentDateTime).toLocaleString(
                                    "en-IN",
                                  )}
                                </div>
                              )}
                              {stage.receivedDateTime && (
                                <div>
                                  Received:{" "}
                                  {new Date(
                                    stage.receivedDateTime,
                                  ).toLocaleString("en-IN")}
                                </div>
                              )}
                              {stage.sentToVendorName && (
                                <div>Sent To: {stage.sentToVendorName}</div>
                              )}
                              {stage.notes && <div>Notes: {stage.notes}</div>}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Tab — Inspection (QMS Phase 2) */}
          {activeTab === "inspection" && (
            <section id="section-inspection" className="mt-4 scroll-mt-24">
              <ProjectInspectionTab projectId={projectId} />
            </section>
          )}

          {/* Tab — QMS (Phase 32, Task #175) */}
          {activeTab === "qms" && (
            <section id="section-qms" className="mt-4 scroll-mt-24">
              <ProjectQmsInspectionsTab projectId={projectId} />
            </section>
          )}

          {/* Tab — Related Documents (every document tied to this project) */}
          {activeTab === "documents" && (
            <section id="section-documents" className="mt-4 scroll-mt-24">
              <ProjectDocumentsTab
                projectId={projectId}
                onViewInvoice={onViewInvoice}
                onViewQuotation={onViewQuotation}
                onViewJobCard={onViewJobCard}
                onViewPurchaseOrder={onViewPurchaseOrder}
                onViewDeliveryChallan={onViewDeliveryChallan}
              />
            </section>
          )}

          {/* Tab 7 — Delivery Details */}
          {activeTab === "delivery" && (
            <section id="section-delivery" className="mt-4 scroll-mt-24">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Delivery Details</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="del-date">Delivery Date</Label>
                      <Input
                        id="del-date"
                        type="date"
                        value={delivery.deliveryDate}
                        onChange={(e) =>
                          setDelivery((d) => ({
                            ...d,
                            deliveryDate: e.target.value,
                          }))
                        }
                        data-ocid="project-detail.delivery.input"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="del-vehicle">Vehicle Number</Label>
                      <Input
                        id="del-vehicle"
                        placeholder="e.g. MH12-AB-1234"
                        value={delivery.vehicleNumber}
                        onChange={(e) =>
                          setDelivery((d) => ({
                            ...d,
                            vehicleNumber: e.target.value,
                          }))
                        }
                      />
                    </div>
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor="del-dest">Delivery Destination</Label>
                      <Input
                        id="del-dest"
                        placeholder="Delivery address or location"
                        value={delivery.deliveryDestination}
                        onChange={(e) =>
                          setDelivery((d) => ({
                            ...d,
                            deliveryDestination: e.target.value,
                          }))
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="del-challan">Delivery Challan No</Label>
                      <Input
                        id="del-challan"
                        placeholder="e.g. DC-2026-001"
                        value={delivery.deliveryChallan}
                        onChange={(e) =>
                          setDelivery((d) => ({
                            ...d,
                            deliveryChallan: e.target.value,
                          }))
                        }
                      />
                    </div>
                  </div>
                  <div className="pt-2">
                    {isAdmin && (
                      <Button
                        onClick={handleSaveDelivery}
                        data-ocid="project-detail.delivery.save_button"
                      >
                        <Save className="w-4 h-4 mr-1.5" /> Save Delivery
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            </section>
          )}

          {/* Tab 8 — Material Usage */}
          {activeTab === "material-usage" && (
            <section
              id="section-material-usage"
              className="mt-4 space-y-4 scroll-mt-24"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">Material Usage</h2>
                {pCreateInventory && (
                  <Button
                    size="sm"
                    onClick={() => setUsageDialog(true)}
                    data-ocid="project-detail.material-usage.open_modal_button"
                  >
                    <Plus className="w-3.5 h-3.5 mr-1" /> Add Usage
                  </Button>
                )}
              </div>

              <div className="table-wrapper">
                <div
                  className="rounded-md border"
                  data-ocid="project-detail.material-usage.table"
                >
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/40">
                        <TableHead className="text-xs font-semibold">
                          Material
                        </TableHead>
                        <TableHead className="text-xs font-semibold">
                          Qty Used
                        </TableHead>
                        <TableHead className="text-xs font-semibold">
                          Unit
                        </TableHead>
                        <TableHead className="text-xs font-semibold">
                          Date
                        </TableHead>
                        <TableHead className="text-xs font-semibold">
                          Notes
                        </TableHead>
                        <TableHead className="text-xs font-semibold w-16">
                          Del
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {projUsages.map((u, i) => {
                        const invItem = inventoryItems.find(
                          (x) => x.id === u.inventoryItemId,
                        );
                        return (
                          <TableRow
                            key={u.id}
                            data-ocid={`project-detail.material-usage.item.${i + 1}`}
                          >
                            <TableCell
                              className={cn(
                                "font-medium text-sm",
                                onViewInventoryUsage &&
                                  "cursor-pointer hover:underline",
                              )}
                              role={onViewInventoryUsage ? "button" : undefined}
                              tabIndex={onViewInventoryUsage ? 0 : undefined}
                              onClick={
                                onViewInventoryUsage
                                  ? () => onViewInventoryUsage(u.id)
                                  : undefined
                              }
                              onKeyDown={
                                onViewInventoryUsage
                                  ? (e) => {
                                      if (e.key === "Enter" || e.key === " ") {
                                        e.preventDefault();
                                        onViewInventoryUsage(u.id);
                                      }
                                    }
                                  : undefined
                              }
                            >
                              {u.materialName}
                            </TableCell>
                            <TableCell className="text-sm font-mono">
                              {u.quantityUsed}
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground">
                              {invItem?.unit ?? ""}
                            </TableCell>
                            <TableCell className="text-xs">
                              {u.usedDate}
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground">
                              {u.notes || "—"}
                            </TableCell>
                            <TableCell>
                              {inventoryEdit && (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7"
                                  title="Edit usage"
                                  aria-label="Edit usage"
                                  onClick={() => {
                                    setEditUsageId(u.id);
                                    setEditUsageForm({
                                      quantityUsed: String(u.quantityUsed),
                                      usedDate: u.usedDate,
                                      notes: u.notes || "",
                                    });
                                  }}
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </Button>
                              )}
                              {inventoryDelete && (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7 text-destructive hover:text-destructive"
                                  title="Delete usage"
                                  aria-label="Delete usage"
                                  onClick={async () => {
                                    if (!inventoryDelete) {
                                      alert("Access restricted");
                                      return;
                                    }
                                    const result =
                                      await deleteInventoryUsageRemote(u.id);
                                    if (result.status === "unauthenticated") {
                                      toast.error(
                                        "Not signed in to the server - usage was not deleted",
                                      );
                                      return;
                                    }
                                    if (
                                      result.status === "denied" ||
                                      result.status === "error"
                                    ) {
                                      toast.error(
                                        result.error ??
                                          "Could not delete usage",
                                      );
                                      return;
                                    }
                                    // Disclosed mechanical gap (see
                                    // lib/inventoryUsagesApi.ts): no DB
                                    // trigger restores stock on delete -
                                    // explicitly compensate to preserve
                                    // existing behavior.
                                    const restoreResult =
                                      await restoreInventoryStockRemote(
                                        u.inventoryItemId,
                                        u.quantityUsed,
                                      );
                                    if (restoreResult.status !== "success") {
                                      toast.error(
                                        "Usage deleted, but stock restore failed - please verify inventory manually",
                                      );
                                    }
                                    deleteMaterialUsage(
                                      u.id,
                                      u.inventoryItemId,
                                      u.quantityUsed,
                                    );
                                    toast.success("Usage deleted");
                                  }}
                                  data-ocid={`project-detail.material-usage.delete_button.${i + 1}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </Button>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                      {projUsages.length === 0 && (
                        <TableRow>
                          <TableCell
                            colSpan={6}
                            className="text-center py-8 text-sm text-muted-foreground"
                            data-ocid="project-detail.material-usage.empty_state"
                          >
                            No material usage recorded for this project.
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </div>
              </div>

              {/* Add Usage Dialog */}
              <Dialog open={usageDialog} onOpenChange={setUsageDialog}>
                <DialogContent className="max-w-sm">
                  <DialogHeader>
                    <DialogTitle>Record Material Usage</DialogTitle>
                  </DialogHeader>
                  <div className="space-y-4 py-2">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Select Material *</Label>
                      <Select
                        value={usageForm.inventoryItemId}
                        onValueChange={(v) =>
                          setUsageForm((f) => ({
                            ...f,
                            inventoryItemId: v,
                            quantityUsed: "",
                          }))
                        }
                      >
                        <SelectTrigger data-ocid="project-detail.material-usage.select">
                          <SelectValue placeholder="Choose material..." />
                        </SelectTrigger>
                        <SelectContent>
                          {inventoryItems.map((item) => (
                            <SelectItem
                              key={item.id}
                              value={item.id}
                              disabled={item.quantityAvailable === 0}
                            >
                              <span
                                className={
                                  item.quantityAvailable === 0
                                    ? "opacity-40"
                                    : ""
                                }
                              >
                                {item.name} – Stock: {item.quantityAvailable}{" "}
                                {item.unit}
                              </span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {selectedUsageItem && (
                        <p className="text-xs text-muted-foreground">
                          Available:{" "}
                          <span className="font-medium text-foreground">
                            {selectedUsageItem.quantityAvailable}{" "}
                            {selectedUsageItem.unit}
                          </span>
                        </p>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Quantity Used *</Label>
                      <Input
                        type="number"
                        min="1"
                        max={selectedUsageItem?.quantityAvailable ?? undefined}
                        placeholder="0"
                        value={usageForm.quantityUsed}
                        onChange={(e) =>
                          setUsageForm((f) => ({
                            ...f,
                            quantityUsed: e.target.value,
                          }))
                        }
                        data-ocid="project-detail.material-usage.input"
                      />
                      {selectedUsageItem &&
                        Number(usageForm.quantityUsed) >
                          selectedUsageItem.quantityAvailable && (
                          <p
                            className="text-xs text-destructive"
                            data-ocid="project-detail.material-usage.error_state"
                          >
                            Exceeds available stock (
                            {selectedUsageItem.quantityAvailable}{" "}
                            {selectedUsageItem.unit})
                          </p>
                        )}
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Date Used</Label>
                      <Input
                        type="date"
                        value={usageForm.usedDate}
                        onChange={(e) =>
                          setUsageForm((f) => ({
                            ...f,
                            usedDate: e.target.value,
                          }))
                        }
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Notes</Label>
                      <Textarea
                        rows={2}
                        className="text-xs"
                        placeholder="Optional notes..."
                        value={usageForm.notes}
                        onChange={(e) =>
                          setUsageForm((f) => ({ ...f, notes: e.target.value }))
                        }
                        data-ocid="project-detail.material-usage.textarea"
                      />
                    </div>
                  </div>
                  <DialogFooter>
                    <Button
                      variant="outline"
                      onClick={() => setUsageDialog(false)}
                      data-ocid="project-detail.material-usage.cancel_button"
                    >
                      Cancel
                    </Button>
                    <Button
                      onClick={handleAddUsage}
                      disabled={
                        !!selectedUsageItem &&
                        Number(usageForm.quantityUsed) >
                          selectedUsageItem.quantityAvailable
                      }
                      data-ocid="project-detail.material-usage.submit_button"
                    >
                      Save Usage
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>

              {/* Edit Usage Dialog */}
              <Dialog
                open={!!editUsageId}
                onOpenChange={(o) => {
                  if (!o) {
                    setEditUsageId(null);
                    setEditUsageForm(null);
                  }
                }}
              >
                <DialogContent className="max-w-sm">
                  <DialogHeader>
                    <DialogTitle>Edit Material Usage</DialogTitle>
                  </DialogHeader>
                  {editUsageForm && (
                    <div className="space-y-4 py-2">
                      <div className="space-y-1.5">
                        <Label className="text-xs">Quantity Used *</Label>
                        <Input
                          type="number"
                          min="1"
                          value={editUsageForm.quantityUsed}
                          onChange={(e) =>
                            setEditUsageForm((f) =>
                              f ? { ...f, quantityUsed: e.target.value } : f,
                            )
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs">Date Used</Label>
                        <Input
                          type="date"
                          value={editUsageForm.usedDate}
                          onChange={(e) =>
                            setEditUsageForm((f) =>
                              f ? { ...f, usedDate: e.target.value } : f,
                            )
                          }
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs">Notes</Label>
                        <Textarea
                          rows={2}
                          className="text-xs"
                          value={editUsageForm.notes}
                          onChange={(e) =>
                            setEditUsageForm((f) =>
                              f ? { ...f, notes: e.target.value } : f,
                            )
                          }
                        />
                      </div>
                    </div>
                  )}
                  <DialogFooter>
                    <Button
                      variant="outline"
                      onClick={() => {
                        setEditUsageId(null);
                        setEditUsageForm(null);
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      onClick={async () => {
                        if (!editUsageId || !editUsageForm) return;
                        const existing = materialUsages.find(
                          (x) => x.id === editUsageId,
                        );
                        if (!existing) return;
                        const result = await updateInventoryUsageRemote({
                          ...existing,
                          quantityUsed: Number(editUsageForm.quantityUsed),
                          usedDate: editUsageForm.usedDate,
                          notes: editUsageForm.notes,
                        });
                        if (result.status === "unauthenticated") {
                          toast.error(
                            "Not signed in to the server - usage was not saved",
                          );
                          return;
                        }
                        if (
                          result.status === "denied" ||
                          result.status === "error"
                        ) {
                          toast.error(result.error ?? "Could not save usage");
                          return;
                        }
                        if (!result.data) {
                          toast.error("Could not save usage");
                          return;
                        }
                        // Same pre-existing behavior as before this
                        // migration: updateMaterialUsage does NOT adjust
                        // stock, matching the DB's own lack of a
                        // recompute-on-update trigger.
                        updateMaterialUsage(result.data);
                        setEditUsageId(null);
                        setEditUsageForm(null);
                        toast.success("Usage updated");
                      }}
                    >
                      Save
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </section>
          )}

          {/* Tab 9 — Bill of Materials */}
          {activeTab === "bom" && (
            <section id="section-bom" className="mt-4 space-y-4 scroll-mt-24">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">Bill of Materials</h2>
                {bomCreate && (
                  <Button
                    size="sm"
                    onClick={openAddBom}
                    data-ocid="project-detail.bom.open_modal_button"
                  >
                    <Plus className="w-3.5 h-3.5 mr-1" /> Add Item
                  </Button>
                )}
              </div>

              <div className="table-wrapper">
                <div
                  className="rounded-md border"
                  data-ocid="project-detail.bom.table"
                >
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/40">
                        <TableHead className="text-xs font-semibold">
                          Material
                        </TableHead>
                        <TableHead className="text-xs font-semibold">
                          Required Qty
                        </TableHead>
                        <TableHead className="text-xs font-semibold">
                          Available Stock
                        </TableHead>
                        <TableHead className="text-xs font-semibold">
                          Shortage
                        </TableHead>
                        <TableHead className="text-xs font-semibold">
                          Est. Price
                        </TableHead>
                        <TableHead className="text-xs font-semibold">
                          Est. Cost
                        </TableHead>
                        <TableHead className="text-xs font-semibold w-20">
                          Actions
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {projBomItems.map((b, i) => {
                        const inv = inventoryItems.find(
                          (x) => x.id === b.inventoryItemId,
                        );
                        const estimatedPrice = Number(b.estimatedPrice || 0);
                        const requiredQty = Number(b.requiredQuantity || 0);
                        const availableQty = Number(
                          inv?.quantityAvailable || 0,
                        );
                        const shortage = Math.max(
                          0,
                          requiredQty - availableQty,
                        );
                        const totalEstimatedCost = shortage * estimatedPrice;
                        return (
                          <TableRow
                            key={b.id}
                            data-ocid={`project-detail.bom.item.${i + 1}`}
                          >
                            <TableCell className="font-medium text-sm">
                              {b.materialName}
                            </TableCell>
                            <TableCell className="text-sm font-mono">
                              {requiredQty} {inv?.unit ?? ""}
                            </TableCell>
                            <TableCell className="text-sm font-mono">
                              {availableQty} {inv?.unit ?? ""}
                            </TableCell>
                            <TableCell className="text-sm font-mono">
                              {shortage > 0 ? (
                                <span className="text-destructive font-semibold">
                                  {shortage} {inv?.unit ?? ""}
                                </span>
                              ) : (
                                <span className="text-success font-semibold">
                                  0
                                </span>
                              )}
                            </TableCell>
                            <TableCell className="text-sm font-mono">
                              ₹{estimatedPrice.toFixed(2)}
                            </TableCell>
                            <TableCell className="text-sm font-mono">
                              {totalEstimatedCost > 0 ? (
                                <span className="text-warning font-semibold">
                                  ₹{totalEstimatedCost.toFixed(2)}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </TableCell>
                            <TableCell>
                              <div className="flex gap-1">
                                {bomEdit && (
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7"
                                    onClick={() => openEditBom(b)}
                                    title="Edit BOM item"
                                    aria-label="Edit BOM item"
                                    data-ocid={`project-detail.bom.edit_button.${i + 1}`}
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </Button>
                                )}
                                {bomDelete && (
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7 text-destructive hover:text-destructive"
                                    title="Delete BOM item"
                                    aria-label="Delete BOM item"
                                    onClick={async () => {
                                      if (!bomDelete) {
                                        alert("Access restricted");
                                        return;
                                      }
                                      const result = await deleteBomItemRemote(
                                        b.id,
                                      );
                                      if (result.status === "unauthenticated") {
                                        toast.error(
                                          "Not signed in to the server - BOM item was not deleted",
                                        );
                                        return;
                                      }
                                      if (
                                        result.status === "denied" ||
                                        result.status === "error"
                                      ) {
                                        toast.error(
                                          result.error ??
                                            "Could not delete BOM item",
                                        );
                                        return;
                                      }
                                      deleteBomItem(b.id);
                                      toast.success("BOM item removed");
                                      await refreshBomRequisitions();
                                    }}
                                    data-ocid={`project-detail.bom.delete_button.${i + 1}`}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </Button>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                      {projBomItems.length === 0 && (
                        <TableRow>
                          <TableCell
                            colSpan={7}
                            className="text-center py-8 text-sm text-muted-foreground"
                            data-ocid="project-detail.bom.empty_state"
                          >
                            No BOM items added yet. Click 'Add Item' to plan
                            materials.
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </div>
              </div>

              {/* Add/Edit BOM Dialog */}
              <Dialog open={bomDialog} onOpenChange={setBomDialog}>
                <DialogContent className="max-w-sm">
                  <DialogHeader>
                    <DialogTitle>
                      {editingBomId ? "Edit BOM Item" : "Add BOM Item"}
                    </DialogTitle>
                  </DialogHeader>
                  <div className="space-y-4 py-2">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Select Material *</Label>
                      <Select
                        value={bomForm.inventoryItemId}
                        onValueChange={(v) =>
                          setBomForm((f) => ({
                            ...f,
                            inventoryItemId: v,
                            requiredQuantity: "",
                          }))
                        }
                      >
                        <SelectTrigger data-ocid="project-detail.bom.select">
                          <SelectValue placeholder="Choose material..." />
                        </SelectTrigger>
                        <SelectContent>
                          {inventoryItems.map((item) => (
                            <SelectItem key={item.id} value={item.id}>
                              {item.name} (Stock: {item.quantityAvailable}{" "}
                              {item.unit})
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {selectedBomItem && (
                        <p className="text-xs text-muted-foreground">
                          Available:{" "}
                          <span className="font-medium text-foreground">
                            {selectedBomItem.quantityAvailable}{" "}
                            {selectedBomItem.unit}
                          </span>
                        </p>
                      )}
                    </div>
                    {pCreateInventory && (
                      <div className="flex justify-end">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 text-xs text-primary"
                          onClick={() => setNewMatDialog(true)}
                          data-ocid="project-detail.bom.add_new_material_button"
                        >
                          <Plus className="w-3 h-3 mr-1" /> Add New Material
                        </Button>
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <Label className="text-xs">Required Quantity *</Label>
                      <Input
                        type="number"
                        min="1"
                        placeholder="0"
                        value={bomForm.requiredQuantity}
                        onChange={(e) =>
                          setBomForm((f) => ({
                            ...f,
                            requiredQuantity: e.target.value,
                          }))
                        }
                        data-ocid="project-detail.bom.input"
                      />
                      {selectedBomItem &&
                        Number(bomForm.requiredQuantity) > 0 && (
                          <p className="text-xs text-muted-foreground">
                            Shortage:{" "}
                            <span
                              className={
                                Number(bomForm.requiredQuantity) >
                                selectedBomItem.quantityAvailable
                                  ? "text-destructive font-semibold"
                                  : "text-success font-semibold"
                              }
                            >
                              {Math.max(
                                0,
                                Number(bomForm.requiredQuantity) -
                                  selectedBomItem.quantityAvailable,
                              )}{" "}
                              {selectedBomItem.unit}
                            </span>
                          </p>
                        )}
                    </div>
                  </div>
                  <DialogFooter>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setBomDialog(false)}
                      data-ocid="project-detail.bom.cancel_button"
                    >
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      onClick={handleSaveBom}
                      data-ocid="project-detail.bom.submit_button"
                    >
                      Save
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>

              {/* Add New Material Sub-Modal */}
              <Dialog open={newMatDialog} onOpenChange={setNewMatDialog}>
                <DialogContent className="max-w-xs">
                  <DialogHeader>
                    <DialogTitle>Add New Material</DialogTitle>
                  </DialogHeader>
                  <div className="space-y-4 py-2">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Material Name *</Label>
                      <Input
                        placeholder="e.g. MS Sheet 3mm"
                        value={newMatForm.name}
                        onChange={(e) =>
                          setNewMatForm((f) => ({ ...f, name: e.target.value }))
                        }
                        data-ocid="project-detail.bom.new_material_name_input"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Unit</Label>
                      <Select
                        value={newMatForm.unit}
                        onValueChange={(v) =>
                          setNewMatForm((f) => ({ ...f, unit: v }))
                        }
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {[
                            "pcs",
                            "kg",
                            "sheets",
                            "meters",
                            "liters",
                            "boxes",
                            "rolls",
                          ].map((u) => (
                            <SelectItem key={u} value={u}>
                              {u}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">
                        Estimated Price (optional)
                      </Label>
                      <Input
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="0.00"
                        value={newMatForm.estimatedPrice}
                        onChange={(e) =>
                          setNewMatForm((f) => ({
                            ...f,
                            estimatedPrice: e.target.value,
                          }))
                        }
                      />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Material will be added to the material list with 0 stock
                      and auto-selected.
                    </p>
                  </div>
                  <DialogFooter>
                    <Button
                      variant="outline"
                      onClick={() => setNewMatDialog(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      onClick={handleAddNewMaterial}
                      data-ocid="project-detail.bom.new_material_save_button"
                    >
                      Add Material
                    </Button>
                  </DialogFooter>
                </DialogContent>
              </Dialog>
            </section>
          )}

          {/* Tab 10 — Items */}
          {activeTab === "items" && (
            <section
              id="section-items"
              className="mt-4 space-y-4 scroll-mt-24"
              data-ocid="project-detail.items.panel"
            >
              <ProjectItemsTab
                projectId={projectId}
                projectItems={projectItems}
                addProjectItem={addProjectItem}
                updateProjectItem={updateProjectItem}
                deleteProjectItem={deleteProjectItem}
                canAdd={pCreate}
                canEditItem={pEdit}
                canDelete={pDelete}
              />
            </section>
          )}

          {/* Profit & Costing Tab */}
          {activeTab === "profit" && (
            <section
              id="section-profit"
              className="mt-4 space-y-4 scroll-mt-24"
              data-ocid="project-detail.profit.panel"
            >
              {(() => {
                const projectCosting = internalCostings.find(
                  (c) => c.projectId === projectId,
                );
                // This project's share of each tax invoice, by line value
                // (lib/invoiceFinancials.ts) — same invoices as the list below.
                // Profitability is measured on revenue EXCLUDING GST (GST is
                // collected for the government, not earned); what the project
                // still owes — GST included — is shown separately below.
                const { totals: money, invoices: projectInvoices } =
                  projectFinancials(commercial.invoices, projectId);
                const totalRevenue = money.taxable;
                const projectMaterialUsages = (materialUsages || []).filter(
                  (u) => u.projectId === projectId,
                );
                const materialCost = projectMaterialUsages.reduce(
                  (sum, usage) => {
                    const item = (inventoryItems || []).find(
                      (i) =>
                        i.id === usage.inventoryItemId ||
                        i.name.trim().toLowerCase() ===
                          (usage.materialName || "").trim().toLowerCase(),
                    );
                    const price = item?.lastPurchasePrice ?? 0;
                    return sum + (usage.quantityUsed || 0) * price;
                  },
                  0,
                );
                const labourCost = projectCosting?.labourCost ?? 0;
                const outsourceCost = projOutsourced.reduce(
                  (sum, o) => sum + (o.processCost || 0),
                  0,
                );
                const transportCost = projectCosting?.transportCost ?? 0;
                const customCostExtra = (
                  projectCosting?.extraCosts || []
                ).reduce((s, c) => s + (Number(c.amount) || 0), 0);
                const pettyExpenseCost = (pettyExpenses || [])
                  .filter(
                    (e) =>
                      e.projectId === projectId &&
                      e.expenseMode === "Company Expense",
                  )
                  .reduce((s, e) => s + (Number(e.amount) || 0), 0);
                const autoCost =
                  materialCost +
                  labourCost +
                  outsourceCost +
                  transportCost +
                  customCostExtra +
                  pettyExpenseCost;
                const manualAdjustments =
                  projectCosting?.manualAdjustments || [];
                const addCostTotal = manualAdjustments
                  .filter((a) => a.type === "Add Cost")
                  .reduce((s, a) => s + (Number(a.amount) || 0), 0);
                const reduceCostTotal = manualAdjustments
                  .filter((a) => a.type === "Reduce Cost")
                  .reduce((s, a) => s + (Number(a.amount) || 0), 0);
                const adjustedCost = autoCost + addCostTotal - reduceCostTotal;
                const profit = totalRevenue - adjustedCost;
                const profitPct =
                  totalRevenue > 0 ? (profit / totalRevenue) * 100 : 0;
                const isProfit = profit >= 0;
                const hasAdjustments = addCostTotal > 0 || reduceCostTotal > 0;
                // allProjectInvoices — hoisted to component scope above (see
                // the comment there); this list is purely for visibility,
                // showing every real invoice that exists for this project
                // (including proforma — projectInvoices above deliberately
                // excludes it, and that exclusion is correct real revenue-
                // recognition logic, left untouched), matching what
                // pages/Invoices.tsx itself would show if filtered to this
                // project.

                return (
                  <div className="space-y-4">
                    {/* Revenue Card */}
                    <Card>
                      <CardHeader className="pb-2">
                        <CardTitle className="text-sm text-muted-foreground uppercase tracking-wide">
                          Total Revenue (excl. GST)
                        </CardTitle>
                      </CardHeader>
                      <CardContent>
                        <p
                          className="text-3xl font-bold text-success"
                          data-ocid="project-detail.profit.revenue"
                        >
                          {fmt(totalRevenue)}
                        </p>
                        <p className="text-xs text-muted-foreground mt-1">
                          From {projectInvoices.length} tax invoice
                          {projectInvoices.length !== 1 ? "s" : ""}
                        </p>
                        {projectInvoices.length > 0 && (
                          <p
                            className="text-xs text-muted-foreground mt-1"
                            data-ocid="project-detail.profit.receivables"
                          >
                            GST {fmt(money.gst)} · Invoiced incl. GST{" "}
                            {fmt(money.gross)} · Received {fmt(money.paid)} ·
                            Outstanding{" "}
                            <span className="text-warning font-medium">
                              {fmt(money.outstanding)}
                            </span>
                          </p>
                        )}
                      </CardContent>
                    </Card>

                    {/* Invoices — real per-invoice visibility (Model 3
                      Workspace comparison adoption). Every field/action
                      beyond status + balance + payment stays owned by
                      pages/Invoices.tsx / pages/Payments.tsx - this never
                      creates or edits an invoice, only pays one. */}
                    <Card>
                      <CardHeader className="pb-2">
                        <div className="flex items-center justify-between">
                          <CardTitle className="text-sm text-muted-foreground uppercase tracking-wide">
                            Invoices
                          </CardTitle>
                          {onViewInvoices && allProjectInvoices.length > 0 && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-6 text-xs px-2"
                              onClick={onViewInvoices}
                              data-ocid="project-detail.invoices.view_all"
                            >
                              View all in Invoices →
                            </Button>
                          )}
                        </div>
                      </CardHeader>
                      <CardContent className="space-y-2">
                        {allProjectInvoices.length === 0 ? (
                          <p className="text-xs text-muted-foreground">
                            No invoices raised for this project yet.
                          </p>
                        ) : (
                          allProjectInvoices.map((inv) => {
                            const balance =
                              (inv.totalAmount ?? 0) - (inv.paidAmount ?? 0);
                            // Set only when the invoice is split between projects.
                            const share =
                              isTaxInvoice(inv) &&
                              projectShare(inv, projectId)?.gross !==
                                (inv.totalAmount ?? 0)
                                ? projectShare(inv, projectId)
                                : undefined;
                            return (
                              <div
                                key={inv.id}
                                className={cn(
                                  "rounded-md border border-border p-2.5",
                                  onViewInvoice &&
                                    "cursor-pointer hover:bg-muted/40",
                                )}
                                role={onViewInvoice ? "button" : undefined}
                                tabIndex={onViewInvoice ? 0 : undefined}
                                onClick={
                                  onViewInvoice
                                    ? () => onViewInvoice(inv.id)
                                    : undefined
                                }
                                onKeyDown={
                                  onViewInvoice
                                    ? (e) => {
                                        if (
                                          e.key === "Enter" ||
                                          e.key === " "
                                        ) {
                                          e.preventDefault();
                                          onViewInvoice(inv.id);
                                        }
                                      }
                                    : undefined
                                }
                                data-ocid={`project-detail.invoices.item.${inv.id}`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div>
                                    <p className="text-sm font-medium font-mono">
                                      {inv.invoiceNumber || inv.invNo}
                                      {inv.invoiceType === "proforma" && (
                                        <span className="ml-1.5 text-[10px] font-sans text-muted-foreground">
                                          Proforma
                                        </span>
                                      )}
                                    </p>
                                    <p className="text-[11px] text-muted-foreground">
                                      Due {inv.dueDate || "—"}
                                    </p>
                                    {invoiceReferenceSummary(inv) && (
                                      <p className="text-[11px] text-muted-foreground">
                                        {invoiceReferenceSummary(inv)}
                                      </p>
                                    )}
                                  </div>
                                  <StatusBadge status={inv.status} />
                                </div>
                                {share && (
                                  <p
                                    className="text-[11px] text-muted-foreground mt-1"
                                    data-ocid={`project-detail.invoices.share.${inv.id}`}
                                  >
                                    This project's share (by line value):{" "}
                                    <span className="font-medium text-foreground">
                                      {fmt(share.gross)}
                                    </span>{" "}
                                    = {fmt(share.taxable)} + {fmt(share.gst)}{" "}
                                    GST — paid {fmt(share.paid)}, outstanding{" "}
                                    <span className="text-warning font-medium">
                                      {fmt(share.outstanding)}
                                    </span>
                                  </p>
                                )}
                                <p className="text-xs text-muted-foreground mt-1.5">
                                  {share && "Whole invoice: "}
                                  {fmt(inv.paidAmount ?? 0)} paid of{" "}
                                  {fmt(inv.totalAmount ?? 0)}
                                  {balance > 0 && (
                                    <>
                                      {" "}
                                      — balance{" "}
                                      <span className="text-warning font-medium">
                                        {fmt(balance)}
                                      </span>
                                    </>
                                  )}
                                </p>
                                {balance > 0 && pCreatePayment && (
                                  <div className="flex gap-2 mt-2">
                                    <Input
                                      type="number"
                                      min={0}
                                      placeholder="Amount"
                                      className="h-7 text-xs"
                                      value={payAmountByInvoiceId[inv.id] ?? ""}
                                      onChange={(e) =>
                                        setPayAmountByInvoiceId((p) => ({
                                          ...p,
                                          [inv.id]: e.target.value,
                                        }))
                                      }
                                      data-ocid={`project-detail.invoices.pay_amount.${inv.id}`}
                                    />
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="h-7 text-xs shrink-0"
                                      disabled={payingInvoiceId === inv.id}
                                      onClick={() =>
                                        handleRecordPaymentInline(inv)
                                      }
                                      data-ocid={`project-detail.invoices.record_payment.${inv.id}`}
                                    >
                                      Record Payment
                                    </Button>
                                  </div>
                                )}
                              </div>
                            );
                          })
                        )}
                      </CardContent>
                    </Card>

                    {/* Quotations / Job Cards / Purchase Orders — remaining
                      Phase 2 cross-module links (Master ERP Architecture).
                      Compact lists, same click-through row pattern as
                      Invoices above; each module still fully owns its own
                      create/edit/delete UI in its own page. */}
                    {(() => {
                      const projQuotations = commercial.quotations;
                      const projJobCards = jobCards.filter(
                        (jc) => jc.projectId === projectId,
                      );
                      const projPOs = commercial.customerPOs;
                      return (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <Card>
                            <CardHeader className="pb-2">
                              <CardTitle className="text-sm text-muted-foreground uppercase tracking-wide">
                                Quotations
                              </CardTitle>
                            </CardHeader>
                            <CardContent className="space-y-1.5">
                              {projQuotations.length === 0 ? (
                                <p className="text-xs text-muted-foreground">
                                  No quotations for this project.
                                </p>
                              ) : (
                                projQuotations.map((q) => (
                                  <div
                                    key={q.id}
                                    className={cn(
                                      "rounded-md border border-border p-2 text-xs",
                                      onViewQuotation &&
                                        "cursor-pointer hover:bg-muted/40",
                                    )}
                                    role={
                                      onViewQuotation ? "button" : undefined
                                    }
                                    tabIndex={onViewQuotation ? 0 : undefined}
                                    onClick={
                                      onViewQuotation
                                        ? () => onViewQuotation(q.id)
                                        : undefined
                                    }
                                    onKeyDown={
                                      onViewQuotation
                                        ? (e) => {
                                            if (
                                              e.key === "Enter" ||
                                              e.key === " "
                                            ) {
                                              e.preventDefault();
                                              onViewQuotation(q.id);
                                            }
                                          }
                                        : undefined
                                    }
                                    data-ocid={`project-detail.quotations.item.${q.id}`}
                                  >
                                    <p className="font-mono font-medium">
                                      {q.qtNo}
                                    </p>
                                    <p className="text-muted-foreground">
                                      {fmt(q.totalAmount)} · {q.status}
                                    </p>
                                  </div>
                                ))
                              )}
                            </CardContent>
                          </Card>
                          <Card>
                            <CardHeader className="pb-2">
                              <CardTitle className="text-sm text-muted-foreground uppercase tracking-wide">
                                Job Cards
                              </CardTitle>
                            </CardHeader>
                            <CardContent className="space-y-1.5">
                              {projJobCards.length === 0 ? (
                                <p className="text-xs text-muted-foreground">
                                  No job cards for this project.
                                </p>
                              ) : (
                                projJobCards.map((jc) => (
                                  <div
                                    key={jc.id}
                                    className={cn(
                                      "rounded-md border border-border p-2 text-xs",
                                      onViewJobCard &&
                                        "cursor-pointer hover:bg-muted/40",
                                    )}
                                    role={onViewJobCard ? "button" : undefined}
                                    tabIndex={onViewJobCard ? 0 : undefined}
                                    onClick={
                                      onViewJobCard
                                        ? () => onViewJobCard(jc.id)
                                        : undefined
                                    }
                                    onKeyDown={
                                      onViewJobCard
                                        ? (e) => {
                                            if (
                                              e.key === "Enter" ||
                                              e.key === " "
                                            ) {
                                              e.preventDefault();
                                              onViewJobCard(jc.id);
                                            }
                                          }
                                        : undefined
                                    }
                                    data-ocid={`project-detail.job-cards.item.${jc.id}`}
                                  >
                                    <p className="font-mono font-medium">
                                      {jc.jobNo}
                                    </p>
                                    <p className="text-muted-foreground">
                                      {jc.employeeName} · {jc.status}
                                    </p>
                                  </div>
                                ))
                              )}
                            </CardContent>
                          </Card>
                          <Card>
                            <CardHeader className="pb-2">
                              <CardTitle className="text-sm text-muted-foreground uppercase tracking-wide">
                                Purchase Orders
                              </CardTitle>
                            </CardHeader>
                            <CardContent className="space-y-1.5">
                              {projPOs.length === 0 ? (
                                <p className="text-xs text-muted-foreground">
                                  No purchase orders linked to this project.
                                </p>
                              ) : (
                                projPOs.map((po) => (
                                  <div
                                    key={po.id}
                                    className={cn(
                                      "rounded-md border border-border p-2 text-xs",
                                      onViewPurchaseOrder &&
                                        "cursor-pointer hover:bg-muted/40",
                                    )}
                                    role={
                                      onViewPurchaseOrder ? "button" : undefined
                                    }
                                    tabIndex={
                                      onViewPurchaseOrder ? 0 : undefined
                                    }
                                    onClick={
                                      onViewPurchaseOrder
                                        ? () => onViewPurchaseOrder(po.id)
                                        : undefined
                                    }
                                    onKeyDown={
                                      onViewPurchaseOrder
                                        ? (e) => {
                                            if (
                                              e.key === "Enter" ||
                                              e.key === " "
                                            ) {
                                              e.preventDefault();
                                              onViewPurchaseOrder(po.id);
                                            }
                                          }
                                        : undefined
                                    }
                                    data-ocid={`project-detail.purchase-orders.item.${po.id}`}
                                  >
                                    <p className="font-mono font-medium">
                                      {po.poNumber}
                                    </p>
                                    <RecordNotesButton
                                      type="customer_po"
                                      id={po.id}
                                      projectIds={[project.id]}
                                    />
                                    <p className="text-muted-foreground">
                                      {po.status}
                                      {po.poDate ? ` · ${po.poDate}` : ""}
                                      {po.quotationId ? "" : " · no quotation"}
                                    </p>
                                  </div>
                                ))
                              )}
                            </CardContent>
                          </Card>
                        </div>
                      );
                    })()}

                    {/* Cost Breakdown */}
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
                        Cost Breakdown
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <Card>
                          <CardContent className="pt-4">
                            <p className="text-xs text-muted-foreground uppercase tracking-wide">
                              Material Cost
                            </p>
                            <p className="text-xl font-bold mt-1">
                              {fmt(materialCost)}
                            </p>
                            <p className="text-[10px] text-muted-foreground mt-0.5">
                              Based on material usage × last purchase price
                            </p>
                          </CardContent>
                        </Card>
                        <Card>
                          <CardContent className="pt-4">
                            <p className="text-xs text-muted-foreground uppercase tracking-wide">
                              Labour Cost
                            </p>
                            <p className="text-xl font-bold mt-1">
                              {fmt(labourCost)}
                            </p>
                            {labourCost === 0 && (
                              <p className="text-[10px] text-warning mt-0.5">
                                Enter in Internal Costing tab
                              </p>
                            )}
                          </CardContent>
                        </Card>
                        <Card>
                          <CardContent className="pt-4">
                            <p className="text-xs text-muted-foreground uppercase tracking-wide">
                              Outsource Cost
                            </p>
                            <p className="text-xl font-bold mt-1">
                              {fmt(outsourceCost)}
                            </p>
                            <p className="text-[10px] text-muted-foreground mt-0.5">
                              From {projOutsourced.length} outsourced work
                              entries
                            </p>
                          </CardContent>
                        </Card>
                        <Card>
                          <CardContent className="pt-4">
                            <p className="text-xs text-muted-foreground uppercase tracking-wide">
                              Transport Cost
                            </p>
                            <p className="text-xl font-bold mt-1">
                              {fmt(transportCost)}
                            </p>
                            {transportCost === 0 && (
                              <p className="text-[10px] text-warning mt-0.5">
                                Enter in Internal Costing tab
                              </p>
                            )}
                          </CardContent>
                        </Card>
                        {customCostExtra > 0 && (
                          <Card>
                            <CardContent className="pt-4">
                              <p className="text-xs text-muted-foreground uppercase tracking-wide">
                                Custom Costs
                              </p>
                              <p className="text-xl font-bold mt-1">
                                {fmt(customCostExtra)}
                              </p>
                              <p className="text-[10px] text-muted-foreground mt-0.5">
                                From {(projectCosting?.extraCosts || []).length}{" "}
                                custom entries
                              </p>
                            </CardContent>
                          </Card>
                        )}
                        {pettyExpenseCost > 0 && (
                          <Card>
                            <CardContent className="pt-4">
                              <p className="text-xs text-muted-foreground uppercase tracking-wide">
                                Petty Expenses
                              </p>
                              <p className="text-xl font-bold mt-1">
                                {fmt(pettyExpenseCost)}
                              </p>
                              <p className="text-[10px] text-muted-foreground mt-0.5">
                                Company expenses for this project
                              </p>
                            </CardContent>
                          </Card>
                        )}
                      </div>
                    </div>

                    {/* Manual Adjustments Section */}
                    <Card>
                      <CardHeader className="pb-2">
                        <div className="flex items-center justify-between">
                          <CardTitle className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                            Manual Adjustments
                          </CardTitle>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setShowAdjForm((f) => !f)}
                            data-ocid="project-detail.profit.open_modal_button"
                          >
                            <Plus className="w-3.5 h-3.5 mr-1" /> Add Adjustment
                          </Button>
                        </div>
                      </CardHeader>
                      <CardContent className="space-y-3">
                        {showAdjForm && (
                          <div className="flex flex-wrap gap-2 p-3 bg-muted/30 rounded-md items-end">
                            <div className="flex-1 min-w-[140px] space-y-1">
                              <Label className="text-xs">Name</Label>
                              <Input
                                placeholder="Adjustment name"
                                value={adjForm.name}
                                onChange={(e) =>
                                  setAdjForm((f) => ({
                                    ...f,
                                    name: e.target.value,
                                  }))
                                }
                                className="h-8"
                                data-ocid="project-detail.profit.input"
                              />
                            </div>
                            <div className="w-28 space-y-1">
                              <Label className="text-xs">Amount (₹)</Label>
                              <Input
                                type="number"
                                min={0}
                                placeholder="0"
                                value={adjForm.amount}
                                onChange={(e) =>
                                  setAdjForm((f) => ({
                                    ...f,
                                    amount: e.target.value,
                                  }))
                                }
                                className="h-8"
                              />
                            </div>
                            <div className="w-36 space-y-1">
                              <Label className="text-xs">Type</Label>
                              <Select
                                value={adjForm.type}
                                onValueChange={(v) =>
                                  setAdjForm((f) => ({
                                    ...f,
                                    type: v as "Add Cost" | "Reduce Cost",
                                  }))
                                }
                              >
                                <SelectTrigger
                                  className="h-8"
                                  data-ocid="project-detail.profit.select"
                                >
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="Add Cost">
                                    Add Cost
                                  </SelectItem>
                                  <SelectItem value="Reduce Cost">
                                    Reduce Cost
                                  </SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                            <Button
                              size="sm"
                              className="h-8"
                              data-ocid="project-detail.profit.submit_button"
                              onClick={() => {
                                if (
                                  !adjForm.name.trim() ||
                                  !adjForm.amount ||
                                  Number(adjForm.amount) <= 0
                                ) {
                                  toast.error(
                                    "Name and a positive amount are required.",
                                  );
                                  return;
                                }
                                const newAdj: ManualAdjustment = {
                                  id: crypto.randomUUID(),
                                  name: adjForm.name.trim(),
                                  amount: Number(adjForm.amount),
                                  type: adjForm.type,
                                };
                                const existing = internalCostings.find(
                                  (c) => c.projectId === projectId,
                                );
                                const updated = {
                                  ...(existing ?? {
                                    id: `ic-${Date.now()}`,
                                    projectId,
                                    rawMaterialCost: 0,
                                    cncCost: 0,
                                    hardwareCost: 0,
                                    powderCoatingCost: 0,
                                    assemblyCost: 0,
                                    packingCost: 0,
                                  }),
                                  manualAdjustments: [
                                    ...(existing?.manualAdjustments || []),
                                    newAdj,
                                  ],
                                };
                                upsertInternalCosting(updated);
                                setAdjForm({
                                  name: "",
                                  amount: "",
                                  type: "Add Cost",
                                });
                                setShowAdjForm(false);
                                toast.success("Adjustment added.");
                              }}
                            >
                              Save
                            </Button>
                          </div>
                        )}
                        {manualAdjustments.length === 0 ? (
                          <p
                            className="text-xs text-muted-foreground text-center py-2"
                            data-ocid="project-detail.profit.empty_state"
                          >
                            No adjustments yet.
                          </p>
                        ) : (
                          <table className="w-full text-sm">
                            <thead>
                              <tr className="text-xs text-muted-foreground border-b">
                                <th className="text-left pb-1">Name</th>
                                <th className="text-right pb-1">Amount</th>
                                <th className="text-center pb-1">Type</th>
                                <th className="w-8 pb-1" />
                              </tr>
                            </thead>
                            <tbody>
                              {manualAdjustments.map((adj, adjIdx) => (
                                <tr
                                  key={adj.id}
                                  className="border-b border-border/50 last:border-0"
                                  data-ocid={`project-detail.profit.item.${adjIdx + 1}`}
                                >
                                  <td className="py-1.5">{adj.name}</td>
                                  <td className="py-1.5 text-right font-medium">
                                    {fmt(adj.amount)}
                                  </td>
                                  <td className="py-1.5 text-center">
                                    <span
                                      className={`text-xs px-2 py-0.5 rounded-full font-medium ${adj.type === "Add Cost" ? "bg-destructive/10 text-destructive" : "bg-success/10 text-success"}`}
                                    >
                                      {adj.type}
                                    </span>
                                  </td>
                                  <td className="py-1.5 text-right">
                                    <button
                                      type="button"
                                      data-ocid={`project-detail.profit.delete_button.${adjIdx + 1}`}
                                      onClick={() => {
                                        const existing = internalCostings.find(
                                          (c) => c.projectId === projectId,
                                        );
                                        if (!existing) return;
                                        upsertInternalCosting({
                                          ...existing,
                                          manualAdjustments: (
                                            existing.manualAdjustments || []
                                          ).filter((a) => a.id !== adj.id),
                                        });
                                        toast.success("Adjustment removed.");
                                      }}
                                      className="text-destructive hover:text-destructive/80"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                        {manualAdjustments.length > 0 && (
                          <div className="flex justify-between text-xs pt-1 border-t">
                            <span className="text-success">
                              Reduce Cost: -{fmt(reduceCostTotal)}
                            </span>
                            <span className="text-destructive">
                              Add Cost: +{fmt(addCostTotal)}
                            </span>
                            <span className="font-semibold">
                              Net: {addCostTotal >= reduceCostTotal ? "+" : ""}
                              {fmt(addCostTotal - reduceCostTotal)}
                            </span>
                          </div>
                        )}
                      </CardContent>
                    </Card>

                    {/* Summary */}
                    <Card className="border-2">
                      <CardContent className="pt-4 space-y-3">
                        <div className="flex items-center justify-between py-2 border-b border-border">
                          <span className="text-sm text-muted-foreground">
                            Auto Cost
                          </span>
                          <span className="text-lg font-bold">
                            {fmt(autoCost)}
                          </span>
                        </div>
                        {hasAdjustments && (
                          <>
                            <div className="flex items-center justify-between py-1 text-sm">
                              <span className="text-muted-foreground">
                                + Adjustments (Add)
                              </span>
                              <span className="text-destructive">
                                +{fmt(addCostTotal)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between py-1 text-sm border-b">
                              <span className="text-muted-foreground">
                                - Adjustments (Reduce)
                              </span>
                              <span className="text-success">
                                -{fmt(reduceCostTotal)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between py-1 text-sm border-b">
                              <span className="font-medium">Adjusted Cost</span>
                              <span
                                className="font-bold"
                                data-ocid="project-detail.profit.total_cost"
                              >
                                {fmt(adjustedCost)}
                              </span>
                            </div>
                          </>
                        )}
                        {!hasAdjustments && (
                          <div className="flex items-center justify-between py-2 border-b border-border">
                            <span className="text-sm text-muted-foreground">
                              Total Cost
                            </span>
                            <span
                              className="text-lg font-bold"
                              data-ocid="project-detail.profit.total_cost"
                            >
                              {fmt(adjustedCost)}
                            </span>
                          </div>
                        )}
                        <div className="flex items-center justify-between py-2">
                          <span className="text-sm font-semibold">
                            {isProfit ? "Profit" : "Loss"}
                          </span>
                          <span
                            className={`text-2xl font-bold ${isProfit ? "text-success" : "text-destructive"}`}
                            data-ocid="project-detail.profit.profit_value"
                          >
                            {isProfit ? "+" : "-"}
                            {fmt(Math.abs(profit))}
                          </span>
                        </div>
                        <div className="flex items-center justify-between py-2 bg-muted/30 rounded-md px-3">
                          <span className="text-sm text-muted-foreground">
                            Profit %
                          </span>
                          <span
                            className={`text-xl font-bold ${isProfit ? "text-success" : "text-destructive"}`}
                            data-ocid="project-detail.profit.profit_pct"
                          >
                            {totalRevenue > 0
                              ? `${profitPct.toFixed(1)}%`
                              : "N/A"}
                          </span>
                        </div>
                        {totalRevenue === 0 && (
                          <p className="text-xs text-muted-foreground text-center py-1">
                            No invoices raised yet — revenue will appear once
                            tax invoices are created.
                          </p>
                        )}
                      </CardContent>
                    </Card>
                  </div>
                );
              })()}
            </section>
          )}

          {/* Timeline Tab */}
          {activeTab === "timeline" && (
            <section id="section-timeline" className="mt-4 scroll-mt-24">
              <div className="mb-4">
                <ProjectTimelineCard projectId={project.id} />
              </div>
              {(() => {
                const activities = [...(project.activityLog || [])].sort(
                  (a, b) => b.timestamp - a.timestamp,
                );
                const ACTIVITY_ICONS: Record<string, string> = {
                  project_created: "🗂",
                  quotation_created: "📋",
                  quotation_approved: "✅",
                  po_received: "📦",
                  production_started: "⚙️",
                  production_stage_update: "🔄",
                  material_purchased: "🛒",
                  material_requisition: "📝",
                  qc_passed: "✔️",
                  qc_failed: "❌",
                  dispatch: "🚛",
                  invoice_generated: "🧾",
                  payment_received: "💰",
                  machine_breakdown: "⚠️",
                  report_exported: "📊",
                  deadline_updated: "📅",
                  note: "💬",
                  // Project Timeline manual event types.
                  sample_requested: "🧪",
                  sample_submitted: "📤",
                  customer_feedback: "💭",
                  sample_revised: "🔁",
                  sample_approved: "👍",
                  production_milestone: "🏁",
                  production_completed: "🏆",
                };
                return (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="text-sm font-semibold">
                          Project Timeline
                        </h2>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {activities.length} event
                          {activities.length !== 1 ? "s" : ""} recorded
                        </p>
                      </div>
                      {pEdit && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEventForm({
                              type: "",
                              title: "",
                              description: "",
                              eventDate: todayLocalYMD(),
                            });
                            setCreatedEventId(null);
                            setAddEventDialog(true);
                          }}
                          data-ocid="project.timeline.add_event_button"
                        >
                          + Add Timeline Event
                        </Button>
                      )}
                    </div>
                    {activities.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-16 text-center border rounded-lg bg-muted/20">
                        <span className="text-3xl mb-3">📋</span>
                        <p className="text-sm font-medium text-muted-foreground">
                          No activity recorded yet.
                        </p>
                        <p className="text-xs text-muted-foreground mt-1">
                          Activity is logged automatically as the project
                          progresses.
                        </p>
                      </div>
                    ) : (
                      <div className="relative">
                        <div className="absolute left-4 top-0 bottom-0 w-0.5 bg-border" />
                        <div className="space-y-0">
                          {activities.map((act) => {
                            // Backward compatibility (audit §8): old
                            // entries have no metadata.title — the
                            // existing `description` (their only line of
                            // content) already IS the title-equivalent,
                            // so it's reused as the display title rather
                            // than inventing a second, empty line.
                            const metaTitle = act.metadata?.title;
                            const title =
                              metaTitle != null
                                ? String(metaTitle)
                                : act.description;
                            const showDescriptionLine =
                              metaTitle != null &&
                              act.description &&
                              act.description !== title;
                            const eventDateDisplay = formatEventDate(
                              act.metadata?.eventDate != null
                                ? String(act.metadata.eventDate)
                                : undefined,
                            );
                            // Timeline photo attachments — only mount the
                            // gallery when this activity actually has
                            // asset_photos rows. AssetPhotoGallery's own
                            // empty-state text ("No photos yet.") isn't
                            // gated by canEdit, so an unconditional render
                            // here would leak that line onto every
                            // photo-less card (old AND new) — checking
                            // the count first keeps photo-less entries
                            // rendering exactly as before.
                            const eventPhotoCount = assetPhotos.filter(
                              (p) =>
                                p.ownerType === "timeline_event" &&
                                p.ownerId === act.id,
                            ).length;
                            return (
                              <div
                                key={act.id}
                                className="relative flex gap-4 pb-4"
                              >
                                <div className="relative z-10 flex items-center justify-center w-8 h-8 rounded-full bg-card border-2 border-border text-sm shrink-0">
                                  {ACTIVITY_ICONS[act.type] ?? "•"}
                                </div>
                                <div className="flex-1 min-w-0 bg-card border rounded-lg px-3 py-2.5 space-y-1">
                                  <Badge
                                    variant="outline"
                                    className="text-[9px] font-semibold uppercase tracking-wide"
                                  >
                                    {activityTypeLabel(act.type)}
                                  </Badge>
                                  <p className="text-xs font-medium">{title}</p>
                                  {showDescriptionLine && (
                                    <p className="text-[11px] text-muted-foreground">
                                      {act.description}
                                    </p>
                                  )}
                                  <div className="flex items-center gap-2 flex-wrap pt-0.5">
                                    <span className="text-[11px] text-muted-foreground">
                                      {eventDateDisplay ??
                                        new Date(
                                          act.timestamp,
                                        ).toLocaleDateString("en-IN", {
                                          day: "numeric",
                                          month: "short",
                                          year: "numeric",
                                          hour: "2-digit",
                                          minute: "2-digit",
                                        })}
                                    </span>
                                    {act.performedBy && (
                                      <span className="text-[11px] text-muted-foreground">
                                        · By: {act.performedBy}
                                      </span>
                                    )}
                                  </div>
                                  {eventPhotoCount > 0 && (
                                    <div className="pt-1">
                                      <AssetPhotoGallery
                                        ownerType="timeline_event"
                                        ownerId={act.id}
                                        canEdit={false}
                                        data-ocid="project.timeline.card_photos"
                                      />
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                          {/* Project creation as last item */}
                          <div className="relative flex gap-4 pb-4">
                            <div className="relative z-10 flex items-center justify-center w-8 h-8 rounded-full bg-info/10 border-2 border-info/30 text-sm shrink-0">
                              🗂
                            </div>
                            <div className="flex-1 min-w-0 bg-info/10 border border-info/30 rounded-lg px-3 py-2.5">
                              <p className="text-xs font-medium text-info">
                                Project created — {project.projectNo}
                              </p>
                              <p className="text-[11px] text-info/80 mt-1">
                                {new Date(project.createdAt).toLocaleDateString(
                                  "en-IN",
                                  {
                                    day: "numeric",
                                    month: "short",
                                    year: "numeric",
                                  },
                                )}
                              </p>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </section>
          )}
        </div>
      </div>

      {/* Add Timeline Event Dialog — replaces the old window.prompt()
        "+ Add Note". Writes through the same addProjectActivity() ->
        add_project_activity() RPC as before; title/eventDate/source are
        carried in the RPC's own existing p_metadata parameter (see
        handleAddTimelineEvent) — no new table, no migration.
        Two phases: the create form, then — once the event is durably
        saved and its own server-generated id is known — a "Photos" step
        reusing AssetPhotoGallery unmodified (ownerType="timeline_event",
        ownerId=that id). A photo can never be uploaded before the event
        exists, since Phase 2 only renders once createdEventId is set. */}
      <Dialog
        open={addEventDialog}
        onOpenChange={(open) => {
          setAddEventDialog(open);
          if (!open) setCreatedEventId(null);
        }}
      >
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          {createdEventId ? (
            <>
              <DialogHeader>
                <DialogTitle>Timeline Event Created</DialogTitle>
              </DialogHeader>
              <div className="space-y-3 py-2">
                <div className="rounded-lg border bg-muted/30 px-3 py-2.5 space-y-1">
                  <Badge
                    variant="outline"
                    className="text-[9px] font-semibold uppercase tracking-wide"
                  >
                    {activityTypeLabel(eventForm.type)}
                  </Badge>
                  <p className="text-xs font-medium">{eventForm.title}</p>
                  {eventForm.description &&
                    eventForm.description !== eventForm.title && (
                      <p className="text-[11px] text-muted-foreground">
                        {eventForm.description}
                      </p>
                    )}
                  <p className="text-[11px] text-muted-foreground">
                    Date: {formatEventDate(eventForm.eventDate)} · Recorded by:{" "}
                    {currentUser?.username ?? "—"}
                  </p>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Photos</Label>
                  <AssetPhotoGallery
                    ownerType="timeline_event"
                    ownerId={createdEventId}
                    canEdit={pEdit}
                    data-ocid="project.timeline.form.photos"
                  />
                </div>
              </div>
              <DialogFooter>
                <Button
                  size="sm"
                  onClick={() => {
                    setAddEventDialog(false);
                    setCreatedEventId(null);
                  }}
                  data-ocid="project.timeline.form.done"
                >
                  Done
                </Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>Add Timeline Event</DialogTitle>
              </DialogHeader>
              <div className="space-y-3 py-2">
                <div className="space-y-1">
                  <Label className="text-xs">Event Type *</Label>
                  <SearchableSelect
                    value={eventForm.type}
                    onChange={(v) => setEventForm((f) => ({ ...f, type: v }))}
                    options={TIMELINE_EVENT_TYPE_OPTIONS.map((o) => ({
                      value: o.value,
                      label: o.label,
                      searchText: o.label,
                    }))}
                    placeholder="Select an event type"
                    searchPlaceholder="Search, or type a custom type…"
                    creatable
                    createLabel={(text) =>
                      `Use "${text}" as a custom event type`
                    }
                    className="w-full text-sm"
                    data-ocid="project.timeline.form.type"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Title *</Label>
                  <Input
                    value={eventForm.title}
                    onChange={(e) =>
                      setEventForm((f) => ({ ...f, title: e.target.value }))
                    }
                    placeholder="e.g. Sample Submitted to Customer"
                    data-ocid="project.timeline.form.title"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Description</Label>
                  <Textarea
                    rows={3}
                    value={eventForm.description}
                    onChange={(e) =>
                      setEventForm((f) => ({
                        ...f,
                        description: e.target.value,
                      }))
                    }
                    placeholder="Optional details about this event"
                    data-ocid="project.timeline.form.description"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Date *</Label>
                  <Input
                    type="date"
                    value={eventForm.eventDate}
                    onChange={(e) =>
                      setEventForm((f) => ({
                        ...f,
                        eventDate: e.target.value,
                      }))
                    }
                    data-ocid="project.timeline.form.date"
                  />
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Recorded by: {currentUser?.username ?? "—"}
                </p>
              </div>
              <DialogFooter>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setAddEventDialog(false)}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={isSavingEvent}
                  onClick={handleAddTimelineEvent}
                  data-ocid="project.timeline.form.submit"
                >
                  {isSavingEvent ? "Saving..." : "Add Event"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Repeat Order Dialog */}
      <Dialog open={repeatDialog} onOpenChange={setRepeatDialog}>
        <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create Repeat Order</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="rounded-lg bg-muted p-3 text-sm">
              <p className="text-xs text-muted-foreground">Source Project</p>
              <p className="font-semibold">{project?.projectName}</p>
              <p className="text-xs text-muted-foreground font-mono">
                {project?.projectNo}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label>Internal Name (for ERP tracking)</Label>
              <Input
                value={repeatForm.newName}
                onChange={(e) =>
                  setRepeatForm((f) => ({ ...f, newName: e.target.value }))
                }
                placeholder="e.g. MS Enclosure Set - ORD-002"
              />
              <p className="text-[11px] text-muted-foreground">
                This is the internal tracking name. Customers will see{" "}
                <strong>
                  {project ? getCustomerVisibleName(project) : ""}
                </strong>{" "}
                on all documents.
              </p>
            </div>
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Copy from source
              </p>
              {(
                [
                  ["copyDesignFiles", "Design Files"],
                  ["copyBOM", "BOM (Bill of Materials)"],
                  ["copyCosting", "Internal Costing Structure"],
                  ["copyStages", "Production Stages (progress reset)"],
                  ["copyQC", "QC Structure"],
                  ["copyNotes", "Notes"],
                ] as [keyof typeof repeatForm, string][]
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex items-center gap-2 cursor-pointer select-none"
                >
                  <input
                    type="checkbox"
                    checked={repeatForm[key] as boolean}
                    onChange={(e) =>
                      setRepeatForm((f) => ({ ...f, [key]: e.target.checked }))
                    }
                    className="w-4 h-4 rounded"
                  />
                  <span className="text-sm">{label}</span>
                </label>
              ))}
            </div>
            <div className="rounded-lg bg-warning/15 border border-warning/30 p-3 text-xs text-warning space-y-0.5">
              <p className="font-semibold">
                The following will always be reset:
              </p>
              <p>
                Production progress, QC results, invoices, payments, dispatch,
                usage logs
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setRepeatDialog(false)}
            >
              Cancel
            </Button>
            <Button type="button" onClick={handleCreateRepeatOrder}>
              Create Repeat Order
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* WIP Move Qty Dialog */}
      <Dialog open={moveQtyDialog} onOpenChange={setMoveQtyDialog}>
        <DialogContent className="max-w-sm max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Move Quantity Between Stages</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>From Stage</Label>
                <Select
                  value={moveForm.fromStage}
                  onValueChange={(v) =>
                    setMoveForm((f) => ({ ...f, fromStage: v }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select..." />
                  </SelectTrigger>
                  <SelectContent>
                    {(existingProduction?.stages || []).map((s) => (
                      <SelectItem key={s.stageName} value={s.stageName}>
                        {s.stageName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>To Stage</Label>
                <Select
                  value={moveForm.toStage}
                  onValueChange={(v) =>
                    setMoveForm((f) => ({ ...f, toStage: v }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select..." />
                  </SelectTrigger>
                  <SelectContent>
                    {(existingProduction?.stages || [])
                      .filter((s) => s.stageName !== moveForm.fromStage)
                      .map((s) => (
                        <SelectItem key={s.stageName} value={s.stageName}>
                          {s.stageName}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Quantity *</Label>
              <Input
                type="number"
                min={1}
                value={moveForm.qty || ""}
                onChange={(e) =>
                  setMoveForm((f) => ({ ...f, qty: Number(e.target.value) }))
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label>Notes</Label>
              <Textarea
                rows={2}
                value={moveForm.notes}
                onChange={(e) =>
                  setMoveForm((f) => ({ ...f, notes: e.target.value }))
                }
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setMoveQtyDialog(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => {
                if (!moveForm.fromStage || !moveForm.toStage) {
                  toast.error("Select both stages");
                  return;
                }
                if (moveForm.qty <= 0) {
                  toast.error("Enter valid quantity");
                  return;
                }
                if (!project) return;
                addProductionMovement({
                  id: crypto.randomUUID(),
                  projectId: project.id,
                  fromStage: moveForm.fromStage,
                  toStage: moveForm.toStage,
                  qty: moveForm.qty,
                  movementDate: todayIST(),
                  notes: moveForm.notes || undefined,
                  createdBy: currentUser?.username ?? "system",
                  createdAt: Date.now(),
                });
                toast.success(
                  `Moved ${moveForm.qty} units from ${moveForm.fromStage} → ${moveForm.toStage}`,
                );
                setMoveQtyDialog(false);
              }}
            >
              Move Qty
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDeleteDialog
        open={!!deleteDrawingTarget}
        onOpenChange={(o) => !o && setDeleteDrawingTarget(null)}
        title="Delete drawing?"
        description={`"${deleteDrawingTarget?.fileName}" and all its saved views will be permanently deleted.`}
        onConfirm={handleConfirmDrawingDelete}
      />
      <ConfirmDeleteDialog
        open={!!deleteOutsourcedTarget}
        onOpenChange={(o) => !o && setDeleteOutsourcedTarget(null)}
        title="Delete outsourced work entry?"
        description="This outsourced work record will be permanently deleted."
        onConfirm={handleConfirmDeleteOutsourced}
      />
      <ConfirmDeleteDialog
        open={!!deletePurchaseTarget}
        onOpenChange={(o) => !o && setDeletePurchaseTarget(null)}
        title="Delete purchase record?"
        description="This material purchase record will be permanently deleted."
        onConfirm={async () => {
          if (deletePurchaseTarget) {
            const existing = materialPurchases.find(
              (x) => x.id === deletePurchaseTarget,
            );
            if (!existing?.inventoryItemId) {
              toast.error(
                "This purchase has no linked inventory item — cannot delete.",
              );
              setDeletePurchaseTarget(null);
              return;
            }
            const result = await deleteInventoryPurchaseRemote(
              deletePurchaseTarget,
              existing.inventoryItemId,
            );
            if (result.status === "unauthenticated") {
              toast.error(
                "Not signed in to the server - purchase was not deleted",
              );
            } else if (
              result.status === "denied" ||
              result.status === "error"
            ) {
              toast.error(result.error ?? "Could not delete purchase");
            } else {
              deleteMaterialPurchase(deletePurchaseTarget);
              toast.success("Purchase deleted — stock reconciled");
            }
          }
          setDeletePurchaseTarget(null);
        }}
      />
    </div>
  );
}
