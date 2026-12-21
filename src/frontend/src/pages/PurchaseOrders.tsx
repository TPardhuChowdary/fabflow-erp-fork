import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { contactsFrom, refToBlob, storedShareDoc } from "@/lib/share/docs";
import { openShare } from "@/lib/share/shareStore";
import {
  Download,
  Eye,
  ListChecks,
  Plus,
  Share2,
  ShieldOff,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "../AuthContext";
import { ConfirmDeleteDialog } from "../components/ConfirmDeleteDialog";
import { CustomerPODialog } from "../components/CustomerPODialog";
import {
  type PoItemBalance,
  deleteMasterPORemote,
  getPoItemBalancesRemote,
  updateMasterPORemote,
} from "../lib/purchaseOrdersApi";
import { canCreate, canDelete, canEdit, canView } from "../permissions";
import { useStore } from "../store";
import type { MasterPO, ProjectPOStatus } from "../types";

type MasterPOStatus = MasterPO["status"];

interface PurchaseOrdersProps {
  /** Universal cross-module linking (Master ERP Architecture, Phase 2)
   * — this page has no detail dialog (flat editable table), so this
   * reuses Inventory.tsx's scroll+highlight-row variant rather than
   * the Vendor/Invoice open-a-dialog variant. */
  highlightPoId?: string;
  onViewProject?: (projectId: string) => void;
}

export function PurchaseOrders({
  highlightPoId,
  onViewProject,
}: PurchaseOrdersProps = {}) {
  const { currentUser } = useAuth();
  const pView = canView(currentUser, "purchase_orders");
  const pCreate = canCreate(currentUser, "purchase_orders");
  const pEdit = canEdit(currentUser, "purchase_orders");
  const pDelete = canDelete(currentUser, "purchase_orders");
  const {
    masterPOs,
    updateMasterPO,
    deleteMasterPO,
    customers,
    quotations,
    projects,
  } = useStore();

  const sorted = [...(masterPOs || [])].sort(
    (a, b) => b.createdAt - a.createdAt,
  );

  const [deletePOTarget, setDeletePOTarget] = useState<MasterPO | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [linesPO, setLinesPO] = useState<MasterPO | null>(null);
  const [linesBalances, setLinesBalances] = useState<Record<
    string,
    PoItemBalance
  > | null>(null);

  // Ordered / invoiced / remaining always come from the database.
  useEffect(() => {
    setLinesBalances(null);
    if (!linesPO) return;
    let cancelled = false;
    getPoItemBalancesRemote(linesPO.id).then((r) => {
      if (!cancelled && r.status === "success" && r.data)
        setLinesBalances(r.data);
    });
    return () => {
      cancelled = true;
    };
  }, [linesPO]);

  useEffect(() => {
    if (!highlightPoId) return;
    document
      .getElementById(`po-${highlightPoId}`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [highlightPoId]);

  const handleConfirmDeletePO = async () => {
    const po = deletePOTarget;
    if (!po) return;
    const result = await deleteMasterPORemote(po.id);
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
    deleteMasterPO(po.id);
    toast.success("Purchase order deleted");
    setDeletePOTarget(null);
  };

  // Derive linked projects for a masterPO via sharedPoId
  const getLinkedProjects = (sharedPoId: string) =>
    (projects || []).filter((proj) =>
      (proj.pos || []).some((po) => po.sharedPoId === sharedPoId),
    );

  const updateStatus = async (id: string, status: MasterPOStatus) => {
    if (!pEdit) {
      toast.error("Access restricted: edit permission required");
      return;
    }
    const po = (masterPOs || []).find((x) => x.id === id);
    if (!po) return;
    const result = await updateMasterPORemote({
      id,
      poNumber: po.poNumber,
      poDate: po.poDate,
      customerId: po.customerId,
      quotationId: po.quotationId,
      files: po.files,
      status,
    });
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
    updateMasterPO(result.data);
    toast.success("Status updated");
  };

  const openFile = (file: { ref?: string; type?: string; name?: string }) => {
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

  const downloadFile = (ref: string, name: string) => {
    const a = document.createElement("a");
    a.href = ref;
    a.download = name;
    a.click();
  };

  const statusColor = (status: MasterPOStatus) => {
    if (status === "Completed") return "default";
    if (status === "In Progress") return "secondary";
    return "outline";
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
    <div className="space-y-4" data-ocid="purchase_orders.page">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold">Purchase Orders</h1>
          <p className="text-sm text-muted-foreground">
            {sorted.length} customer PO{sorted.length !== 1 ? "s" : ""} &mdash;
            from quotations or received directly
          </p>
        </div>
        {pCreate && (
          <Button
            size="sm"
            onClick={() => setShowNew(true)}
            data-ocid="purchase_orders.new_button"
          >
            <Plus className="mr-1 h-4 w-4" /> New Customer PO
          </Button>
        )}
      </div>

      <div className="table-wrapper">
        <div
          className="rounded-md border"
          data-ocid="purchase_orders.list.table"
        >
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40">
                <TableHead className="text-xs font-semibold">
                  PO Number
                </TableHead>
                <TableHead className="text-xs font-semibold">
                  Customer
                </TableHead>
                <TableHead className="text-xs font-semibold">
                  Quotation Ref
                </TableHead>
                <TableHead className="text-xs font-semibold">PO Date</TableHead>
                <TableHead className="text-xs font-semibold">Lines</TableHead>
                <TableHead className="text-xs font-semibold">
                  Linked Projects
                </TableHead>
                <TableHead className="text-xs font-semibold">Files</TableHead>
                <TableHead className="text-xs font-semibold">Status</TableHead>
                <TableHead className="text-xs font-semibold w-32">
                  Update
                </TableHead>
                <TableHead className="text-xs font-semibold w-16">
                  Delete
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.map((po, i) => {
                const cust = (customers || []).find(
                  (c) => c.id === po.customerId,
                );
                const qt = (quotations || []).find(
                  (q) => q.id === po.quotationId,
                );
                const linked = getLinkedProjects(po.sharedPoId);
                return (
                  <TableRow
                    key={po.id}
                    id={`po-${po.id}`}
                    className={
                      highlightPoId === po.id ? "bg-primary/10" : undefined
                    }
                    data-ocid={`purchase_orders.list.row.${i + 1}`}
                  >
                    <TableCell className="text-xs font-mono font-semibold">
                      {po.poNumber}
                    </TableCell>
                    <TableCell className="text-sm">
                      {cust?.name ?? "—"}
                    </TableCell>
                    <TableCell className="text-xs font-mono">
                      {qt?.qtNo ? (
                        <span className="font-semibold text-info">
                          {qt.qtNo}
                        </span>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell className="text-xs">
                      {po.poDate || "—"}
                    </TableCell>
                    <TableCell className="text-xs">
                      {(po.items?.length ?? 0) > 0 ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 px-2 text-xs"
                          onClick={() => setLinesPO(po)}
                          data-ocid={`purchase_orders.lines_button.${i + 1}`}
                        >
                          <ListChecks className="mr-1 h-3.5 w-3.5" />
                          {po.items?.length}
                        </Button>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {linked.length === 0 ? (
                          <span className="text-xs text-muted-foreground">
                            —
                          </span>
                        ) : (
                          linked.map((proj) => (
                            <Badge
                              key={proj.id}
                              variant="outline"
                              className={
                                onViewProject
                                  ? "text-[10px] px-1.5 py-0 cursor-pointer hover:bg-muted"
                                  : "text-[10px] px-1.5 py-0"
                              }
                              onClick={
                                onViewProject
                                  ? () => onViewProject(proj.id)
                                  : undefined
                              }
                            >
                              {proj.projectName}
                            </Badge>
                          ))
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-1">
                        {(po.files || []).length === 0 ? (
                          <span className="text-xs text-muted-foreground">
                            —
                          </span>
                        ) : (
                          (po.files || []).map((f, fi) => (
                            // biome-ignore lint/suspicious/noArrayIndexKey: file list
                            <div key={fi} className="flex items-center gap-1">
                              <span className="text-[10px] text-muted-foreground truncate max-w-[80px]">
                                {f.name}
                              </span>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-5 w-5 p-0"
                                onClick={() => openFile(f)}
                                title="View"
                              >
                                <Eye className="w-3 h-3" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-5 w-5 p-0"
                                onClick={() => downloadFile(f.ref, f.name)}
                                title="Download"
                              >
                                <Download className="w-3 h-3" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-5 w-5 p-0"
                                onClick={() => {
                                  const c = (customers || []).find(
                                    (x) => x.id === po.customerId,
                                  );
                                  openShare(
                                    storedShareDoc({
                                      type: "customer_po",
                                      id: po.id,
                                      number: po.poNumber,
                                      fileName: f.name,
                                      load: () => refToBlob(f.ref),
                                      customerName: c?.name,
                                      contacts: contactsFrom([c]),
                                    }),
                                  );
                                }}
                                title="Share"
                              >
                                <Share2 className="w-3 h-3" />
                              </Button>
                            </div>
                          ))
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={statusColor(po.status)}
                        className="text-xs"
                      >
                        {po.status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {pEdit ? (
                        <Select
                          value={po.status}
                          onValueChange={(v) =>
                            updateStatus(po.id, v as MasterPOStatus)
                          }
                          disabled={!pEdit}
                        >
                          <SelectTrigger
                            className="h-6 text-xs w-28"
                            disabled={!pEdit}
                            data-ocid={`purchase_orders.status.select.${i + 1}`}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {(
                              [
                                "Open",
                                "In Progress",
                                "Completed",
                              ] as ProjectPOStatus[]
                            ).map((s) => (
                              <SelectItem key={s} value={s} className="text-xs">
                                {s}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {pDelete && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-6 px-2"
                          onClick={() => setDeletePOTarget(po)}
                          data-ocid={`purchase_orders.delete_button.${i + 1}`}
                          title="Delete"
                        >
                          <Trash2 className="w-3.5 h-3.5 text-destructive" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
              {sorted.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={10}
                    className="text-center py-10 text-sm text-muted-foreground"
                    data-ocid="purchase_orders.list.empty_state"
                  >
                    <div className="space-y-1">
                      <p className="font-medium">No Purchase Orders yet</p>
                      <p className="text-xs">
                        Record a PO from an Accepted quotation, or use New
                        Customer PO for one that arrived without a quotation.
                      </p>
                    </div>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      <CustomerPODialog open={showNew} onClose={() => setShowNew(false)} />

      <Dialog open={!!linesPO} onOpenChange={(o) => !o && setLinesPO(null)}>
        <DialogContent
          className="max-w-2xl"
          data-ocid="purchase_orders.lines.dialog"
        >
          <DialogHeader>
            <DialogTitle>PO {linesPO?.poNumber} — quantity status</DialogTitle>
          </DialogHeader>
          <div className="overflow-x-auto rounded border">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40">
                  <TableHead className="text-xs">Item</TableHead>
                  <TableHead className="text-right text-xs">Ordered</TableHead>
                  <TableHead className="text-right text-xs">Invoiced</TableHead>
                  <TableHead className="text-right text-xs">
                    Remaining
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(linesPO?.items ?? []).map((it) => {
                  const b = linesBalances?.[it.id];
                  return (
                    <TableRow key={it.id}>
                      <TableCell className="text-sm">
                        {it.description}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-sm">
                        {it.quantity}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-sm">
                        {b ? b.invoiced : "…"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-sm">
                        {b ? b.remaining : "…"}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDeleteDialog
        open={!!deletePOTarget}
        onOpenChange={(o) => !o && setDeletePOTarget(null)}
        title="Delete purchase order?"
        description={`Purchase order "${deletePOTarget?.poNumber}" will be permanently deleted.`}
        onConfirm={handleConfirmDeletePO}
      />
    </div>
  );
}
