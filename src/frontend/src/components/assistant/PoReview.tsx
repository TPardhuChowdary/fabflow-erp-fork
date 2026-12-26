// Check a customer PO the assistant read from an email, correct it, confirm.
// Saving uses the same functions as the Customer PO and Projects screens.

import { useAuth } from "@/AuthContext";
import { CustomerSelect } from "@/components/CustomerSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  type AssistantAction,
  linkEmail,
  updateAction,
} from "@/lib/assistantApi";
import { todayIST } from "@/lib/businessDate";
import { allocateDocumentNumber } from "@/lib/documentNumbering";
import { fetchEmailAttachment } from "@/lib/emailAccountsApi";
import {
  addPartyEmail,
  getEmailAttachmentSignedUrl,
  listEmailAttachments,
} from "@/lib/emailMessagesApi";
import { poNumberKey } from "@/lib/poNumber";
import { createProjectRemote } from "@/lib/projectsApi";
import {
  createMasterPORemote,
  createProjectPurchaseOrderRemote,
  updateMasterPORemote,
} from "@/lib/purchaseOrdersApi";
import { canCreate, canEdit } from "@/permissions";
import { useStore } from "@/store";
import type {
  EmailMessage,
  MasterPO,
  MasterPOItem,
  PurchaseAttachment,
} from "@/types";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

const NEW_PROJECT = "new";
const MAX_FILE_BYTES = 5 * 1024 * 1024; // same limit as the Customer PO dialog
const SELECT =
  "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

interface Line {
  key: string;
  description: string;
  hsn: string;
  quantity: string;
  unitPrice: string;
}
const line = (i?: {
  description?: string;
  hsn?: string | null;
  quantity?: number | null;
  unitPrice?: number | null;
}): Line => ({
  key: crypto.randomUUID(),
  description: i?.description ?? "",
  hsn: i?.hsn ?? "",
  quantity: i?.quantity == null ? "" : String(i.quantity),
  unitPrice: i?.unitPrice == null ? "" : String(i.unitPrice),
});

/** The email's PDFs and images, in the form a customer PO keeps its files. */
export async function emailFiles(
  messageId: string,
): Promise<{ files: PurchaseAttachment[]; skipped: string[] }> {
  const listed = await listEmailAttachments(messageId);
  if (listed.status !== "success")
    throw new Error(listed.error ?? "Could not read the attachments.");
  const files: PurchaseAttachment[] = [];
  const skipped: string[] = [];
  for (const a of listed.data ?? []) {
    const type =
      a.mimeType === "application/pdf"
        ? "pdf"
        : a.mimeType?.startsWith("image/")
          ? "image"
          : null;
    if (!type || (a.sizeBytes ?? 0) > MAX_FILE_BYTES) {
      skipped.push(a.filename);
      continue;
    }
    let path = a.storagePath;
    if (a.processingStatus !== "stored") {
      const fetched = await fetchEmailAttachment(a.id);
      if (fetched.status !== "success" || !fetched.data)
        throw new Error(
          `${a.filename}: ${fetched.error ?? "could not be fetched"}`,
        );
      path = fetched.data.storagePath;
    }
    const url = await getEmailAttachmentSignedUrl(path);
    if (url.status !== "success" || !url.data)
      throw new Error(`${a.filename}: ${url.error ?? "could not be opened"}`);
    const blob = await (await fetch(url.data)).blob();
    const ref = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () =>
        reject(new Error(`${a.filename}: could not be read`));
      reader.readAsDataURL(blob);
    });
    files.push({ ref, type, name: a.filename });
  }
  return { files, skipped };
}

export function PoReview({
  action,
  email,
  onDone,
}: {
  action: AssistantAction;
  email: EmailMessage;
  onDone: () => void;
}) {
  const po = action.details.po!;
  const { relation = "new", existingPoId } = action.details;
  const { currentUser } = useAuth();
  const {
    customers,
    projects,
    quotations,
    masterPOs,
    addMasterPO,
    updateMasterPO,
    addProject,
    updateCustomer,
    addProjectPO,
  } = useStore();
  const [customerId, setCustomerId] = useState(po.customerId ?? "");
  const [poNumber, setPoNumber] = useState(po.poNumber ?? "");
  const [poDate, setPoDate] = useState(po.poDate ?? "");
  const [deliveryDate, setDeliveryDate] = useState(po.deliveryDate ?? "");
  const [address, setAddress] = useState(po.deliveryAddress ?? "");
  const [taxInfo, setTaxInfo] = useState(po.taxInfo ?? "");
  // a PO keeps one delivery date, so dates per line are carried in its notes
  const schedule = po.items.some(
    (i) => i.deliveryDate && i.deliveryDate !== po.deliveryDate,
  )
    ? `Delivery schedule: ${po.items.map((i, n) => `line ${n + 1} ${i.deliveryDate ?? "no date"}`).join("; ")}`
    : "";
  const [notes, setNotes] = useState(
    [po.conditions, schedule].filter(Boolean).join("\n"),
  );
  const [items, setItems] = useState<Line[]>(
    po.items.length ? po.items.map(line) : [line()],
  );
  const [projectId, setProjectId] = useState(
    po.projectCandidates.length === 1 ? po.projectCandidates[0].id : "",
  );
  const [newName, setNewName] = useState(po.items[0]?.description ?? "");
  const [quotationId, setQuotationId] = useState("");
  const [remember, setRemember] = useState(false);
  const [saving, setSaving] = useState(false);

  const customer = customers.find((c) => c.id === customerId);
  const sender = email.fromAddress.toLowerCase();
  const senderKnown = [
    customer?.email,
    customer?.primaryEmail,
    ...(customer?.emails ?? []).map((e) => e.email),
  ].some((a) => a?.toLowerCase() === sender);
  const existing = masterPOs.find((p) => p.id === existingPoId);
  const mayRecord = canCreate(currentUser, "purchase_orders");

  // suggested records first, then the customer's others
  const ranked = <T extends { id: string; customerId: string }>(
    all: T[],
    suggested: Array<{ id: string; reason: string }>,
    label: (r: T) => string,
  ) => {
    const why = new Map(suggested.map((s) => [s.id, s.reason]));
    const order = suggested.map((s) => s.id);
    return all
      .filter((r) => r.customerId === customerId)
      .sort(
        (a, b) =>
          (order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99),
      )
      .map((r) => ({
        id: r.id,
        text: why.has(r.id) ? `★ ${label(r)} (${why.get(r.id)})` : label(r),
      }));
  };
  const projectOptions = ranked(
    projects,
    po.projectCandidates,
    (p) => `${p.projectNo} · ${p.projectName}`,
  );
  const quotationOptions = ranked(
    quotations,
    po.quotationCandidates,
    (q) => `${q.qtNo} · ₹${q.totalAmount.toLocaleString("en-IN")}`,
  );

  const patch = (key: string, p: Partial<Line>) =>
    setItems((all) => all.map((l) => (l.key === key ? { ...l, ...p } : l)));

  async function finish(
    result: Record<string, string>,
    links: Parameters<typeof linkEmail>[1],
  ) {
    await linkEmail(email.id, links);
    await updateAction(action.id, {
      status: "resolved",
      resolved_at: new Date().toISOString(),
      result,
    });
    onDone();
  }

  // FabFlow cannot edit a recorded PO's items, so a revision keeps its document
  // on that PO; a duplicate is only linked.
  const attaching =
    relation === "revision" && canEdit(currentUser, "purchase_orders");

  async function linkExisting() {
    if (!existing) return;
    setSaving(true);
    try {
      if (attaching) {
        const { files } = await emailFiles(email.id);
        const added = files
          .filter((f) => !existing.files.some((old) => old.ref === f.ref))
          .map((f) => ({ ...f, name: `Revised ${f.name}` }));
        if (added.length) {
          const updated = await updateMasterPORemote({
            ...existing,
            files: [...existing.files, ...added],
          });
          if (updated.status !== "success" || !updated.data)
            throw new Error(
              updated.error ?? "Could not attach the revised order.",
            );
          updateMasterPO({ ...existing, files: updated.data.files });
        }
      }
      await finish(
        {
          masterPoId: existing.id,
          ...(existing.projectId ? { projectId: existing.projectId } : {}),
        },
        [
          { type: "customer_po", id: existing.id },
          { type: "customer", id: existing.customerId },
          ...(existing.projectId
            ? [{ type: "project" as const, id: existing.projectId }]
            : []),
        ],
      );
      toast.success(`Email linked to PO ${existing.poNumber}`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not link the email.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function confirm() {
    const no = poNumber.trim();
    if (!customerId) return toast.error("Select the customer");
    if (!no) return toast.error("Enter the customer's PO number");
    if (!poDate) return toast.error("Enter the PO date");
    if (
      masterPOs.some(
        (p) =>
          p.customerId === customerId &&
          poNumberKey(p.poNumber) === poNumberKey(no),
      )
    )
      return toast.error(`PO ${no} is already recorded for this customer`);
    const lines = items.filter(
      (i) => i.description.trim() || i.quantity || i.unitPrice,
    );
    if (!lines.length) return toast.error("Add at least one PO item");
    for (const [n, i] of lines.entries()) {
      if (!i.description.trim())
        return toast.error(`Item ${n + 1}: enter a description`);
      if (!(Number(i.quantity) > 0))
        return toast.error(`Item ${n + 1}: quantity must be above zero`);
      if (i.unitPrice === "" || !(Number(i.unitPrice) >= 0))
        return toast.error(
          `Item ${n + 1}: enter the unit price (0 if the PO shows none)`,
        );
    }
    if (!projectId)
      return toast.error("Choose a project, a new project, or 'No project'");
    if (projectId === NEW_PROJECT && !newName.trim())
      return toast.error("Name the new project");

    setSaving(true);
    try {
      const { files, skipped } = await emailFiles(email.id);

      let project = projectId === "none" ? "" : projectId;
      if (projectId === NEW_PROJECT) {
        const numbered = await allocateDocumentNumber("PROJ");
        if (numbered.status !== "success" || !numbered.data)
          throw new Error(numbered.error ?? "Could not number the project.");
        const created = await createProjectRemote({
          projectNo: numbered.data.formattedNumber,
          customerId,
          projectName: newName.trim(),
          workDescription: newName.trim(),
          totalQty: lines.reduce((sum, i) => sum + Number(i.quantity), 0),
          productionVersion: "v2",
        });
        if (created.status !== "success" || !created.data)
          throw new Error(created.error ?? "Could not create the project.");
        addProject(created.data);
        project = created.data.id;
        setProjectId(project); // a retry must not create it again
        toast.success(`Project ${created.data.projectNo} created`);
      }

      const saved = await createMasterPORemote({
        poNumber: no,
        poDate,
        customerId,
        files,
        status: "Open",
        quotationId: quotationId || undefined,
        projectId: project || undefined,
        deliveryAddress: address.trim(),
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
            unitPrice: Number(i.unitPrice),
            projectId: project || undefined,
          }),
        ),
      });
      if (saved.status !== "success" || !saved.data)
        throw new Error(saved.error ?? "Could not save the customer PO.");
      addMasterPO(saved.data as MasterPO);
      // the project's own PO list, as quotation conversion does
      if (project) {
        const onProject = await createProjectPurchaseOrderRemote({
          projectId: project,
          masterPoId: saved.data.id,
          quotationId: quotationId || undefined,
          poNumber: no,
          poDate,
          quantity: lines.reduce((sum, i) => sum + Number(i.quantity), 0),
          status: "Open",
          file: files[0],
        });
        if (onProject.status === "success" && onProject.data)
          addProjectPO(onProject.data.projectId, onProject.data.po);
        else
          toast.error(
            `PO saved, but it was not added to the project: ${onProject.error}`,
          );
      }

      if (remember && customer && !senderKnown) {
        const added = await addPartyEmail("customer", customer.id, {
          email: sender,
          type: "General",
          name: email.fromName,
        });
        if (added.status === "success" && added.data)
          updateCustomer({ ...customer, emails: added.data });
        else toast.error(added.error ?? "Could not save the sender's address.");
      }
      await finish(
        {
          masterPoId: saved.data.id,
          ...(project ? { projectId: project } : {}),
        },
        [
          { type: "customer_po", id: saved.data.id },
          { type: "customer", id: customerId },
          ...(project ? [{ type: "project" as const, id: project }] : []),
          ...(quotationId
            ? [{ type: "quotation" as const, id: quotationId }]
            : []),
        ],
      );
      toast.success(`Customer PO ${no} recorded`);
      if (skipped.length)
        toast.info(`Kept on the email only: ${skipped.join(", ")}`);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not record the PO.",
      );
    } finally {
      setSaving(false);
    }
  }

  if (existing) {
    const read = po.items.map(
      (i) => `${i.description} × ${i.quantity ?? "?"} at ${i.unitPrice ?? "?"}`,
    );
    const recorded = (existing.items ?? []).map(
      (i) => `${i.description} × ${i.quantity} at ${i.unitPrice}`,
    );
    return (
      <div
        className="space-y-1.5 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm"
        data-ocid="assistant.po_review"
      >
        <p>
          {relation === "duplicate"
            ? `PO ${existing.poNumber} is already recorded with the same items.`
            : `This looks like a change to PO ${existing.poNumber}, which is already recorded. Its items are not changed automatically.`}
        </p>
        <p className="text-xs text-muted-foreground">
          Recorded: {recorded.join("; ") || "no items"}
        </p>
        <p className="text-xs text-muted-foreground">
          In this email: {read.join("; ") || "no items found"}
          {po.deliveryDate ? `; delivery ${po.deliveryDate}` : ""}
        </p>
        <Button
          size="sm"
          variant="outline"
          disabled={saving}
          onClick={() => void linkExisting()}
        >
          {attaching
            ? `Attach revised order to PO ${existing.poNumber}`
            : `Link email to PO ${existing.poNumber}`}
        </Button>
      </div>
    );
  }

  return (
    <div
      className="space-y-3 rounded-md border border-border p-3"
      data-ocid="assistant.po_review"
    >
      <p className="text-xs text-muted-foreground">
        Read from the email
        {action.details.attachmentsRead?.length
          ? ` and ${action.details.attachmentsRead.join(", ")}`
          : ""}
        . Blank fields were not found. Check against the document before
        confirming.
        {action.details.attachmentsNotRead?.length
          ? ` Not read: ${action.details.attachmentsNotRead.join(", ")}.`
          : ""}
        {po.currency && po.currency !== "INR"
          ? ` Amounts are in ${po.currency}.`
          : ""}
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <Label>
            Customer
            {!po.customerId && po.customerName
              ? ` (document says ${po.customerName})`
              : ""}
          </Label>
          <CustomerSelect
            value={customerId}
            onChange={(id) => {
              setCustomerId(id);
              setProjectId("");
              setQuotationId("");
            }}
          />
        </div>
        <div>
          <Label htmlFor="po-number">Customer PO number</Label>
          <Input
            id="po-number"
            value={poNumber}
            onChange={(e) => setPoNumber(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="po-date">PO date</Label>
          <Input
            id="po-date"
            type="date"
            value={poDate}
            max={todayIST()}
            onChange={(e) => setPoDate(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="po-delivery">Delivery date</Label>
          <Input
            id="po-delivery"
            type="date"
            value={deliveryDate}
            onChange={(e) => setDeliveryDate(e.target.value)}
          />
        </div>
      </div>

      <div className="space-y-2">
        <Label>Items</Label>
        {items.map((i, n) => (
          <div
            key={i.key}
            className="grid grid-cols-[1fr_1fr_1fr_auto] gap-1.5 sm:grid-cols-[3fr_1fr_1fr_1fr_auto]"
          >
            <Textarea
              aria-label={`Item ${n + 1} description`}
              placeholder="Description"
              rows={1}
              className="col-span-4 sm:col-span-1 min-h-9"
              value={i.description}
              onChange={(e) => patch(i.key, { description: e.target.value })}
            />
            <Input
              aria-label={`Item ${n + 1} HSN`}
              placeholder="HSN"
              value={i.hsn}
              onChange={(e) => patch(i.key, { hsn: e.target.value })}
            />
            <Input
              aria-label={`Item ${n + 1} quantity`}
              placeholder="Qty"
              inputMode="decimal"
              value={i.quantity}
              onChange={(e) => patch(i.key, { quantity: e.target.value })}
            />
            <Input
              aria-label={`Item ${n + 1} unit price`}
              placeholder="Unit price"
              inputMode="decimal"
              value={i.unitPrice}
              onChange={(e) => patch(i.key, { unitPrice: e.target.value })}
            />
            <Button
              size="icon"
              variant="ghost"
              aria-label={`Remove item ${n + 1}`}
              onClick={() =>
                setItems((all) => all.filter((l) => l.key !== i.key))
              }
            >
              <X className="w-4 h-4" />
            </Button>
          </div>
        ))}
        <Button
          size="sm"
          variant="outline"
          onClick={() => setItems((all) => [...all, line()])}
        >
          <Plus className="w-3.5 h-3.5 mr-1" /> Add item
        </Button>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <Label htmlFor="po-project">Project</Label>
          <select
            id="po-project"
            className={SELECT}
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
          >
            <option value="">Choose…</option>
            {projectOptions.map((o) => (
              <option key={o.id} value={o.id}>
                {o.text}
              </option>
            ))}
            {canCreate(currentUser, "projects") && (
              <option value={NEW_PROJECT}>+ Create a new project</option>
            )}
            <option value="none">No project</option>
          </select>
          {projectId === NEW_PROJECT && (
            <Input
              aria-label="New project name"
              className="mt-1.5"
              placeholder="New project name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
          )}
        </div>
        <div>
          <Label htmlFor="po-quotation">Quotation</Label>
          <select
            id="po-quotation"
            className={SELECT}
            value={quotationId}
            onChange={(e) => setQuotationId(e.target.value)}
          >
            <option value="">None</option>
            {quotationOptions.map((o) => (
              <option key={o.id} value={o.id}>
                {o.text}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="po-address">Delivery address</Label>
          <Textarea
            id="po-address"
            rows={2}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="po-tax">Tax</Label>
          <Textarea
            id="po-tax"
            rows={2}
            value={taxInfo}
            onChange={(e) => setTaxInfo(e.target.value)}
          />
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="po-notes">Conditions and notes</Label>
          <Textarea
            id="po-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>
      </div>

      {customer && !senderKnown && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
          />
          Remember {sender} as an address of {customer.name}
        </label>
      )}
      {mayRecord ? (
        <Button disabled={saving} onClick={() => void confirm()}>
          {saving ? "Saving…" : "Confirm and record PO"}
        </Button>
      ) : (
        <p className="text-sm text-muted-foreground">
          You cannot record purchase orders. Assign this to someone who can.
        </p>
      )}
    </div>
  );
}
