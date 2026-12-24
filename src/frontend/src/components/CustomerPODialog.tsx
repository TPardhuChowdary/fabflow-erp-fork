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
import { Textarea } from "@/components/ui/textarea";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { todayIST } from "../lib/businessDate";
import { createMasterPORemote } from "../lib/purchaseOrdersApi";
import { autoGrow } from "../lib/utils";
import { useStore } from "../store";
import type { MasterPO, MasterPOItem, PurchaseAttachment } from "../types";
import { CustomerSelect } from "./CustomerSelect";

const MAX_FILE_BYTES = 5 * 1024 * 1024;

type DraftItem = {
  key: string;
  description: string;
  hsn: string;
  quantity: string;
  unitPrice: string;
};

const blankItem = (): DraftItem => ({
  key: crypto.randomUUID(),
  description: "",
  hsn: "",
  quantity: "",
  unitPrice: "",
});

const todayStr = () => todayIST();

interface Props {
  open: boolean;
  onClose: () => void;
}

/** Record a customer PO that arrived WITHOUT a quotation (Workflow B). No
 * quotation row is ever created for it; it can be picked on an invoice and
 * its lines are quantity-controlled by the database. */
export function CustomerPODialog({ open, onClose }: Props) {
  const { projects, masterPOs, addMasterPO } = useStore();
  const [customerId, setCustomerId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [poNumber, setPoNumber] = useState("");
  const [poDate, setPoDate] = useState(todayStr());
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [deliveryDate, setDeliveryDate] = useState("");
  const [taxInfo, setTaxInfo] = useState("");
  const [notes, setNotes] = useState("");
  const [items, setItems] = useState<DraftItem[]>([blankItem()]);
  const [files, setFiles] = useState<PurchaseAttachment[]>([]);
  const [saving, setSaving] = useState(false);

  const customerProjects = (projects || []).filter(
    (p) => p.customerId === customerId,
  );

  const reset = () => {
    setCustomerId("");
    setProjectId("");
    setPoNumber("");
    setPoDate(todayStr());
    setDeliveryAddress("");
    setDeliveryDate("");
    setTaxInfo("");
    setNotes("");
    setItems([blankItem()]);
    setFiles([]);
  };

  const patchItem = (key: string, patch: Partial<DraftItem>) =>
    setItems((prev) =>
      prev.map((i) => (i.key === key ? { ...i, ...patch } : i)),
    );

  const onFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = "";
    for (const file of picked) {
      if (file.size > MAX_FILE_BYTES) {
        toast.error(`${file.name} is larger than 5 MB`);
        continue;
      }
      const reader = new FileReader();
      reader.onload = () =>
        setFiles((prev) => [
          ...prev,
          {
            ref: reader.result as string,
            type: file.type === "application/pdf" ? "pdf" : "image",
            name: file.name,
          },
        ]);
      reader.readAsDataURL(file);
    }
  };

  const save = async () => {
    if (saving) return;
    const no = poNumber.trim();
    if (!customerId) return toast.error("Select a customer");
    if (!no) return toast.error("Enter the customer's PO number");
    if (!poDate) return toast.error("Enter the PO date");
    if (
      (masterPOs || []).some(
        (p) =>
          p.customerId === customerId &&
          p.poNumber.trim().toLowerCase() === no.toLowerCase(),
      )
    )
      return toast.error(`PO ${no} is already recorded for this customer`);
    const lines = items.filter(
      (i) => i.description.trim() || i.quantity || i.unitPrice,
    );
    if (lines.length === 0) return toast.error("Add at least one PO item");
    for (const [n, i] of lines.entries()) {
      if (!i.description.trim())
        return toast.error(`Item ${n + 1}: enter a description`);
      if (!(Number(i.quantity) > 0))
        return toast.error(`Item ${n + 1}: quantity must be above zero`);
      if (Number(i.unitPrice) < 0 || Number.isNaN(Number(i.unitPrice || 0)))
        return toast.error(`Item ${n + 1}: unit price is invalid`);
    }

    setSaving(true);
    try {
      const result = await createMasterPORemote({
        poNumber: no,
        poDate,
        customerId,
        files,
        status: "Open",
        projectId,
        deliveryAddress: deliveryAddress.trim(),
        deliveryDate,
        taxInfo: taxInfo.trim(),
        notes: notes.trim(),
        items: lines.map(
          (i): MasterPOItem => ({
            id: "",
            masterPoId: "",
            description: i.description.trim(),
            hsn: i.hsn.trim() || undefined,
            quantity: Number(i.quantity),
            unitPrice: Number(i.unitPrice || 0),
            projectId: projectId || undefined,
          }),
        ),
      });
      if (result.status !== "success" || !result.data) {
        toast.error(
          result.status === "unauthenticated"
            ? "Sign in required to save"
            : (result.error ?? "Could not save the customer PO"),
        );
        return;
      }
      addMasterPO(result.data as MasterPO);
      toast.success(`Customer PO ${no} recorded`);
      reset();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent
        className="flex max-h-[90vh] w-[95vw] max-w-3xl flex-col overflow-hidden"
        data-ocid="customer_po.dialog"
      >
        <DialogHeader>
          <DialogTitle>New Customer PO (no quotation)</DialogTitle>
        </DialogHeader>
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto pr-1 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Label className="text-xs">Customer *</Label>
            <CustomerSelect
              value={customerId}
              onChange={(v) => {
                setCustomerId(v);
                setProjectId("");
              }}
              className="mt-1 w-full"
              data-ocid="customer_po.customer"
            />
          </div>
          <div>
            <Label className="text-xs">Customer PO Number *</Label>
            <Input
              className="mt-1 h-8 text-sm"
              value={poNumber}
              onChange={(e) => setPoNumber(e.target.value)}
              placeholder="Exactly as on the customer's PO"
              data-ocid="customer_po.number"
            />
          </div>
          <div>
            <Label className="text-xs">PO Date *</Label>
            <Input
              type="date"
              className="mt-1 h-8 text-sm"
              value={poDate}
              onChange={(e) => setPoDate(e.target.value)}
              data-ocid="customer_po.date"
            />
          </div>
          <div>
            <Label className="text-xs">Project (optional)</Label>
            <select
              className="mt-1 flex h-8 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={projectId}
              disabled={!customerId}
              onChange={(e) => setProjectId(e.target.value)}
              data-ocid="customer_po.project"
            >
              <option value="">— none —</option>
              {customerProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.projectName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label className="text-xs">Delivery Date</Label>
            <Input
              type="date"
              className="mt-1 h-8 text-sm"
              value={deliveryDate}
              onChange={(e) => setDeliveryDate(e.target.value)}
            />
          </div>
          <div className="sm:col-span-2">
            <Label className="text-xs">Delivery Address</Label>
            <Textarea
              className="mt-1 text-sm"
              rows={2}
              value={deliveryAddress}
              onChange={(e) => setDeliveryAddress(e.target.value)}
            />
          </div>

          <div className="sm:col-span-2">
            <Label className="text-xs">Items *</Label>
            <div className="mt-1 space-y-1.5">
              {items.map((it, idx) => (
                <div key={it.key} className="flex flex-wrap items-center gap-2">
                  <Textarea
                    ref={(el) => autoGrow(el)}
                    rows={it.description.split("\n").length}
                    className="min-h-8 min-w-40 flex-1 py-1 text-sm"
                    placeholder="Description"
                    value={it.description}
                    onChange={(e) =>
                      patchItem(it.key, { description: e.target.value })
                    }
                    data-ocid={`customer_po.item.${idx}.desc`}
                  />
                  <Input
                    className="h-8 w-24 text-sm"
                    placeholder="HSN"
                    value={it.hsn}
                    onChange={(e) => patchItem(it.key, { hsn: e.target.value })}
                  />
                  <Input
                    className="h-8 w-20 text-sm"
                    type="number"
                    min="0"
                    step="any"
                    placeholder="Qty"
                    value={it.quantity}
                    onChange={(e) =>
                      patchItem(it.key, { quantity: e.target.value })
                    }
                    data-ocid={`customer_po.item.${idx}.qty`}
                  />
                  <Input
                    className="h-8 w-28 text-sm"
                    type="number"
                    min="0"
                    step="any"
                    placeholder="Unit price"
                    value={it.unitPrice}
                    onChange={(e) =>
                      patchItem(it.key, { unitPrice: e.target.value })
                    }
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                    disabled={items.length === 1}
                    onClick={() =>
                      setItems((prev) => prev.filter((i) => i.key !== it.key))
                    }
                    aria-label="Remove item"
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                onClick={() => setItems((prev) => [...prev, blankItem()])}
                data-ocid="customer_po.item.add"
              >
                <Plus className="mr-1 h-3.5 w-3.5" /> Add item
              </Button>
            </div>
          </div>

          <div className="sm:col-span-2">
            <Label className="text-xs">Tax information</Label>
            <Input
              className="mt-1 h-8 text-sm"
              value={taxInfo}
              onChange={(e) => setTaxInfo(e.target.value)}
              placeholder="e.g. GST 18% extra"
            />
          </div>
          <div className="sm:col-span-2">
            <Label className="text-xs">Notes</Label>
            <Textarea
              className="mt-1 text-sm"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          <div className="sm:col-span-2">
            <Label className="text-xs">
              Supporting documents (max 5 MB each)
            </Label>
            <Input
              type="file"
              multiple
              accept="application/pdf,image/*"
              className="mt-1 h-9 text-xs"
              onChange={onFiles}
              data-ocid="customer_po.files"
            />
            {files.length > 0 && (
              <ul className="mt-1 space-y-0.5 text-xs">
                {files.map((f, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: transient draft list
                  <li key={i} className="flex items-center gap-1">
                    <span className="truncate">{f.name}</span>
                    <button
                      type="button"
                      className="text-muted-foreground hover:text-destructive"
                      onClick={() =>
                        setFiles((prev) => prev.filter((_, j) => j !== i))
                      }
                      aria-label={`Remove ${f.name}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onClose}
            data-ocid="customer_po.cancel"
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={save}
            disabled={saving}
            data-ocid="customer_po.save"
          >
            {saving ? "Saving…" : "Save Customer PO"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
