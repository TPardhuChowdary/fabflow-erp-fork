// What the assistant read in an enquiry, complaint, drawing, bill or project email,
// and the actions a person may take on it. Every write goes through the module that
// already owns it, with that module's permission.

import { useAuth } from "@/AuthContext";
import { ProjectQuality } from "@/components/assistant/ProjectCorrespondence";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { uploadDrawing } from "@/drawingEditor/api/drawings";
import { asPdf } from "@/lib/asPdf";
import {
  type AssistantAction,
  linkEmail,
  updateAction,
} from "@/lib/assistantApi";
import {
  type QuotationPrefill,
  STAGE_LABEL,
  drawingFileName,
  followUpDraft,
  itemDetails,
  lineText,
  linkQuotation,
  missingFacts,
  quotationPrefill,
} from "@/lib/assistantWorkflows";
import { createPayableRemote } from "@/lib/payablesApi";
import { getSupabase } from "@/lib/supabaseClient";
import { canCreate } from "@/permissions";
import { useStore } from "@/store";
import type { EmailMessage } from "@/types";
import { useState } from "react";
import { toast } from "sonner";
import { emailFiles } from "./PoReview";

const SELECT =
  "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm";
const BILL_TYPES = ["Material", "CNC", "Transport", "Outsourcing", "Other"];
const money = (n: number) => n.toLocaleString("en-IN");

export interface ReviewProps {
  action: AssistantAction;
  email: EmailMessage | null;
  stage?: string;
  onDone: () => void;
  onDraftQuotation: (prefill: QuotationPrefill) => void;
  onOpenRecord: (type: string, id: string) => void;
  onReply: (draft: {
    to?: string[];
    subject?: string;
    body: string;
    isNew?: boolean;
    accountId?: string;
  }) => void;
}

export function ItemReview({
  action,
  email,
  stage,
  onDone,
  onDraftQuotation,
  onOpenRecord,
  onReply,
}: ReviewProps) {
  const d = itemDetails(action);
  const item = d.item;
  const { currentUser } = useAuth();
  const { projects, customers, vendors, quotations, addPayable, settings } =
    useStore();
  const open = action.status === "new" || action.status === "acknowledged";

  const [busy, setBusy] = useState(false);
  const [customerId, setCustomerId] = useState(item?.customerId ?? "");
  const [projectId, setProjectId] = useState(
    action.result?.projectId ??
      (item?.projectCandidates.length === 1
        ? item.projectCandidates[0].id
        : ""),
  );
  const [quotationId, setQuotationId] = useState("");
  const [remindOn, setRemindOn] = useState(action.due_date ?? "");
  const [resolution, setResolution] = useState("");
  const [fileName, setFileName] = useState("");
  const [sameName, setSameName] = useState(false);
  const [bill, setBill] = useState({
    vendorId: item?.vendorId ?? "",
    billNumber: item?.invoiceNumber ?? "",
    billDate: item?.documentDate ?? "",
    total: item?.amount ? String(item.amount) : "",
    gst: item?.gstAmount ? String(item.gstAmount) : "",
    dueDate: item?.dueDate ?? "",
    type: "",
  });

  const run = async (work: () => Promise<void>, done: string) => {
    setBusy(true);
    try {
      await work();
      toast.success(done);
      onDone();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That did not work.");
    } finally {
      setBusy(false);
    }
  };
  const remember = async (
    links: Parameters<typeof linkEmail>[1],
  ): Promise<void> => {
    if (action.email_message_id)
      await linkEmail(action.email_message_id, links);
  };

  if (action.kind === "follow_up") {
    return (
      <div className="space-y-2 border-t border-border pt-3 text-sm">
        <p className="text-muted-foreground break-words">
          Sent to {(d.to ?? []).join(", ") || "the customer"}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {open && (
            <Button
              size="sm"
              onClick={() =>
                onReply({
                  ...followUpDraft(d, String(settings?.companyName ?? "")),
                  isNew: true,
                  accountId: action.email_account_id,
                })
              }
            >
              Draft follow-up
            </Button>
          )}
          {d.quotationId && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onOpenRecord("quotation", d.quotationId!)}
            >
              Open {d.quotationNo}
            </Button>
          )}
        </div>
      </div>
    );
  }
  if (!item) return null;

  const project = projects.find((p) => p.id === projectId);
  const candidateIds = new Set(item.projectCandidates.map((c) => c.id));
  const otherProjects = projects.filter(
    (p) =>
      !candidateIds.has(p.id) && (!customerId || p.customerId === customerId),
  );
  const facts: Array<[string, string | null | undefined]> = [
    ["Customer", item.customerName],
    ["Supplier", item.vendorName],
    ["About", item.category],
    ["PO", item.poNumber],
    ["Invoice", item.invoiceNumber],
    ["Quotation", item.quotationNumber],
    ["Challan", item.dcNumber],
    ["Payment reference", item.paymentReference],
    ["Dated", item.documentDate],
    [item.kind === "enquiry" ? "Quote by" : "Due", item.dueDate],
    ["Amount", item.amount == null ? null : money(item.amount)],
    ["GST", item.gstAmount == null ? null : money(item.gstAmount)],
  ];
  const missing = missingFacts(item);

  const projectPicker = (
    <label className="block space-y-1">
      <span className="text-xs text-muted-foreground">Project</span>
      <select
        className={SELECT}
        value={projectId}
        onChange={(e) => setProjectId(e.target.value)}
      >
        <option value="">Choose a project</option>
        {item.projectCandidates.length > 0 && (
          <optgroup label="Suggested">
            {item.projectCandidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label} ({c.reason})
              </option>
            ))}
          </optgroup>
        )}
        <optgroup label="All">
          {otherProjects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.projectNo} · {p.projectName}
            </option>
          ))}
        </optgroup>
      </select>
    </label>
  );
  const replyButton = (label: string, body: string) =>
    email && (
      <Button size="sm" variant="outline" onClick={() => onReply({ body })}>
        {label}
      </Button>
    );

  const recordOnProject = (status: "acknowledged" | "resolved") =>
    run(async () => {
      await remember([{ type: "project", id: projectId }]);
      await updateAction(action.id, {
        status,
        ...(remindOn ? { due_date: remindOn } : {}),
        ...(status === "resolved"
          ? { resolved_at: new Date().toISOString() }
          : {}),
        result: {
          ...action.result,
          projectId,
          projectName: project?.projectName ?? "",
          ...(resolution.trim() ? { resolution: resolution.trim() } : {}),
        },
      });
    }, "Saved to the project's history");

  const fileDrawing = () =>
    run(async () => {
      if (!action.email_message_id || !currentUser) return;
      const name = `${fileName.trim() || drawingFileName(item.lines[0], email?.subject ?? "Drawing")}.pdf`;
      const db = getSupabase();
      if (!sameName) {
        const { data, error } = await db
          .from("drawings")
          .select("id")
          .eq("project_id", projectId)
          .ilike("file_name", name.replace(/[%_]/g, "\\$&"));
        if (error) throw new Error(error.message);
        if (data?.length) {
          setSameName(true);
          throw new Error(
            `${name} is already filed under this project. Change the name, or press File again to keep both.`,
          );
        }
      }
      const { files } = await emailFiles(action.email_message_id);
      if (!files.length)
        throw new Error("This email has no PDF or image to file.");
      let first = "";
      for (const [i, file] of files.entries()) {
        const { pdf, pages } = await asPdf(
          await (await fetch(file.ref)).blob(),
        );
        const drawing = await uploadDrawing({
          fileName: i ? name.replace(/\.pdf$/, ` (${i + 1}).pdf`) : name,
          pdfBlob: pdf,
          numPages: pages,
          projectId,
          ownerType: "project",
          ownerId: projectId,
          uploadedBy: currentUser.id,
          uploadedByName: currentUser.username,
        });
        first ||= drawing.id;
      }
      await remember([
        { type: "project", id: projectId },
        { type: "drawing", id: first },
      ]);
      await updateAction(action.id, {
        status: "resolved",
        resolved_at: new Date().toISOString(),
        result: {
          projectId,
          projectName: project?.projectName ?? "",
          drawingId: first,
          drawing: name,
        },
      });
    }, "Drawing filed");

  const vendor = vendors.find((v) => v.id === bill.vendorId);
  const total = Number(bill.total);
  const createBill = () =>
    run(async () => {
      if (!vendor) throw new Error("Choose the supplier.");
      if (!(total > 0)) throw new Error("Enter the bill total.");
      if (!bill.billNumber.trim()) throw new Error("Enter the bill number.");
      if (!bill.dueDate) throw new Error("Enter the date it is due.");
      if (!bill.type) throw new Error("Choose what the bill is for.");
      const db = getSupabase();
      // checked again at the moment of saving: the same bill may have been entered meanwhile
      const { data: same, error } = await db
        .from("payables")
        .select("bill_number")
        .eq("vendor_id", vendor.id);
      if (error) throw new Error(error.message);
      const key = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (
        same?.some(
          (p) => key(p.bill_number ?? "") === key(bill.billNumber.trim()),
        )
      )
        throw new Error(
          `Bill ${bill.billNumber} from ${vendor.name} is already recorded.`,
        );
      const { files } = action.email_message_id
        ? await emailFiles(action.email_message_id)
        : { files: [] };
      const result = await createPayableRemote({
        vendorId: vendor.id,
        vendorName: vendor.name,
        paymentType: bill.type,
        totalAmount: total,
        dueDate: bill.dueDate,
        billNumber: bill.billNumber.trim(),
        billDate: bill.billDate || undefined,
        gstAmount: bill.gst ? Number(bill.gst) : undefined,
        projectId: projectId || undefined,
        billFiles: files.map((f) => ({ name: f.name, url: f.ref })),
      });
      if (result.status !== "success" || !result.data)
        throw new Error(result.error ?? "The payable was not saved.");
      addPayable(result.data);
      await remember([
        { type: "payable", id: result.data.id },
        { type: "vendor", id: vendor.id },
      ]);
      await updateAction(action.id, {
        status: "resolved",
        resolved_at: new Date().toISOString(),
        result: {
          payableId: result.data.id,
          billNumber: bill.billNumber.trim(),
          ...(projectId ? { projectId } : {}),
        },
      });
    }, "Payable created");

  const fileUnder = (type: string, id: string, label: string) =>
    run(async () => {
      await remember([
        { type: type as Parameters<typeof linkEmail>[1][number]["type"], id },
      ]);
      await updateAction(action.id, {
        status: "resolved",
        resolved_at: new Date().toISOString(),
        result: { filedUnder: label, recordType: type, recordId: id },
      });
    }, `Filed under ${label}`);

  const records = d.matches ?? [];
  return (
    <div className="space-y-3 border-t border-border pt-3 text-sm">
      {stage && (
        <p>
          Stage: <span className="font-medium">{STAGE_LABEL[stage]}</span>
        </p>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        {facts
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="break-words">{v}</dd>
            </div>
          ))}
      </dl>
      {item.lines.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4">
          {item.lines.map((l, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: read-only list
            <li key={i} className="break-words">
              {lineText(l)}
              {l.quantity != null && (
                <span className="font-medium">
                  {" "}
                  × {l.quantity} {l.unit ?? ""}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {item.notes.map((n) => (
        <p key={`${n.label}${n.value}`} className="break-words">
          <span className="text-muted-foreground">{n.label}: </span>
          {n.value}
        </p>
      ))}
      {records.map((m) => (
        <p key={`${m.type}-${m.id}`} className="break-words">
          Matches {m.label}
          {m.info ? ` (${m.info})` : ""}
        </p>
      ))}
      {d.duplicateOf && (
        <p role="alert" className="font-medium text-warning">
          {d.duplicateOf.label} from this supplier is already recorded (
          {d.duplicateOf.info}).
        </p>
      )}
      {d.drawingRelation === "revision" && (
        <p role="alert" className="font-medium text-warning">
          A drawing with this number is already filed. Filing adds a new one;
          the earlier drawing stays as it is.
        </p>
      )}
      {d.drawingRelation === "duplicate" && (
        <p className="text-warning">
          This drawing and revision look already filed.
        </p>
      )}
      {!!d.openJobs?.length && (
        <p className="text-warning break-words">
          Work still open on the project: {d.openJobs.join("; ")}
        </p>
      )}
      {!!d.attachmentsNotRead?.length && (
        <p className="text-muted-foreground break-words">
          Not read: {d.attachmentsNotRead.join(", ")}
        </p>
      )}
      {!!missing.length && (
        <p className="text-muted-foreground">
          Not stated in the email: {missing.join(", ")}.
        </p>
      )}
      {action.result?.resolution && (
        <p className="break-words">Resolution: {action.result.resolution}</p>
      )}

      {open && item.kind === "enquiry" && (
        <div className="space-y-2">
          {!item.customerId && (
            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">Customer</span>
              <select
                className={SELECT}
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
              >
                <option value="">Choose a customer</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="flex flex-wrap gap-1.5">
            {canCreate(currentUser, "quotations") && (
              <Button
                size="sm"
                onClick={() =>
                  onDraftQuotation({ ...quotationPrefill(action), customerId })
                }
              >
                Create quotation draft
              </Button>
            )}
            {replyButton(
              "Ask for details",
              item.suggestedReply ??
                `Dear Sir/Madam,\n\nThank you for your enquiry.${missing.length ? ` Could you please confirm: ${missing.join(", ")}?` : ""}\n\nRegards,\n${settings?.companyName ?? ""}`,
            )}
          </div>
          <div className="flex gap-1.5">
            <select
              aria-label="Existing quotation"
              className={SELECT}
              value={quotationId}
              onChange={(e) => setQuotationId(e.target.value)}
            >
              <option value="">Or link a quotation already made…</option>
              {quotations
                .filter((q) => !customerId || q.customerId === customerId)
                .map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.qtNo}
                  </option>
                ))}
            </select>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !quotationId}
              onClick={() =>
                void run(
                  () =>
                    linkQuotation(
                      {
                        alertId: action.id,
                        emailMessageId: action.email_message_id,
                        customerId,
                      },
                      quotationId,
                      quotations.find((q) => q.id === quotationId)?.qtNo ?? "",
                    ),
                  "Quotation linked",
                )
              }
            >
              Link
            </Button>
          </div>
        </div>
      )}

      {open &&
        (item.kind === "complaint" || item.kind === "project_update") && (
          <div className="space-y-2">
            {projectPicker}
            <label htmlFor="item-remind" className="block space-y-1">
              <span className="text-xs text-muted-foreground">
                {item.kind === "complaint"
                  ? "Resolve by"
                  : "Remind me on (optional)"}
              </span>
              <Input
                id="item-remind"
                type="date"
                value={remindOn}
                onChange={(e) => setRemindOn(e.target.value)}
              />
            </label>
            {item.kind === "complaint" && action.result?.projectId && (
              <label htmlFor="item-resolution" className="block space-y-1">
                <span className="text-xs text-muted-foreground">
                  What was done about it
                </span>
                <Input
                  id="item-resolution"
                  value={resolution}
                  onChange={(e) => setResolution(e.target.value)}
                />
              </label>
            )}
            {item.kind === "complaint" && projectId && (
              <ProjectQuality
                projectId={projectId}
                onOpen={() => onOpenRecord("project_qms", projectId)}
              />
            )}
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="sm"
                disabled={busy || !projectId}
                onClick={() =>
                  void recordOnProject(
                    item.kind === "project_update" && !remindOn
                      ? "resolved"
                      : "acknowledged",
                  )
                }
              >
                {item.kind === "complaint"
                  ? "Record on project"
                  : "Save to project"}
              </Button>
              {item.kind === "complaint" && action.result?.projectId && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || !resolution.trim()}
                  onClick={() => void recordOnProject("resolved")}
                >
                  Mark resolved
                </Button>
              )}
              {replyButton(
                "Draft reply",
                item.suggestedReply ?? "Dear Sir/Madam,\n\n",
              )}
            </div>
          </div>
        )}

      {open && item.kind === "drawing" && (
        <div className="space-y-2">
          {projectPicker}
          <label htmlFor="item-file-name" className="block space-y-1">
            <span className="text-xs text-muted-foreground">File as</span>
            <Input
              id="item-file-name"
              value={fileName}
              placeholder={drawingFileName(
                item.lines[0],
                email?.subject ?? "Drawing",
              )}
              onChange={(e) => {
                setFileName(e.target.value);
                setSameName(false);
              }}
            />
          </label>
          {canCreate(currentUser, "drawing_editor") && (
            <Button
              size="sm"
              disabled={busy || !projectId}
              onClick={() => void fileDrawing()}
            >
              File drawing
            </Button>
          )}
        </div>
      )}

      {open && item.kind === "finance" && (
        <div className="space-y-2">
          {!d.duplicateOf && canCreate(currentUser, "payables") && (
            <details open={!!item.vendorId && !!item.invoiceNumber}>
              <summary className="cursor-pointer font-medium">
                Record as a supplier bill to pay
              </summary>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <select
                  aria-label="Supplier"
                  className={SELECT}
                  value={bill.vendorId}
                  onChange={(e) =>
                    setBill({ ...bill, vendorId: e.target.value })
                  }
                >
                  <option value="">Supplier</option>
                  {vendors.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="What the bill is for"
                  className={SELECT}
                  value={bill.type}
                  onChange={(e) => setBill({ ...bill, type: e.target.value })}
                >
                  <option value="">What it is for</option>
                  {BILL_TYPES.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
                {(
                  [
                    ["billNumber", "Bill number", "text"],
                    ["billDate", "Bill date", "date"],
                    ["total", "Total", "number"],
                    ["gst", "GST", "number"],
                    ["dueDate", "Due date", "date"],
                  ] as const
                ).map(([key, label, type]) => (
                  <label
                    key={key}
                    htmlFor={`bill-${key}`}
                    className="space-y-1"
                  >
                    <span className="text-xs text-muted-foreground">
                      {label}
                    </span>
                    <Input
                      id={`bill-${key}`}
                      type={type}
                      value={bill[key]}
                      onChange={(e) =>
                        setBill({ ...bill, [key]: e.target.value })
                      }
                    />
                  </label>
                ))}
              </div>
              <Button
                size="sm"
                className="mt-2"
                disabled={busy}
                onClick={() => void createBill()}
              >
                Create payable
              </Button>
            </details>
          )}
          <div className="flex flex-wrap gap-1.5">
            {[...records, ...(d.duplicateOf ? [d.duplicateOf] : [])].map(
              (m) => (
                <Button
                  key={`${m.type}-${m.id}`}
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void fileUnder(m.type, m.id, m.label)}
                >
                  File under {m.label}
                </Button>
              ),
            )}
            {replyButton(
              "Draft reply",
              item.suggestedReply ?? "Dear Sir/Madam,\n\n",
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            Payments and balances are only ever changed by you, on the invoice
            or payable.
          </p>
        </div>
      )}
    </div>
  );
}
