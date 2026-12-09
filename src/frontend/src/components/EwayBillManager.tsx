import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { openAttachmentPreview } from "@/lib/utils";
import { Download, Eye, Loader2, Paperclip, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "../AuthContext";
import {
  MAX_EWAY_FILE_BYTES,
  buildEwayDoc,
  isValidEwayNo,
} from "../lib/ewayBill";
import { updateInvoiceEwayBillRemote } from "../lib/invoicesApi";
import { canDelete, canEdit } from "../permissions";
import { useStore } from "../store";
import type { EwayBillDocument, PurchaseAttachment } from "../types";
import { ConfirmDeleteDialog } from "./ConfirmDeleteDialog";

interface Props {
  invoiceId: string | null;
  onClose: () => void;
}

/** View / edit details / replace file / remove an invoice's E-Way Bill.
 * Only ever writes invoices.eway_bill_document — the invoice itself is never
 * touched or deleted. Edit needs invoices.edit (RLS); removal additionally
 * needs invoices.delete (enforced by a DB trigger, not just this UI). */
export function EwayBillManager({ invoiceId, onClose }: Props) {
  const { invoices, customers, projects, updateInvoice, addAuditLog } =
    useStore();
  const { currentUser } = useAuth();
  const pEdit = canEdit(currentUser, "invoices");
  const pDelete = canDelete(currentUser, "invoices");

  const invoice = invoices.find((i) => i.id === invoiceId) ?? null;
  const doc = invoice?.ewayBillDocument;
  const customer = customers.find((c) => c.id === invoice?.customerId);
  const project = projects.find((p) => p.id === invoice?.projectId);

  const [ewayNo, setEwayNo] = useState("");
  const [validUpto, setValidUpto] = useState("");
  const [notes, setNotes] = useState("");
  const [pendingFile, setPendingFile] = useState<PurchaseAttachment | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  // Re-seed whenever a different invoice opens or its saved document changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the saved document identity
  useEffect(() => {
    setEwayNo(doc?.ewayBillNo ?? "");
    setValidUpto(doc?.validUpto ?? "");
    setNotes(doc?.notes ?? "");
    setPendingFile(null);
  }, [invoiceId, doc?.ref, doc?.ewayBillNo, doc?.validUpto, doc?.notes]);

  if (!invoice) return null;

  const log = (
    action: "update" | "delete",
    oldValue?: string,
    newValue?: string,
  ) =>
    addAuditLog({
      module: "invoices",
      action,
      entityId: invoice.id,
      entityLabel: invoice.invNo ?? invoice.id,
      changedBy: currentUser?.username ?? "unknown",
      oldValue,
      newValue,
    });

  const persist = async (next: EwayBillDocument | null, okMsg: string) => {
    setBusy(true);
    try {
      const result = await updateInvoiceEwayBillRemote(invoice.id, next);
      if (result.status === "unauthenticated")
        return toast.error("Sign in required — E-Way Bill was not saved.");
      if (result.status !== "success" || !result.data)
        return toast.error(
          result.status === "denied"
            ? "You do not have permission to change this E-Way Bill."
            : `Could not save E-Way Bill: ${result.error ?? "unknown error"}`,
        );
      updateInvoice(result.data);
      toast.success(okMsg);
      return true;
    } finally {
      setBusy(false);
    }
  };

  const onPickFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > MAX_EWAY_FILE_BYTES)
      return toast.error("File is larger than 5 MB");
    const reader = new FileReader();
    reader.onload = () =>
      setPendingFile({
        ref: reader.result as string,
        type: file.type === "application/pdf" ? "pdf" : "image",
        name: file.name,
      });
    reader.onerror = () => toast.error("Could not read that file");
    reader.readAsDataURL(file);
  };

  const save = async () => {
    if (ewayNo.trim() && !isValidEwayNo(ewayNo))
      return toast.error("E-Way Bill number must be 12 digits");
    if (!doc && !pendingFile) return toast.error("Choose a file to attach");
    const next = buildEwayDoc(doc, pendingFile ?? undefined, {
      ewayBillNo: ewayNo,
      validUpto,
      notes,
    });
    const replaced = !!doc && !!pendingFile;
    if (
      await persist(
        next,
        !doc
          ? "E-Way Bill attached"
          : replaced
            ? "E-Way Bill file replaced"
            : "E-Way Bill details saved",
      )
    )
      log(
        "update",
        doc ? `E-Way Bill: ${doc.name}` : undefined,
        `E-Way Bill: ${next.name}${replaced ? " (file replaced)" : ""}`,
      );
  };

  const remove = async () => {
    setConfirmRemove(false);
    if (await persist(null, "E-Way Bill removed — the invoice is unchanged"))
      log("delete", doc ? `E-Way Bill: ${doc.name}` : undefined, undefined);
  };

  const download = () => {
    if (!doc) return;
    const a = document.createElement("a");
    a.href = doc.ref;
    a.download = doc.name || "e-way-bill";
    a.click();
  };

  const dirty =
    !!pendingFile ||
    (doc?.ewayBillNo ?? "") !== ewayNo.replace(/[\s-]/g, "") ||
    (doc?.validUpto ?? "") !== validUpto ||
    (doc?.notes ?? "") !== notes.trim();

  return (
    <>
      <Dialog open onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-w-lg" data-ocid="eway-manager.dialog">
          <DialogHeader>
            <DialogTitle>E-Way Bill — {invoice.invNo}</DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            {customer?.name ?? "—"}
            {project ? ` · ${project.projectName}` : ""}
          </p>

          {doc ? (
            <div className="flex items-center gap-2 rounded border px-3 py-2 text-sm">
              <Paperclip className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{doc.name}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2"
                onClick={() =>
                  openAttachmentPreview(doc.ref) ||
                  toast.error("File not available")
                }
                data-ocid="eway-manager.view"
              >
                <Eye className="mr-1 h-3.5 w-3.5" /> View
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2"
                onClick={download}
                data-ocid="eway-manager.download"
              >
                <Download className="mr-1 h-3.5 w-3.5" /> Download
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No E-Way Bill attached to this invoice yet.
            </p>
          )}

          {pEdit && (
            <div className="space-y-3">
              <div>
                <Label className="text-xs">
                  {doc ? "Replace file" : "Attach file"} (PDF / image, max 5 MB)
                </Label>
                <Input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png"
                  className="mt-1 h-9 text-xs"
                  onChange={onPickFile}
                  data-ocid="eway-manager.file"
                />
                {pendingFile && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Will {doc ? "replace the file with" : "attach"}{" "}
                    {pendingFile.name} when you save.
                  </p>
                )}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label className="text-xs">E-Way Bill No. (12 digits)</Label>
                  <Input
                    className="mt-1 h-8 text-sm"
                    inputMode="numeric"
                    value={ewayNo}
                    onChange={(e) => setEwayNo(e.target.value)}
                    placeholder="e.g. 271345678901"
                    data-ocid="eway-manager.number"
                  />
                </div>
                <div>
                  <Label className="text-xs">Valid up to</Label>
                  <Input
                    type="date"
                    className="mt-1 h-8 text-sm"
                    value={validUpto}
                    onChange={(e) => setValidUpto(e.target.value)}
                  />
                </div>
              </div>
              <div>
                <Label className="text-xs">Notes</Label>
                <Input
                  className="mt-1 h-8 text-sm"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
            </div>
          )}

          <DialogFooter className="gap-2 sm:justify-between">
            <div>
              {doc && pDelete && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="text-destructive"
                  disabled={busy}
                  onClick={() => setConfirmRemove(true)}
                  data-ocid="eway-manager.remove"
                >
                  <Trash2 className="mr-1 h-3.5 w-3.5" /> Remove
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onClose}
                data-ocid="eway-manager.close"
              >
                Close
              </Button>
              {pEdit && (
                <Button
                  type="button"
                  size="sm"
                  onClick={save}
                  disabled={busy || (!!doc && !dirty)}
                  data-ocid="eway-manager.save"
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : doc ? (
                    "Save"
                  ) : (
                    "Attach"
                  )}
                </Button>
              )}
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDeleteDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title="remove this E-Way Bill"
        description={`The E-Way Bill file and its number for invoice "${invoice.invNo}"`}
        confirmLabel="Remove"
        onConfirm={remove}
      />
    </>
  );
}
