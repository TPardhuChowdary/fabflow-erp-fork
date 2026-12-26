import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  fetchEmailAttachment,
  listEmailAccounts,
} from "@/lib/emailAccountsApi";
import { openPreview } from "@/lib/emailHtml";
import {
  listEmailAttachments,
  listEmailMessages,
} from "@/lib/emailMessagesApi";
import { createEmailOutboundSend } from "@/lib/emailOutboundApi";
import {
  MAX_EMAIL_ATTACHMENT_BYTES,
  fillTemplate,
  isSendable,
  parseAddresses,
  sameNameAttachment,
  suggestSender,
} from "@/lib/share/capabilities";
import { sendDraft } from "@/lib/share/emailSend";
import {
  type CommunicationTemplate,
  type ShareDoc,
  type ShareFile,
  type ShareMethod,
  type ShareSettings,
  type StagedAttachment,
  deleteTemplate,
  getShareSettings,
  listTemplates,
  recordShare,
  saveTemplate,
  stageEmailAttachment,
} from "@/lib/share/shareApi";
import { useStore } from "@/store";
import type {
  EmailAccount,
  EmailAttachment,
  EmailMessage,
  EmailOutboundAttachment,
} from "@/types";
import { Paperclip, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

const canForward = (a: EmailAttachment) =>
  a.processingStatus === "stored" || a.processingStatus === "pending";

export type ComposerMode = "new" | "reply" | "forward";

const fmtSize = (n: number) =>
  n >= 1048576
    ? `${(n / 1048576).toFixed(1)} MB`
    : `${Math.max(1, Math.round(n / 1024))} KB`;

/** To / Cc / Bcc: chips + typing, with contact suggestions from the linked customer/vendor. */
function AddressField(props: {
  label: string;
  value: string[];
  onChange: (v: string[]) => void;
  suggestions?: { name: string; email: string }[];
  id: string;
}) {
  const [text, setText] = useState("");
  const commit = (raw: string) => {
    const { valid, invalid } = parseAddresses(raw);
    if (invalid.length)
      toast.error(`Not a valid email address: ${invalid.join(", ")}`);
    if (valid.length) {
      const have = new Set(props.value.map((v) => v.toLowerCase()));
      props.onChange([
        ...props.value,
        ...valid.filter((v) => !have.has(v.toLowerCase())),
      ]);
    }
    setText("");
  };
  const open = (props.suggestions ?? []).filter(
    (s) => !props.value.some((v) => v.toLowerCase() === s.email.toLowerCase()),
  );
  return (
    <div className="space-y-1">
      <Label htmlFor={props.id}>{props.label}</Label>
      <div className="flex flex-wrap items-center gap-1 rounded-md border px-2 py-1">
        {props.value.map((a) => (
          <Badge key={a} variant="secondary" className="gap-1">
            {a}
            <button
              type="button"
              aria-label={`Remove ${a}`}
              onClick={() => props.onChange(props.value.filter((v) => v !== a))}
            >
              <X className="h-3 w-3" />
            </button>
          </Badge>
        ))}
        <input
          id={props.id}
          className="min-w-[10rem] flex-1 bg-transparent py-1 text-sm outline-none"
          value={text}
          placeholder="name@company.com"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (["Enter", ",", ";", " "].includes(e.key) && text.trim()) {
              e.preventDefault();
              commit(text);
            }
          }}
          onBlur={() => text.trim() && commit(text)}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData("text");
            if (/[,;\s]/.test(pasted.trim())) {
              e.preventDefault();
              commit(pasted);
            }
          }}
        />
      </div>
      {open.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {open.slice(0, 6).map((s) => (
            <button
              key={s.email}
              type="button"
              className="rounded border px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted"
              onClick={() => props.onChange([...props.value, s.email])}
            >
              + {s.name ? `${s.name} ` : ""}&lt;{s.email}&gt;
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface Props {
  docs: ShareDoc[];
  files: Record<string, ShareFile | undefined>;
  mode: ComposerMode;
  onClose: () => void;
  /** Reply to / forward this message (Email Center) instead of searching for one. */
  initialSource?: EmailMessage;
  /** A suggested draft for the person to edit; nothing is sent until they send it. */
  initialDraft?: {
    to?: string[];
    subject?: string;
    body: string;
    /** The mailbox to send from, when the draft continues one it sent. */
    accountId?: string;
  };
}

export default function EmailComposerDialog({
  docs,
  files,
  mode,
  onClose,
  initialSource,
  initialDraft,
}: Props) {
  const settingsStore = useStore((s) => s.settings) as unknown as Record<
    string,
    string
  >;
  const company = settingsStore?.companyName || "";
  const [accounts, setAccounts] = useState<EmailAccount[]>([]);
  const [, setShareSettings] = useState<ShareSettings>({
    linkExpiryDays: 7,
    senderDefaults: {},
  });
  const [templates, setTemplates] = useState<CommunicationTemplate[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState<string[]>([]);
  const [cc, setCc] = useState<string[]>([]);
  const [bcc, setBcc] = useState<string[]>([]);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [included, setIncluded] = useState<Set<string>>(
    new Set(docs.map((d) => d.id)),
  );
  const [extra, setExtra] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [templateName, setTemplateName] = useState("");

  // reply / forward source
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<EmailMessage[]>([]);
  const [source, setSource] = useState<EmailMessage>();
  const [sourceAtts, setSourceAtts] = useState<EmailAttachment[]>([]);
  const [keepAtts, setKeepAtts] = useState<Set<string>>(new Set());
  // Forwarding must not go out while the original's attachments are unknown.
  const [attsState, setAttsState] = useState<"ok" | "loading" | "failed">("ok");

  const first = docs[0];
  const customerName = docs.find((d) => d.customerName)?.customerName ?? "";
  const vars = useMemo(
    () => ({
      doc_type: first?.title.replace(` ${first.number}`, "") ?? "document",
      doc_number: docs.map((d) => d.number).join(", "),
      customer: customerName,
      amount: first?.amountText,
      company,
    }),
    [docs, first, customerName, company],
  );
  const suggestions = useMemo(() => {
    const seen = new Set<string>();
    return docs
      .flatMap((d) => d.contacts ?? [])
      .filter(
        (c) =>
          !seen.has(c.email.toLowerCase()) && seen.add(c.email.toLowerCase()),
      );
  }, [docs]);

  // load accounts, settings, templates once; pick the sender
  useEffect(() => {
    void (async () => {
      const [acc, st, tpl] = await Promise.all([
        listEmailAccounts(),
        getShareSettings(),
        listTemplates(),
      ]);
      const list = acc.status === "success" ? (acc.data ?? []) : [];
      setAccounts(list);
      setShareSettings(st);
      setTemplates(tpl);
      setFrom(
        (cur) =>
          cur ||
          suggestSender(list, first?.type ?? "other", st.senderDefaults)?.id ||
          "",
      );
    })();
  }, [first?.type]);

  // sensible first draft for a NEW email about the document(s)
  useEffect(() => {
    if (mode !== "new") return;
    if (initialDraft) {
      setSubject(initialDraft.subject ?? "");
      setBody(initialDraft.body);
      setTo(initialDraft.to ?? []);
      if (initialDraft.accountId) setFrom(initialDraft.accountId);
      return;
    }
    const what = docs.length === 1 ? first.title : `${docs.length} documents`;
    setSubject(`${what}${company ? ` – ${company}` : ""}`);
    setBody(
      `${customerName ? `Dear ${customerName},` : "Hello,"}\n\nPlease find attached ${what}.\n\nRegards,\n${company}`,
    );
    setTo((cur) =>
      cur.length || !suggestions[0] ? cur : [suggestions[0].email],
    );
    // docs/suggestions are stable for a draft, which is applied as written
  }, [mode, docs, first, company, customerName, suggestions, initialDraft]);

  // reply / forward: search the synced mailbox
  useEffect(() => {
    if (mode === "new") return;
    const t = setTimeout(() => {
      void listEmailMessages({ searchText: search, limit: 15 }).then((r) =>
        setResults(r.status === "success" ? (r.data ?? []) : []),
      );
    }, 250);
    return () => clearTimeout(t);
  }, [mode, search]);

  function pickSource(m: EmailMessage) {
    setSource(m);
    setFrom(m.emailAccountId); // keep the sender identity of the conversation
    const subj = m.subject ?? "";
    if (mode === "reply") {
      setSubject(/^re:/i.test(subj) ? subj : `Re: ${subj}`);
      setTo([m.fromAddress]);
      setBody(
        `${initialDraft?.body ?? ""}\n\nOn ${m.sentAt ? new Date(m.sentAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : ""}, ${m.fromName ?? m.fromAddress} wrote:\n${(
          m.bodyText ??
          m.snippet ??
          ""
        )
          .split("\n")
          .map((l) => `> ${l}`)
          .join("\n")}`,
      );
    } else {
      setSubject(/^fwd?:/i.test(subj) ? subj : `Fwd: ${subj}`);
      setTo([]);
      setBody(
        `\n\n---------- Forwarded message ----------\nFrom: ${m.fromName ? `${m.fromName} <${m.fromAddress}>` : m.fromAddress}\nDate: ${m.sentAt ? new Date(m.sentAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : ""}\nSubject: ${subj}\nTo: ${m.toAddresses.join(", ")}\n\n${m.bodyText ?? m.snippet ?? ""}`,
      );
    }
    setSourceAtts([]);
    setKeepAtts(new Set());
    setAttsState("ok");
    if (m.hasAttachments && mode === "forward") {
      setAttsState("loading");
      void listEmailAttachments(m.id).then((r) => {
        // Show all of them: one that cannot be forwarded must not just vanish.
        const all = r.status === "success" ? (r.data ?? []) : [];
        setSourceAtts(all);
        setKeepAtts(new Set(all.filter(canForward).map((a) => a.id)));
        setAttsState(r.status === "success" ? "ok" : "failed");
      });
    }
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the dialog opens
  useEffect(() => {
    if (initialSource) pickSource(initialSource);
  }, []);

  // A forwarded email that already carries a document's PDF sends that copy, not a second one.
  const kept = sourceAtts.filter((a) => keepAtts.has(a.id));
  const inOriginal = (id: string) =>
    sameNameAttachment(files[id]?.fileName, kept);
  const sharedDocs = docs.filter((d) => included.has(d.id) && files[d.id]);
  const docFiles = sharedDocs.filter((d) => !inOriginal(d.id));
  const totalBytes =
    docFiles.reduce((n, d) => n + (files[d.id]?.blob.size ?? 0), 0) +
    extra.reduce((n, f) => n + f.size, 0) +
    sourceAtts
      .filter((a) => keepAtts.has(a.id))
      .reduce((n, a) => n + (a.sizeBytes ?? 0), 0);
  const sendable = accounts.filter(isSendable);
  const chosen = accounts.find((a) => a.id === from);
  const needsSource = mode !== "new" && !source;
  const replyBlocked =
    mode === "reply" && source && !source.providerInternetMessageId;
  const problem =
    !chosen || !isSendable(chosen)
      ? "Choose a mailbox to send from."
      : attsState !== "ok"
        ? attsState === "loading"
          ? "Loading the original attachments…"
          : "The original attachments could not be listed. Select the email again."
        : needsSource
          ? `Select the email to ${mode === "reply" ? "reply to" : "forward"}.`
          : replyBlocked
            ? "This message has no thread identity, so a reply cannot be threaded. Use Forward or New email."
            : to.length === 0
              ? "Add at least one recipient."
              : !subject.trim()
                ? "Add a subject."
                : totalBytes > MAX_EMAIL_ATTACHMENT_BYTES
                  ? `Attachments are ${fmtSize(totalBytes)}; the limit is ${fmtSize(MAX_EMAIL_ATTACHMENT_BYTES)}.`
                  : sharedDocs.length < included.size
                    ? "A document is still being prepared…"
                    : "";

  async function send() {
    if (problem || !chosen) return;
    setBusy(true);
    try {
      // Listed-only attachments are downloaded now; a failure stops the send.
      for (const a of sourceAtts) {
        if (!keepAtts.has(a.id) || a.processingStatus !== "pending") continue;
        const fetched = await fetchEmailAttachment(a.id);
        if (fetched.status !== "success")
          throw new Error(
            `Could not fetch "${a.filename}" from the mail server: ${fetched.error}`,
          );
      }
      const staged: StagedAttachment[] = [];
      for (const d of docFiles)
        staged.push(await stageEmailAttachment(files[d.id] as ShareFile));
      for (const f of extra)
        staged.push(await stageEmailAttachment({ blob: f, fileName: f.name }));
      const refs: EmailOutboundAttachment[] = [
        ...staged,
        ...sourceAtts
          .filter((a) => keepAtts.has(a.id))
          .map((a) => ({
            type: "email_attachment" as const,
            attachmentId: a.id,
            filename: a.filename,
            mimeType: a.mimeType,
            sizeBytes: a.sizeBytes,
          })),
      ];
      const draft = await createEmailOutboundSend({
        emailAccountId: chosen.id,
        kind: mode,
        replyToMessageId: mode === "reply" ? source?.id : undefined,
        forwardOfMessageId: mode === "forward" ? source?.id : undefined,
        toAddresses: to,
        ccAddresses: cc,
        bccAddresses: bcc,
        subject: subject.trim(),
        bodyText: body,
        attachments: refs,
      });
      if (draft.status !== "success" || !draft.data)
        throw new Error(draft.error ?? "Could not prepare the email.");
      const method: ShareMethod =
        mode === "reply"
          ? "email_reply"
          : mode === "forward"
            ? "email_forward"
            : "email";
      for (const d of sharedDocs)
        await recordShare(d, method, {
          recipient: to.join(", "),
          attachments: [
            {
              filename: files[d.id]?.fileName,
              sizeBytes: inOriginal(d.id)?.sizeBytes ?? files[d.id]?.blob.size,
            },
          ],
          outboundSendId: draft.data.id,
        });
      const outcome = await sendDraft(draft.data.id);
      if (outcome.status === "sent") {
        toast.success("Email sent", { description: outcome.message });
        onClose();
      } else if (outcome.status === "unknown") {
        toast.warning("Send outcome unknown", {
          description: outcome.message,
          duration: 12000,
        });
      } else {
        toast.error("Email was not sent", {
          description: outcome.message,
          duration: 12000,
        });
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not send the email.");
    } finally {
      setBusy(false);
    }
  }

  function applyTemplate(id: string) {
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    setSubject(fillTemplate(t.subject, vars));
    setBody(fillTemplate(t.bodyText, vars));
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent size="lg" className="max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {mode === "new"
              ? "Email"
              : mode === "reply"
                ? "Reply to an email"
                : "Forward an email"}
          </DialogTitle>
          <DialogDescription>
            {docs.length
              ? docs.map((d) => d.title).join(" · ")
              : "No documents attached"}
          </DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-3 text-sm">
          {mode !== "new" && !initialSource && (
            <div className="space-y-1.5 rounded-md border p-2">
              <Label htmlFor="share-email-search">Find the email</Label>
              <Input
                id="share-email-search"
                placeholder="Search subject, sender or text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <ul className="max-h-40 space-y-1 overflow-y-auto">
                {results.map((m) => (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => pickSource(m)}
                      className={`w-full rounded px-2 py-1 text-left text-xs hover:bg-muted ${source?.id === m.id ? "bg-muted" : ""}`}
                    >
                      <span className="font-medium">
                        {m.subject || "(no subject)"}
                      </span>
                      <span className="block text-muted-foreground">
                        {m.fromName ?? m.fromAddress}
                        {m.sentAt
                          ? ` · ${new Date(m.sentAt).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}`
                          : ""}
                        {mode === "reply" && !m.providerInternetMessageId
                          ? " · cannot be threaded"
                          : ""}
                      </span>
                    </button>
                  </li>
                ))}
                {results.length === 0 && (
                  <li className="px-2 text-xs text-muted-foreground">
                    No synced emails found. Mailboxes that failed to sync may
                    have nothing to search.
                  </li>
                )}
              </ul>
            </div>
          )}

          <div className="space-y-1">
            <Label htmlFor="share-from">From</Label>
            <select
              id="share-from"
              className="w-full rounded-md border bg-background px-2 py-1.5"
              value={from}
              disabled={mode === "reply" && !!source}
              onChange={(e) => setFrom(e.target.value)}
            >
              <option value="">Select a mailbox…</option>
              {sendable.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.displayName
                    ? `${a.displayName} <${a.emailAddress}>`
                    : a.emailAddress}
                  {a.status === "sync_failed"
                    ? " (inbox sync failing — sending still works)"
                    : ""}
                </option>
              ))}
            </select>
            {mode === "reply" && source && (
              <p className="text-xs text-muted-foreground">
                Replies go out from the mailbox that received the email.
              </p>
            )}
            {accounts.length > 0 && sendable.length === 0 && (
              <p className="text-xs text-destructive">
                No connected mailbox can send. Reconnect one in Email Center.
              </p>
            )}
          </div>

          <AddressField
            id="share-to"
            label="To"
            value={to}
            onChange={setTo}
            suggestions={suggestions}
          />
          <AddressField
            id="share-cc"
            label="Cc"
            value={cc}
            onChange={setCc}
            suggestions={suggestions}
          />
          <AddressField
            id="share-bcc"
            label="Bcc"
            value={bcc}
            onChange={setBcc}
            suggestions={suggestions}
          />

          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[12rem] flex-1 space-y-1">
              <Label htmlFor="share-template">Template</Label>
              <select
                id="share-template"
                className="w-full rounded-md border bg-background px-2 py-1.5"
                defaultValue=""
                onChange={(e) => applyTemplate(e.target.value)}
              >
                <option value="">Choose a template…</option>
                {templates
                  .filter((t) => !t.docType || t.docType === first?.type)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
              </select>
            </div>
            <Input
              aria-label="New template name"
              className="w-40"
              placeholder="Save as template…"
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
            />
            <Button
              type="button"
              variant="outline"
              disabled={!templateName.trim()}
              onClick={() =>
                saveTemplate({
                  name: templateName.trim(),
                  docType: first?.type,
                  subject,
                  bodyText: body,
                })
                  .then(async () => {
                    setTemplates(await listTemplates());
                    setTemplateName("");
                    toast.success("Template saved");
                  })
                  .catch((e: Error) => toast.error(e.message))
              }
            >
              Save
            </Button>
            {templates.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                title="Delete the selected template"
                onClick={() => {
                  const sel = document.getElementById(
                    "share-template",
                  ) as HTMLSelectElement | null;
                  if (sel?.value)
                    void deleteTemplate(sel.value).then(async () =>
                      setTemplates(await listTemplates()),
                    );
                }}
              >
                Delete
              </Button>
            )}
          </div>

          <div className="space-y-1">
            <Label htmlFor="share-subject">Subject</Label>
            <Input
              id="share-subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="share-body">Message</Label>
            <Textarea
              id="share-body"
              rows={8}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </div>

          <div className="space-y-1.5 rounded-md border p-2">
            <div className="flex items-center justify-between">
              <span className="font-medium">Attachments</span>
              <span
                className={`text-xs ${totalBytes > MAX_EMAIL_ATTACHMENT_BYTES ? "text-destructive" : "text-muted-foreground"}`}
              >
                {fmtSize(totalBytes)} of {fmtSize(MAX_EMAIL_ATTACHMENT_BYTES)}
              </span>
            </div>
            {docs.map((d) => (
              <div key={d.id} className="flex items-center gap-2 text-xs">
                <Checkbox
                  id={`att-${d.id}`}
                  checked={included.has(d.id) && !inOriginal(d.id)}
                  disabled={!!inOriginal(d.id)}
                  onCheckedChange={(c) =>
                    setIncluded((s) => {
                      const n = new Set(s);
                      c ? n.add(d.id) : n.delete(d.id);
                      return n;
                    })
                  }
                />
                <Paperclip className="h-3 w-3" />
                <label
                  htmlFor={`att-${d.id}`}
                  className="min-w-0 flex-1 truncate"
                >
                  {files[d.id]?.fileName ?? d.fileName}
                  {inOriginal(d.id) && (
                    <span className="text-muted-foreground">
                      {" "}
                      (not added again: attached from the original email)
                    </span>
                  )}
                </label>
                <span className="text-muted-foreground">
                  {files[d.id]
                    ? fmtSize(files[d.id]?.blob.size ?? 0)
                    : "preparing…"}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2"
                  disabled={!files[d.id]}
                  onClick={() => {
                    const f = files[d.id] as ShareFile;
                    openPreview(f.blob, f.fileName);
                  }}
                >
                  Preview
                </Button>
              </div>
            ))}
            {sourceAtts.map((a) => (
              <div key={a.id} className="flex items-center gap-2 text-xs">
                <Checkbox
                  id={`src-${a.id}`}
                  checked={keepAtts.has(a.id)}
                  disabled={!canForward(a)}
                  onCheckedChange={(c) =>
                    setKeepAtts((s) => {
                      const n = new Set(s);
                      c ? n.add(a.id) : n.delete(a.id);
                      return n;
                    })
                  }
                />
                <Paperclip className="h-3 w-3" />
                <label
                  htmlFor={`src-${a.id}`}
                  className="min-w-0 flex-1 truncate"
                >
                  {a.filename}{" "}
                  <span className="text-muted-foreground">
                    {canForward(a)
                      ? "(from the original email)"
                      : "(cannot be forwarded from here)"}
                  </span>
                </label>
                <span className="text-muted-foreground">
                  {a.sizeBytes ? fmtSize(a.sizeBytes) : ""}
                </span>
              </div>
            ))}
            {extra.map((f, i) => (
              <div
                key={`${f.name}-${i}`}
                className="flex items-center gap-2 text-xs"
              >
                <Paperclip className="h-3 w-3" />
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                <span className="text-muted-foreground">{fmtSize(f.size)}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2"
                  onClick={() => openPreview(f, f.name)}
                >
                  Preview
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2"
                  onClick={() => setExtra((e) => e.filter((_, j) => j !== i))}
                >
                  Remove
                </Button>
              </div>
            ))}
            <label className="inline-block cursor-pointer text-xs text-primary underline">
              Add more files…
              <input
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  setExtra((cur) => [
                    ...cur,
                    ...Array.from(e.target.files ?? []),
                  ]);
                  e.target.value = "";
                }}
              />
            </label>
          </div>
        </div>

        <DialogFooter className="sticky bottom-0 items-center gap-2 bg-background pt-2 sm:justify-between">
          <span className="text-xs text-destructive">{problem}</span>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!!problem || busy}
              onClick={() => void send()}
            >
              {busy ? "Sending…" : "Send email"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
