// Universal Email Integration (see chat) — the Generic IMAP/SMTP adapter.
// Covers any standards-compliant provider: Hostinger, cPanel mail, Zoho
// (where generic access is permitted), and technically Gmail/Microsoft
// too via an app password, though those two have their own native OAuth
// adapters (googleAdapter.ts/microsoftAdapter.ts) as the preferred path.
//
// Uses ImapFlow, Nodemailer, and mailparser via Deno's native `npm:`
// specifier support (confirmed working — this adapter has been exercised
// against a real Hostinger mailbox, see the Phase 1B deployment report)
// rather than hand-rolling the IMAP/SMTP/MIME wire protocols from scratch —
// these are the standard, battle-tested Node libraries for exactly this
// job; a bespoke IMAP/MIME client here would be strictly worse engineering
// (more code, less tested, more edge cases silently wrong) for zero real
// benefit.

// Phase 9G cold-start fix: these three were static top-level value imports
// (real network/compile work done during isolate BOOT, before Deno.serve
// even starts listening). Live evidence (natural pg_cron ticks vs manual
// invocations — see the Phase 9G investigation report) points at a
// cold-isolate crash during ImapFlow's first real connection, severe
// enough to bypass this file's own try/catch entirely; converting to
// dynamic imports (below, at each actual use site) moves that cost into
// the per-REQUEST budget instead of the isolate's boot budget. Only the
// TYPE is still imported statically — `import type` is fully erased at
// compile time, zero runtime cost, so this changes nothing about typing.
import type { ImapFlow } from "npm:imapflow@1";
import type {
  EmailAdapterMessage,
  EmailProviderAdapter,
  EmailProviderCredentials,
  ListMessagesOptions,
  ListMessagesResult,
  SendMessageInput,
} from "./emailAdapter.ts";

export interface ImapSmtpCredentials extends EmailProviderCredentials {
  imapHost: string;
  imapPort: number;
  imapEncryption: "ssl" | "starttls" | "none";
  smtpHost: string;
  smtpPort: number;
  smtpEncryption: "ssl" | "starttls" | "none";
  username: string;
  password: string;
}

function isImapSmtpCreds(
  creds: EmailProviderCredentials,
): creds is ImapSmtpCredentials {
  return (
    typeof creds.imapHost === "string" && typeof creds.password === "string"
  );
}

// Live-verified need (see the Phase 1B deployment report): a stalled read
// on a real IMAP connection — a single slow/large message, a network path
// hiccup — can block `for await` indefinitely, since a deadline counter
// inside the loop only gets a chance to check anything BETWEEN
// already-yielded items. This wraps the whole operation so MY code stops
// waiting after `ms` regardless — now genuinely, not just from this file's
// own point of view.
//
// Phase 9G fix: this used to be a pure race — on timeout, only the
// RETURNED promise rejected; `work` itself (the real IMAP connection,
// in-flight fetch, and pending parse) kept running in the background,
// unbounded, forever. Live evidence confirmed this directly: a
// diagnostic checkpoint from an abandoned attempt was observed landing
// in the database well AFTER this exact timeout had already fired and
// been reported to the caller (see the Phase 9G investigation reports).
// client.close() is ImapFlow's own real, public, SYNCHRONOUS API
// (verified against the installed imapflow@1.7.8 source: it immediately
// rejects the in-flight command via requestTagMap and tears down the
// socket — see lib/imap-flow.js's own close()) — calling it here makes
// this a genuine abort, not just an abandonment.
//
// Known residual risk, disclosed rather than hidden: this reintroduces
// the general SHAPE of a pattern openImapClient's own comment already
// flagged as historically dangerous — an external close() call racing
// with ImapFlow's internal cleanup once caused an uncaught "Already
// logged out" exception from deep inside the library, invisible to any
// try/catch here. That trace pointed specifically at automatic IDLE/
// session-keepalive machinery re-authenticating after logout(), which
// disableAutoIdle (already set in openImapClient) is believed to fully
// prevent — this file's `settled` guard also ensures this close() can
// never fire after `work` has already settled normally, closing the
// other half of the original race. Still: if an uncaught
// "Already logged out"-style exception or isolate crash reappears, this
// is the first place to look.
// Live-verified gap (this pass): calling client.close() alone was not
// enough. imapListMessages's own per-message loop wraps EACH message's
// fetch in a try/catch specifically so one bad message never aborts the
// whole sync — but that same catch also silently swallowed the
// rejection this close() caused, and the loop just moved on to the NEXT
// message on the now-dead connection. Live evidence: checkpoints for
// messages AFTER the one in flight when the timeout fired were still
// recorded, with empty bodies, as if they'd been legitimately processed.
// An explicit AbortSignal — checked at the TOP of every loop iteration,
// not inferred from whatever exception a dead socket happens to produce —
// is what actually stops the loop, regardless of how a closed ImapFlow
// client behaves for a fetch issued after close().
// Live-verified need (this pass, second finding): a plain race that
// rejects the INSTANT the timer fires can never satisfy "already-
// processed messages survive a timeout" on its own — `work`'s own
// graceful, non-throwing partial-result return (see imapListMessages'
// pass2StoppedEarly logic) only happens on ITS next microtask
// continuation, strictly AFTER this timer's synchronous callback has
// already rejected. The two-step design below fixes that ordering: firing
// the timer only ABORTS (signals + closes the socket) rather than
// rejecting outright, giving `work` a brief grace window to notice the
// abort and resolve normally with whatever it already has. Only if
// `work` still hasn't settled after that grace window does this reject —
// a genuine last-resort backstop for an abort that somehow didn't
// actually stop the operation, not the primary signal for the common case.
const ABORT_GRACE_MS = 3_000;

export function withHardTimeout<T>(
  client: ImapFlow,
  controller: AbortController,
  work: Promise<T>,
  ms: number,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let hardKillTimer: ReturnType<typeof setTimeout> | undefined;
    const abortTimer = setTimeout(() => {
      if (settled) return;
      controller.abort();
      try {
        client.close();
      } catch {
        // already closed / never fully opened
      }
      hardKillTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error(`IMAP operation timed out after ${ms}ms`));
      }, ABORT_GRACE_MS);
    }, ms);
    work.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(abortTimer);
        clearTimeout(hardKillTimer);
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(abortTimer);
        clearTimeout(hardKillTimer);
        reject(err);
      },
    );
  });
}

async function openImapClient(creds: ImapSmtpCredentials): Promise<ImapFlow> {
  const { ImapFlow } = await import("npm:imapflow@1");
  const client = new ImapFlow({
    host: creds.imapHost,
    port: creds.imapPort,
    secure: creds.imapEncryption === "ssl",
    auth: { user: creds.username, pass: creds.password },
    logger: false,
    // Live-verified fix (see the Phase 1B deployment report): bounding a
    // slow operation by externally calling client.close() from OUTSIDE
    // ImapFlow's own control flow (this file's earlier withHardTimeout
    // approach) raced with ImapFlow's own internal cleanup and threw an
    // UNCAUGHT "Already logged out" exception from deep inside the
    // library — invisible to any try/catch or Promise.race in this file,
    // since it isn't a rejection on any promise being awaited here. Using
    // ImapFlow's OWN timeout options instead lets it fail its operations
    // gracefully, as a normal rejected promise this code can actually
    // catch.
    socketTimeout: 20_000,
    greetingTimeout: 15_000,
    // Live-verified fix (see the Phase 1B deployment report): the
    // "Already logged out" crash (authenticate() called from
    // startSession(), unprompted by any call this file makes) recurred
    // even after the socketTimeout fix above — its trace points to
    // ImapFlow's own automatic IDLE/session-keepalive machinery trying to
    // re-authenticate internally sometime after this code has already
    // called logout(). This adapter is polling-based by design
    // (capabilities.push is false — nothing here ever needs IMAP IDLE),
    // so disabling it entirely removes the actual trigger rather than
    // continuing to chase its symptom. Previously only applied when
    // imapEncryption === "none" (conflated with an unrelated STARTTLS
    // concern) — always on now, since IDLE is never wanted here
    // regardless of encryption mode.
    disableAutoIdle: true,
    // Inflating a compressed stream costs CPU the worker does not have, and
    // "unexpected end of file" on one mailbox is zlib's own error text.
    disableCompression: true,
    // Phase 9G diagnostic fix (see the investigation report): the natural
    // pg_cron/pg_net invocation path has been VERIFIED to crash the whole
    // isolate specifically inside ImapFlow's own client.connect() call —
    // Node's real tls.connect()/net.connect(), running through Deno's
    // Node-compat shim, not fetch() (already proven working fine under
    // the identical pg_net path via a separate diagnostic). `tls` here is
    // spread directly into the options object ImapFlow hands to that
    // underlying connect() call (confirmed by reading imapflow@1.7.8's
    // own source), so `family: 4` forces IPv4 resolution — a standard
    // mitigation for dual-stack DNS/IPv6 connect issues in Node-compat
    // socket shims. `as any` because @types/imapflow's own `tls?`
    // declaration is narrower (Node's tls.ConnectionOptions) than what
    // ImapFlow actually forwards to net.connect()/tls.connect() at
    // runtime — `family` is a real, valid option on both, just not
    // reflected in the shipped .d.ts. Hypothesis under live test, not yet
    // confirmed; safe to remove (revert this one field) if it doesn't
    // change the outcome.
    // deno-lint-ignore no-explicit-any
    tls: { family: 4 } as any,
  });
  // A socket error after login is emitted as an event. With no listener it
  // kills the whole worker instead of failing the pending command.
  client.on("error", (err: Error) => console.error("IMAP connection error:", err.message));
  return client;
}

// Sync downloads ONLY the text parts of a message, never its raw source:
// pulling and MIME-parsing whole messages (attachments included) is what got
// the worker killed for exceeding its resource limits. Attachments are only
// listed here (from bodyStructure) and fetched later, one at a time, on demand.
const MAX_TEXT_PART_BYTES = 512 * 1024; // per text/plain or text/html part;
// the full message always stays on the mail server.

interface BodyNode {
  part?: string;
  type?: string; // ImapFlow gives the full "type/subtype"
  disposition?: string;
  dispositionParameters?: Record<string, string>;
  parameters?: Record<string, string>;
  size?: number;
  childNodes?: BodyNode[];
}

function filenameOf(node: BodyNode): string | undefined {
  return node.dispositionParameters?.filename ?? node.parameters?.name;
}

/** Part numbers of the first plain and first HTML body, skipping attachments. */
export function findTextParts(
  node: BodyNode | undefined,
  found: { plain?: string; html?: string } = {},
): { plain?: string; html?: string } {
  if (!node || node.disposition === "attachment" || filenameOf(node)) return found;
  // A single-part message has no part number; IMAP calls its body "1".
  if (node.type === "text/plain") found.plain ??= node.part ?? "1";
  if (node.type === "text/html") found.html ??= node.part ?? "1";
  for (const child of node.childNodes ?? []) findTextParts(child, found);
  return found;
}

function htmlToText(html: string): string {
  const entities: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (_, e) => entities[e])
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

async function downloadText(client: ImapFlow, uid: number, part: string): Promise<string> {
  // ImapFlow undoes the transfer encoding and converts the charset to UTF-8.
  const { content } = await client.download(String(uid), part, {
    uid: true,
    maxBytes: MAX_TEXT_PART_BYTES,
  });
  const decoder = new TextDecoder();
  let text = "";
  if (content) {
    for await (const chunk of content) text += decoder.decode(chunk as Uint8Array, { stream: true });
  }
  return text + decoder.decode();
}

interface MessageMetadata {
  uid: number;
  internalDate?: Date | string;
  envelope: {
    from?: Array<{ address?: string; name?: string }>;
    to?: Array<{ address?: string }>;
    cc?: Array<{ address?: string }>;
    subject?: string;
    date?: string | Date;
    messageId?: string;
    inReplyTo?: string;
  } | undefined;
  headers?: Uint8Array;
  flags: Set<string> | undefined;
  attachments: EmailAdapterMessage["attachments"];
  textParts: { plain?: string; html?: string };
}

// Parts with a real filename are attachments; unnamed text parts are the body.
function walkAttachments(
  part: BodyNode,
  attachments: EmailAdapterMessage["attachments"],
) {
  const filename = filenameOf(part);
  if (filename) {
    attachments.push({
      id: part.part ?? "1",
      filename,
      mimeType: part.type,
      sizeBytes: part.size,
    });
  }
  for (const child of part.childNodes ?? []) walkAttachments(child, attachments);
}

// The actual listMessages implementation — factored out of the adapter
// object so `listMessages()` itself can stay a thin `withHardTimeout(...)`
// wrapper around it (see that method below).
//
// Pass 1 lists metadata for the oldest `limit` new messages; pass 2 downloads
// their text parts one message at a time (a second command cannot run while a
// FETCH stream is still being read, hence two passes).
/** The mailbox's own Sent folder, however the server names it. */
async function sentPath(client: ImapFlow): Promise<string | undefined> {
  const boxes = await client.list();
  return (boxes.find((b) => b.specialUse === "\\Sent") ??
    boxes.find((b) => /^(inbox[./])?sent( items| mail| messages)?$/i.test(b.path)))?.path;
}

/** Reply and bulk-mail headers, from the few header lines fetched. */
export function readHeaders(raw: Uint8Array | undefined, inReplyTo: string | undefined) {
  const text = raw ? new TextDecoder().decode(raw).replace(/\r?\n[ \t]+/g, " ") : "";
  const header = (name: string) => text.match(new RegExp(`^${name}:(.*)$`, "im"))?.[1]?.trim() ?? "";
  const ids = (value: string) => value.match(/<[^<>\s]+>/g) ?? [];
  const auto = header("auto-submitted");
  return {
    inReplyTo: ids(inReplyTo ?? "")[0],
    references: ids(header("references")).slice(-50),
    automated: (auto !== "" && !/^no\b/i.test(auto)) ||
      /bulk|junk|list/i.test(header("precedence")) ||
      header("list-unsubscribe") !== "",
  };
}

export async function imapListMessages(
  client: ImapFlow,
  opts: ListMessagesOptions,
  // Checked at the top of every pass-2 loop iteration (see
  // withHardTimeout's own comment) — set once the OUTER hard timeout has
  // already fired and torn the connection down, so the loop stops
  // immediately instead of mistaking a dead-connection fetch for "this
  // one message failed, try the next."
  signal?: AbortSignal,
): Promise<ListMessagesResult> {
  const started = Date.now();
  // step timings, kept by the caller when a run makes no progress
  const mark = (step: string) => opts.trace?.push(`${step} ${((Date.now() - started) / 1000).toFixed(1)}s`);
  try {
    await client.connect();
    mark("connected");
    const sent = opts.folder === "sent";
    const path = sent ? await sentPath(client) : "INBOX";
    if (!path) return { messages: [], nextCursor: opts.cursor ?? null, partial: false };
    const lock = await client.getMailboxLock(path);
    mark("opened");
    try {
      // cursor is the last processed UID (UIDs only ever increase); with no
      // cursor yet, search by date. SEARCH first so only this batch's metadata
      // is transferred, however large the backlog.
      const searchCriteria: Record<string, unknown> = opts.cursor
        ? { uid: `${Number(opts.cursor) + 1}:*` }
        : { since: opts.since ?? new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) };
      // false means the search failed, not that there is no new mail.
      const found = await client.search(searchCriteria, { uid: true });
      if (!found) throw new Error("The mail server did not complete the search.");
      // "n:*" always matches the newest message, even when its UID is below n.
      const pending = found
        .filter((uid) => uid > Number(opts.cursor ?? 0))
        .sort((a, b) => a - b);
      const batch = pending.slice(0, opts.limit ?? pending.length);
      mark(`searched(${pending.length})`);
      const deadline = Date.now() + (opts.fetchDeadlineMs ?? 20_000);

      // PASS 1 — metadata only. The stream is always read to the end.
      const metadata: MessageMetadata[] = [];
      if (batch.length) {
        for await (const msg of client.fetch(
          batch.join(","),
          {
            envelope: true,
            flags: true,
            uid: true,
            bodyStructure: true,
            internalDate: true,
            headers: ["references", "auto-submitted", "precedence", "list-unsubscribe"],
          },
          { uid: true },
        )) {
          const structure = msg.bodyStructure as unknown as BodyNode | undefined;
          const attachments: EmailAdapterMessage["attachments"] = [];
          if (structure) walkAttachments(structure, attachments);
          metadata.push({
            uid: msg.uid,
            envelope: msg.envelope,
            headers: msg.headers,
            flags: msg.flags,
            internalDate: msg.internalDate,
            attachments,
            textParts: findTextParts(structure),
          });
        }
      }

      mark(`listed(${metadata.length}/${batch.length})`);

      // PASS 2 — text parts only. Stop (never skip) when out of time, so the
      // cursor never passes a message that was not fully read.
      const messages: EmailAdapterMessage[] = [];
      let pass2StoppedEarly = false;
      for (const rec of metadata) {
        if (Date.now() > deadline || signal?.aborted) {
          pass2StoppedEarly = true;
          break;
        }
        let bodyText: string | undefined;
        let bodyHtml: string | undefined;
        try {
          const { plain, html } = rec.textParts;
          if (plain) bodyText = (await downloadText(client, rec.uid, plain)) || undefined;
          if (html) bodyHtml = (await downloadText(client, rec.uid, html)) || undefined;
          if (!bodyText && bodyHtml) bodyText = htmlToText(bodyHtml) || undefined;
        } catch {
          // A dead connection stops the batch here (retried next run); one
          // unreadable body on a live connection keeps its headers and moves on.
          if (client.usable === false) {
            pass2StoppedEarly = true;
            break;
          }
        }

        // Live-verified need (this pass): the abort could have landed
        // WHILE this exact message's fetch/parse was in flight — its own
        // try/catch above already swallowed whatever error that caused
        // (by design, so one bad message never aborts a sync), so the
        // top-of-loop check alone would let this message through with an
        // uncertain, possibly-truncated body and incorrectly advance the
        // cursor past it. Checking again here, immediately after that
        // attempt, means an aborted-mid-message is treated the same as
        // never having been attempted — never counted as done, so a
        // retry correctly re-fetches it in full rather than leaving it
        // permanently bodyless.
        // On a lost connection download() returns nothing instead of throwing.
        const { plain, html } = rec.textParts;
        const lostBody = client.usable === false && !bodyText && !bodyHtml && Boolean(plain || html);
        if (signal?.aborted || lostBody) {
          pass2StoppedEarly = true;
          break;
        }

        const envelope = rec.envelope;
        messages.push({
          // UIDs repeat between folders
          providerMessageId: sent ? `sent:${rec.uid}` : String(rec.uid),
          ...readHeaders(rec.headers, envelope?.inReplyTo),
          direction: sent ? "out" : "in",
          providerThreadId: undefined, // see capabilities.threads note
          // Phase 5 Email Operations — ENVELOPE's messageId is the real
          // RFC822 Message-ID header, a standard part of the IMAP
          // ENVELOPE structure already fetched above at no extra
          // round-trip cost. Distinct from providerMessageId (the UID,
          // used for sync cursor/dedup, never valid as an In-Reply-To
          // value for other mail clients).
          internetMessageId: envelope?.messageId ?? undefined,
          fromAddress: envelope?.from?.[0]?.address ?? "unknown@unknown",
          fromName: envelope?.from?.[0]?.name ?? undefined,
          toAddresses: (envelope?.to ?? [])
            .map((a: { address?: string }) => a.address)
            .filter((a): a is string => Boolean(a)),
          ccAddresses: (envelope?.cc ?? [])
            .map((a: { address?: string }) => a.address)
            .filter((a): a is string => Boolean(a)),
          subject: envelope?.subject ?? undefined,
          bodyText,
          bodyHtml,
          sentAt: envelope?.date ? new Date(envelope.date).toISOString() : undefined,
          receivedAt: rec.internalDate ? new Date(rec.internalDate).toISOString() : undefined,
          isRead: (rec.flags ?? new Set()).has("\\Seen"),
          folder: sent ? "sent" : "inbox",
          attachments: rec.attachments,
        });
      }

      // Nothing readable on a lost connection is a failure, not an empty inbox.
      mark(`read(${messages.length})`);
      if (batch.length && !messages.length && client.usable === false) {
        throw new Error("The connection to the mail server was lost.");
      }

      const last = messages.at(-1)?.providerMessageId.replace("sent:", "");
      return {
        messages,
        nextCursor: last ?? opts.cursor ?? null,
        partial: pass2StoppedEarly || pending.length > batch.length,
      };
    } finally {
      lock.release();
    }
  } finally {
    try {
      // Phase 1 lifecycle fix — see testConnection's identical comment
      // above for the full reasoning (logout()'s response round-trip is
      // the window for the "Already logged out" crash; close() skips it).
      await client.close();
    } catch {
      // connection already gone
    }
  }
}

// A handful of common business-document MIME types — anything else is
// still stored (see database/phase-50: processing_status supports
// 'skipped_unsupported_type' for a future stricter policy, but this pass
// stores whatever the mailbox actually contains rather than silently
// dropping a real attachment the user would expect to see).
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024; // 25MB — matches every major
// provider's own outbound limit; nothing legitimate exceeds this.

/** Supabase blocks outbound ports 25 and 587. Gmail also serves implicit TLS on 465, so a stored
 * 587 is upgraded here; the stored credentials are not touched. Mirrored for display in the app
 * (lib/emailProviderRegistry.ts effectiveSmtp). */
export function effectiveSmtp(creds: { smtpHost: string; smtpPort: number; smtpEncryption: string }) {
  return creds.smtpHost.toLowerCase() === "smtp.gmail.com" && creds.smtpPort === 587
    ? { host: creds.smtpHost, port: 465, secure: true }
    : { host: creds.smtpHost, port: creds.smtpPort, secure: creds.smtpEncryption === "ssl" };
}

export const imapSmtpAdapter: EmailProviderAdapter = {
  capabilities: {
    oauth: false,
    push: false,
    imap: true,
    smtp: true,
    labels: false,
    threads: false, // generic IMAP has no native thread concept; a later
    // pass can approximate threading from References/In-Reply-To headers
    // if needed — never fabricated here.
  },

  async testConnection(creds) {
    if (!isImapSmtpCreds(creds)) {
      return { ok: false, error: "Missing IMAP connection details." };
    }
    const client = await openImapClient(creds);
    try {
      await client.connect();
      await client.mailboxOpen("INBOX");
      return { ok: true };
    } catch (err) {
      // Diagnostic fix: ImapFlow throws the same generic "Command failed"
      // Error.message for every tagged NO/BAD IMAP response regardless of
      // the real reason, but separately attaches the server's own actual
      // response text (RFC 3501 tagged-response TEXT — standard protocol
      // text, never the submitted credentials) to err.responseText.
      // Preferring it here is what turns a useless "Command failed" into
      // the provider's real reason (e.g. "IMAP access is disabled").
      return {
        ok: false,
        error: err instanceof Error ? ((err as { responseText?: string }).responseText || err.message) : "IMAP connection failed.",
      };
    } finally {
      try {
        // Phase 1 lifecycle fix (see the investigation report): logout()
        // waits for the server's own LOGOUT response round-trip — the
        // exact window in which a stray/late response can hit ImapFlow's
        // unguarded initialOK() handler and re-enter startSession() on an
        // already-closed client, throwing "Already logged out" as an
        // uncaught exception outside anything this file can catch.
        // close() tears the connection down immediately without waiting
        // for that round-trip, removing the window entirely. Documented
        // public API (imapflow.com), not an internal — see
        // github.com/postalsys/imapflow/issues/28 for the same
        // logout()-vs-close() lesson independently reached by another
        // user hitting a related logout-time race.
        await client.close();
      } catch {
        // already closed / never fully opened — nothing to clean up
      }
    }
  },

  async listMessages(creds, opts: ListMessagesOptions): Promise<ListMessagesResult> {
    if (!isImapSmtpCreds(creds)) {
      throw new Error("Missing IMAP connection details.");
    }
    const client = await openImapClient(creds);
    const controller = new AbortController();
    return withHardTimeout(
      client,
      controller,
      imapListMessages(client, opts, controller.signal),
      25_000,
    );
  },

  async getAttachment(creds, providerMessageId, attachmentId) {
    if (!isImapSmtpCreds(creds)) {
      throw new Error("Missing IMAP connection details.");
    }
    const client = await openImapClient(creds);
    const doDownload = async (): Promise<Uint8Array> => {
      try {
        await client.connect();
        const sent = providerMessageId.startsWith("sent:");
        const path = sent ? await sentPath(client) : "INBOX";
        if (!path) throw new Error("The Sent folder was not found.");
        const lock = await client.getMailboxLock(path);
        try {
          const uid = Number(providerMessageId.replace("sent:", ""));
          const download = await client.download(uid, attachmentId, { uid: true });
          const chunks: Uint8Array[] = [];
          let total = 0;
          for await (const chunk of download.content) {
            total += chunk.length;
            if (total > MAX_ATTACHMENT_BYTES) {
              throw new Error(
                `Attachment exceeds the ${MAX_ATTACHMENT_BYTES / (1024 * 1024)}MB limit.`,
              );
            }
            chunks.push(chunk);
          }
          const combined = new Uint8Array(total);
          let offset = 0;
          for (const chunk of chunks) {
            combined.set(chunk, offset);
            offset += chunk.length;
          }
          return combined;
        } finally {
          lock.release();
        }
      } finally {
        try {
          // Phase 1 lifecycle fix — see testConnection's identical comment
          // for the full reasoning.
          await client.close();
        } catch {
          // connection already gone
        }
      }
    };
    return withHardTimeout(client, new AbortController(), doDownload(), 25_000);
  },

  async sendMessage(creds, message: SendMessageInput) {
    if (!isImapSmtpCreds(creds)) {
      throw new Error("Missing SMTP connection details.");
    }
    const { default: nodemailer } = await import("npm:nodemailer@6");
    const transporter = nodemailer.createTransport({
      ...effectiveSmtp(creds),
      auth: { user: creds.username, pass: creds.password },
    });
    const options = {
      from: creds.username, // always the connected account's own
      // credentials — never anything caller-supplied, so From can never
      // be spoofed to a different address than the mailbox actually
      // authenticated as (Phase 5 multi-mailbox rule).
      to: message.to.join(", "),
      cc: message.cc?.join(", "),
      bcc: message.bcc?.join(", "),
      subject: message.subject,
      text: message.bodyText,
      html: message.bodyHtml,
      inReplyTo: message.inReplyToInternetMessageId,
      references: message.references?.join(" "),
      attachments: message.attachments?.map((a) => ({
        filename: a.filename,
        contentType: a.mimeType,
        content: a.content,
      })),
    };
    // Built once, so the Sent folder gets the same message and Message-ID.
    const { default: MailComposer } = await import("npm:nodemailer@6/lib/mail-composer/index.js");
    const mail = new MailComposer(options).compile();
    const raw: Uint8Array = await new Promise((resolve, reject) =>
      mail.build((err: Error | null, built: Uint8Array) => (err ? reject(err) : resolve(built)))
    );
    await transporter.sendMail({ envelope: mail.getEnvelope(), raw });
    return { providerMessageId: mail.messageId(), raw };
  },

  async saveSentCopy(creds, raw, messageId) {
    if (!isImapSmtpCreds(creds)) throw new Error("Missing IMAP connection details.");
    // These services file every SMTP send themselves; a second copy would be a duplicate.
    if (/(^|\.)(gmail|googlemail|office365|outlook)\.com$/i.test(creds.smtpHost)) return "provider";
    const client = await openImapClient(creds);
    const file = async (): Promise<"saved"> => {
      await client.connect();
      const path = await sentPath(client);
      if (!path) throw new Error("This mailbox has no Sent folder.");
      const lock = await client.getMailboxLock(path);
      try {
        // An earlier attempt may already have filed it.
        const found = await client.search({ header: { "message-id": messageId } }, { uid: true });
        if (!found || !found.length) await client.append(path, raw as unknown as Parameters<ImapFlow["append"]>[1], ["\\Seen"]);
        return "saved";
      } finally {
        lock.release();
      }
    };
    try {
      return await withHardTimeout(client, new AbortController(), file(), 20_000);
    } finally {
      try {
        await client.close();
      } catch {
        // connection already gone
      }
    }
  },
};

/** Connects and authenticates to SMTP, then quits. Sends no mail. */
export async function testSmtpConnection(
  creds: EmailProviderCredentials,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isImapSmtpCreds(creds)) return { ok: false, error: "Missing SMTP connection details." };
  const { default: nodemailer } = await import("npm:nodemailer@6");
  const transporter = nodemailer.createTransport({
    ...effectiveSmtp(creds),
    auth: { user: creds.username, pass: creds.password },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 20_000,
  });
  try {
    await transporter.verify();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "SMTP connection failed." };
  } finally {
    transporter.close();
  }
}
