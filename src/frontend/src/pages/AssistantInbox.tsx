// What the assistant has brought to a person's attention, and what was done.

import { useAuth } from "@/AuthContext";
import { EmailHtmlFrame } from "@/components/EmailHtmlFrame";
import { Briefing } from "@/components/assistant/Briefing";
import { ItemReview } from "@/components/assistant/ItemReview";
import { PoReview } from "@/components/assistant/PoReview";
import {
  briefingRequested,
  clearBriefingRequest,
  onOpenBriefing,
} from "@/components/assistant/useBriefingNotice";
import { ConversationBar } from "@/components/email/ConversationBar";
import EmailComposerDialog from "@/components/share/EmailComposerDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  type ActionEvent,
  type ActionTab,
  type AssistantAction,
  acknowledgedAt,
  listActionEvents,
  listActions,
  listAssignees,
  markActionsRead,
  messageTiming,
  updateAction,
} from "@/lib/assistantApi";
import {
  KIND_LABEL,
  type QuotationPrefill,
  STAGE_LABEL,
  listStages,
} from "@/lib/assistantWorkflows";
import { todayIST } from "@/lib/businessDate";
import { fetchEmailAttachment } from "@/lib/emailAccountsApi";
import {
  getEmailAttachmentSignedUrl,
  getEmailMessage,
  listEmailAttachments,
} from "@/lib/emailMessagesApi";
import type { EmailAttachment, EmailMessage } from "@/types";
import { Paperclip, Reply } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

const SELECT = "h-8 rounded-md border border-input bg-background px-2 text-sm";
// stable references: the composer re-applies its first draft when these change
const NO_DOCS: never[] = [];
const NO_FILES: Record<string, never> = {};
const TABS: Array<{ id: ActionTab; label: string }> = [
  { id: "pending", label: "Pending" },
  { id: "postponed", label: "Postponed" },
  { id: "history", label: "History" },
];
const TONE = {
  critical: "bg-destructive",
  high: "bg-warning",
  medium: "bg-primary",
  low: "bg-muted-foreground",
};
const EVENT: Record<string, string> = {
  created: "Raised by the assistant",
  confirmed: "Confirmed",
  done: "Marked done",
  rejected: "Rejected",
  acknowledged: "Acknowledged",
  reopened: "Reopened",
  assigned: "Assigned",
  postponed: "Postponed",
  edited: "Edited",
  also_received: "The same order arrived again",
};
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "short",
  });
const gap = (from: string, to: string) => {
  const minutes = Math.round((Date.parse(to) - Date.parse(from)) / 60000);
  return minutes < 1
    ? "under a minute"
    : minutes < 120
      ? `${minutes} min`
      : `${Math.round(minutes / 60)} h`;
};
const kindLabel = (a: AssistantAction) =>
  KIND_LABEL[a.kind] ?? a.issue_type.replace(/_/g, " ");

export function AssistantInbox({
  onOpenEmail,
  onOpenRecord,
  onDraftQuotation,
}: {
  onOpenEmail: (messageId: string) => void;
  onOpenRecord: (type: string, id: string) => void;
  onDraftQuotation: (prefill: QuotationPrefill) => void;
}) {
  const [tab, setTab] = useState<ActionTab>("pending");
  const [briefing, setBriefing] = useState(briefingRequested);
  useEffect(() => {
    clearBriefingRequest();
    return onOpenBriefing(() => setBriefing(true));
  }, []);
  const [kind, setKind] = useState("");
  const [search, setSearch] = useState("");
  const [stages, setStages] = useState<Map<string, string>>(new Map());
  const [actions, setActions] = useState<AssistantAction[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const { currentUser } = useAuth();

  const load = useCallback(async () => {
    try {
      setActions(await listActions(tab));
      setStages(await listStages().catch(() => new Map()));
      setError("");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not load the inbox.",
      );
    } finally {
      setLoading(false);
    }
  }, [tab]);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [load]);

  const selected = actions.find((a) => a.id === selectedId) ?? null;
  const needle = search.trim().toLowerCase();
  const shown = actions.filter(
    (a) =>
      (!kind || a.kind === kind) &&
      (!needle ||
        `${a.summary} ${kindLabel(a)} ${a.matched_records.map((r) => r.label).join(" ")}`
          .toLowerCase()
          .includes(needle)),
  );
  const open = (a: AssistantAction) => {
    setSelectedId(a.id);
    if (currentUser && !a.read_by.includes(currentUser.id)) {
      void markActionsRead([a.id]).then(() => {
        window.dispatchEvent(new Event("assistant-read"));
        setActions((all) =>
          all.map((x) =>
            x.id === a.id
              ? { ...x, read_by: [...x.read_by, currentUser.id] }
              : x,
          ),
        );
      });
    }
  };

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">Assistant Inbox</h1>
        <p className="text-sm text-muted-foreground">
          What the assistant found in your mailboxes. Nothing is recorded or
          sent until you confirm it.
        </p>
      </div>
      <div className="flex gap-1" role="tablist">
        {TABS.map((t) => (
          <Button
            key={t.id}
            role="tab"
            aria-selected={!briefing && tab === t.id}
            size="sm"
            variant={!briefing && tab === t.id ? "default" : "outline"}
            onClick={() => {
              setBriefing(false);
              setTab(t.id);
              setSelectedId(null);
              setLoading(true);
            }}
          >
            {t.label}
          </Button>
        ))}
        <Button
          role="tab"
          aria-selected={briefing}
          size="sm"
          variant={briefing ? "default" : "outline"}
          onClick={() => setBriefing(true)}
        >
          Briefing
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {briefing && (
        <Briefing
          onOpen={(type, id) => {
            if (type === "email") return onOpenEmail(id);
            if (type !== "action") return onOpenRecord(type, id);
            setBriefing(false);
            setTab("pending");
            setKind("");
            setSearch("");
            setSelectedId(id);
          }}
        />
      )}
      {!briefing && (
        <div className="flex flex-wrap gap-1.5">
          <div className="w-48">
            <select
              aria-label="Category"
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              value={kind}
              onChange={(e) => setKind(e.target.value)}
            >
              <option value="">All categories</option>
              {Object.entries(KIND_LABEL).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
              <option value="alert">Other alerts</option>
            </select>
          </div>
          <div className="w-full sm:w-64">
            <Input
              type="search"
              aria-label="Search items"
              placeholder="Search"
              className="h-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
      )}
      <div
        className={`${briefing ? "hidden" : "grid"} gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]`}
      >
        <ul className={`space-y-1.5 ${selected ? "hidden lg:block" : ""}`}>
          {!loading && !shown.length && !error && (
            <li className="rounded-md border border-border p-4 text-sm text-muted-foreground">
              {tab === "pending"
                ? "Nothing is waiting for you."
                : "Nothing here."}
            </li>
          )}
          {shown.map((a) => {
            const unread =
              tab !== "history" &&
              currentUser &&
              !a.read_by.includes(currentUser.id);
            return (
              <li key={a.id}>
                <button
                  type="button"
                  onClick={() => open(a)}
                  aria-current={a.id === selectedId || undefined}
                  className={`w-full rounded-md border p-2.5 text-left text-sm hover:bg-muted/50 ${a.id === selectedId ? "border-primary" : "border-border"}`}
                >
                  <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    <span
                      className={`h-2 w-2 rounded-full ${TONE[a.severity]}`}
                    />
                    <span className="capitalize">
                      {a.severity} · {kindLabel(a)}
                    </span>
                    {a.assigned_to === currentUser?.id && <span>· yours</span>}
                    {a.due_date && <span>· due {a.due_date}</span>}
                    {stages.get(a.id) && (
                      <span>· {STAGE_LABEL[stages.get(a.id)!]}</span>
                    )}
                    {unread && (
                      <span className="ml-auto font-semibold text-primary">
                        New
                      </span>
                    )}
                  </span>
                  <span
                    className={`mt-1 line-clamp-2 ${unread ? "font-medium" : ""}`}
                  >
                    {a.summary}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {selected && !briefing && (
          <Detail
            key={selected.id}
            action={selected}
            stage={stages.get(selected.id)}
            onDraftQuotation={onDraftQuotation}
            onBack={() => setSelectedId(null)}
            onChanged={() => {
              void load();
              window.dispatchEvent(new Event("assistant-read"));
            }}
            onOpenEmail={onOpenEmail}
            onOpenRecord={onOpenRecord}
          />
        )}
      </div>
    </div>
  );
}

function Detail({
  action,
  stage,
  onBack,
  onChanged,
  onOpenEmail,
  onOpenRecord,
  onDraftQuotation,
}: {
  action: AssistantAction;
  stage?: string;
  onDraftQuotation: (prefill: QuotationPrefill) => void;
  onBack: () => void;
  onChanged: () => void;
  onOpenEmail: (messageId: string) => void;
  onOpenRecord: (type: string, id: string) => void;
}) {
  const [email, setEmail] = useState<EmailMessage | null>(null);
  const [emailError, setEmailError] = useState("");
  const [attachments, setAttachments] = useState<EmailAttachment[]>([]);
  const [preview, setPreview] = useState<{
    url: string;
    name: string;
    image: boolean;
  } | null>(null);
  const [events, setEvents] = useState<ActionEvent[]>([]);
  const [people, setPeople] = useState<Array<{ id: string; name: string }>>([]);
  const [acknowledged, setAcknowledged] = useState<string | null | undefined>(
    undefined,
  );
  const [timing, setTiming] =
    useState<Awaited<ReturnType<typeof messageTiming>>>(null);
  const open = action.status === "new" || action.status === "acknowledged";
  const messageId = action.email_message_id;
  const [draft, setDraft] = useState<{
    to?: string[];
    subject?: string;
    body: string;
    isNew?: boolean;
    accountId?: string;
  } | null>(null);

  useEffect(() => {
    void listAssignees(action.email_account_id)
      .then(setPeople)
      .catch(() => setPeople([]));
    if (!messageId) return;
    void getEmailMessage(messageId).then((r) => {
      if (r.status === "success" && r.data) {
        setEmail(r.data);
        if (action.kind === "customer_po")
          void acknowledgedAt(r.data)
            .then(setAcknowledged)
            .catch(() => {});
      } else setEmailError(r.error ?? "The email could not be opened.");
    });
    void listEmailAttachments(messageId).then((r) =>
      setAttachments(r.data ?? []),
    );
    void messageTiming(messageId).then(setTiming);
  }, [action.email_account_id, action.kind, messageId]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload history after a change
  useEffect(() => {
    void listActionEvents(action.id)
      .then(setEvents)
      .catch(() => setEvents([]));
  }, [action.id, action.updated_at]);

  const change = async (
    patch: Parameters<typeof updateAction>[1],
    done: string,
  ) => {
    try {
      await updateAction(action.id, patch);
      toast.success(done);
      onChanged();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not update this item.",
      );
    }
  };

  const show = async (a: EmailAttachment) => {
    let path = a.storagePath;
    if (a.processingStatus !== "stored") {
      const fetched = await fetchEmailAttachment(a.id);
      if (fetched.status !== "success" || !fetched.data)
        return toast.error(fetched.error ?? "Could not fetch the file.");
      path = fetched.data.storagePath;
    }
    const url = await getEmailAttachmentSignedUrl(path);
    if (url.status !== "success" || !url.data)
      return toast.error(url.error ?? "Could not open the file.");
    const image = !!a.mimeType?.startsWith("image/");
    if (image || a.mimeType === "application/pdf")
      setPreview({ url: url.data, name: a.filename, image });
    else window.open(url.data, "_blank", "noopener");
  };

  const name = (id: unknown) =>
    people.find((p) => p.id === id)?.name ?? "someone";
  // once dealt with, the suggested projects are noise: show what was chosen
  const allRecords = [
    ...action.matched_records
      .filter((r) => open || r.type !== "project")
      .map((r) => ({
        type: r.type,
        id: r.id,
        text: `${r.type.replace(/_/g, " ")}: ${r.label}`,
      })),
    ...(action.result.projectId
      ? [
          {
            type: "project",
            id: action.result.projectId,
            text: "Open the project",
          },
        ]
      : []),
    ...(action.result.masterPoId
      ? [
          {
            type: "customer_po",
            id: action.result.masterPoId,
            text: "Open the recorded PO",
          },
        ]
      : []),
  ];
  // a confirmed project is also a suggested one: one button, the named one
  const records = allRecords.filter(
    (r, i) =>
      allRecords.findIndex((x) => x.type === r.type && x.id === r.id) === i,
  );

  return (
    <section className="min-w-0 space-y-3 rounded-md border border-border p-3">
      <Button size="sm" variant="ghost" className="lg:hidden" onClick={onBack}>
        ← Back to the list
      </Button>
      <p className="text-sm font-medium">{action.summary}</p>
      {open && action.recommended_action && (
        <p className="text-sm text-muted-foreground">
          {action.recommended_action}
        </p>
      )}

      {open && (
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-muted-foreground">
            Priority{" "}
            <select
              className={SELECT}
              value={action.severity}
              onChange={(e) =>
                void change(
                  { severity: e.target.value as AssistantAction["severity"] },
                  "Priority changed",
                )
              }
            >
              {["critical", "high", "medium", "low"].map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label
            htmlFor="assistant-due"
            className="text-xs text-muted-foreground"
          >
            Due{" "}
            <Input
              id="assistant-due"
              type="date"
              className="inline-block h-8 w-36"
              value={action.due_date ?? ""}
              onChange={(e) =>
                void change(
                  { due_date: e.target.value || null },
                  "Due date changed",
                )
              }
            />
          </label>
          <label className="text-xs text-muted-foreground">
            Assigned to{" "}
            <select
              className={SELECT}
              value={action.assigned_to ?? ""}
              onChange={(e) =>
                void change({ assigned_to: e.target.value || null }, "Assigned")
              }
            >
              <option value="">Nobody</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label
            htmlFor="assistant-postpone"
            className="text-xs text-muted-foreground"
          >
            Postpone to{" "}
            <Input
              id="assistant-postpone"
              type="date"
              className="inline-block h-8 w-36"
              min={todayIST()}
              value={action.postponed_until ?? ""}
              onChange={(e) =>
                void change(
                  { postponed_until: e.target.value || null },
                  e.target.value ? "Postponed" : "Back in Pending",
                )
              }
            />
          </label>
          {action.kind !== "customer_po" && (
            <Button
              size="sm"
              onClick={() =>
                void change(
                  { status: "resolved", resolved_at: new Date().toISOString() },
                  "Marked done",
                )
              }
            >
              Done
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={() => void change({ status: "rejected" }, "Rejected")}
          >
            Reject
          </Button>
        </div>
      )}

      {records.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {records.map((r) => (
            <Button
              key={`${r.type}-${r.id}`}
              size="sm"
              variant="outline"
              className="h-auto min-h-7 max-w-full whitespace-normal break-words text-left"
              onClick={() => onOpenRecord(r.type, r.id)}
            >
              {r.text}
            </Button>
          ))}
        </div>
      )}

      {action.kind === "customer_po" && action.details.po && open && email && (
        <PoReview action={action} email={email} onDone={onChanged} />
      )}

      {action.kind !== "customer_po" && action.kind !== "alert" && (
        <ItemReview
          action={action}
          email={email}
          stage={stage}
          onDone={onChanged}
          onDraftQuotation={onDraftQuotation}
          onOpenRecord={onOpenRecord}
          onReply={setDraft}
        />
      )}
      {draft && (
        <EmailComposerDialog
          docs={NO_DOCS}
          files={NO_FILES}
          mode={draft.isNew ? "new" : "reply"}
          initialSource={draft.isNew ? undefined : (email ?? undefined)}
          initialDraft={draft}
          onClose={() => setDraft(null)}
        />
      )}

      {messageId && (
        <div className="space-y-2 border-t border-border pt-3">
          {emailError && (
            <p className="text-sm text-muted-foreground">{emailError}</p>
          )}
          {email && (
            <>
              <div className="flex flex-wrap items-start gap-2">
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-medium break-words">
                    {email.subject || "(no subject)"}
                  </p>
                  <p className="text-xs text-muted-foreground break-all">
                    {email.fromName} &lt;{email.fromAddress}&gt;
                  </p>
                  {timing?.sentAt && (
                    <p className="text-xs text-muted-foreground">
                      Sent {when(timing.sentAt)}
                      {timing.receivedAt &&
                        ` · reached the mail server after ${gap(timing.sentAt, timing.receivedAt)}`}
                      {` · in FabFlow ${gap(timing.receivedAt ?? timing.sentAt, timing.storedAt)} later`}
                    </p>
                  )}
                  {action.kind === "customer_po" &&
                    acknowledged !== undefined && (
                      <p
                        className={`text-xs ${acknowledged ? "text-muted-foreground" : "text-warning font-medium"}`}
                      >
                        {acknowledged
                          ? `Acknowledged ${when(acknowledged)}`
                          : "Not acknowledged yet"}
                      </p>
                    )}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onOpenEmail(email.id)}
                >
                  <Reply className="w-3.5 h-3.5 mr-1" /> Open and reply
                </Button>
              </div>
              {/* an open PO has its own customer picker and "remember sender" */}
              {!(open && action.kind === "customer_po") && (
                <ConversationBar message={email} onStateChange={() => {}} />
              )}
              <div className="max-h-80 overflow-auto rounded-md border border-border p-2">
                {email.bodyHtml ? (
                  <EmailHtmlFrame html={email.bodyHtml} />
                ) : (
                  <p className="text-sm whitespace-pre-wrap">
                    {email.bodyText}
                  </p>
                )}
              </div>
              {attachments.map((a) => (
                <Button
                  key={a.id}
                  size="sm"
                  variant="ghost"
                  className="h-auto min-h-7 max-w-full whitespace-normal break-words text-left"
                  onClick={() => void show(a)}
                >
                  <Paperclip className="w-3.5 h-3.5 mr-1" /> {a.filename}
                </Button>
              ))}
              {preview && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <a
                      className="underline"
                      href={preview.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {preview.name}
                    </a>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6"
                      onClick={() => setPreview(null)}
                    >
                      Close
                    </Button>
                  </div>
                  {preview.image ? (
                    <img
                      src={preview.url}
                      alt={preview.name}
                      className="max-h-[32rem] max-w-full"
                    />
                  ) : (
                    <iframe
                      src={preview.url}
                      title={preview.name}
                      className="h-[32rem] w-full rounded-md border border-border"
                    />
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {events.length > 0 && (
        <ul className="border-t border-border pt-2 text-xs text-muted-foreground">
          {events.map((e) => (
            <li key={e.id}>
              {when(e.created_at)} · {EVENT[e.event] ?? e.event}
              {e.event === "assigned" && e.detail.to
                ? ` to ${name(e.detail.to)}`
                : ""}
              {e.event === "postponed" && e.detail.until
                ? ` to ${String(e.detail.until)}`
                : ""}
              {e.actor ? ` by ${name(e.actor)}` : ""}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
