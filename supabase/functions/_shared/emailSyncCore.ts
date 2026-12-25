// Phase 9B — the reusable per-mailbox sync core, extracted unchanged
// from email-sync/index.ts so both the existing human-triggered "Sync
// Now" endpoint and the new unattended email-sync-scan endpoint call
// the exact same logic — per the explicit instruction not to create a
// second synchronization implementation. Every line of business logic
// below (provider dispatch, message upsert, attachment dedup/timeout/
// memory-cap handling, cursor advancement) is moved verbatim from that
// file; only the two things that used to be caller concerns (locking,
// HTTP response shaping) were pulled out — see syncOneMailbox's own
// comment for the exact contract change.

import { googleAdapter } from "./googleAdapter.ts";
import { imapSmtpAdapter } from "./imapSmtpAdapter.ts";
import { imapRemoteAdapter } from "./imapRemoteAdapter.ts";
import { microsoftAdapter } from "./microsoftAdapter.ts";
import type { EmailAdapterMessage, EmailProviderAdapter } from "./emailAdapter.ts";

const ADAPTERS: Record<"google" | "microsoft" | "imap_smtp", EmailProviderAdapter> = {
  google: googleAdapter,
  microsoft: microsoftAdapter,
  imap_smtp: imapSmtpAdapter,
};

export const MAX_MESSAGES_PER_SYNC = 25; // per run; halved after each
// unfinished attempt (see syncOneMailbox), so a batch too heavy for the worker
// shrinks until it fits instead of failing the same way forever.

export const MAX_ATTACHMENT_FETCH_BYTES = 8 * 1024 * 1024; // on-demand limit
/** storage_path of a listed-but-not-downloaded attachment: prefix + part id. */
export const PENDING_PREFIX = "pending:";

// Lock/lease + the multi-mailbox scan loop live in emailSyncLock.ts —
// split out deliberately so that file has no adapter ("npm:"-specifier)
// import and can be exercised under a plain Node/tsx test (see that
// file's own header). Re-exported here so callers of this module don't
// need two import lines for what is, from their perspective, one
// "sync a mailbox" concern.
export {
  claimSyncLock,
  ensureSyncStateRow,
  LOCK_LEASE_MS,
  recoverStaleSyncs,
  releaseSyncLock,
  scanMailboxes,
} from "./emailSyncLock.ts";

export const SYNC_WALL_CLOCK_BUDGET_MS = 25_000; // message write loop

// Live-verified need (see the Phase 1B deployment report): the Storage
// upload call below had no timeout of its own — unlike every IMAP-side
// operation (already hard-timeout-wrapped in imapSmtpAdapter.ts), a stalled
// upload could hang the whole per-message loop past the platform's
// execution limit with no error ever written, leaving email_sync_state
// stuck at "syncing" indefinitely. Same fix shape as the adapter's own.
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Operation timed out after ${ms}ms`)),
      ms,
    );
    work.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export interface SyncAccount {
  id: string;
  organization_id: string;
  provider: string;
  imap_host: string | null;
  imap_port: number | null;
  imap_encryption: string | null;
  smtp_host: string | null;
  smtp_port: number | null;
  smtp_encryption: string | null;
  imap_username: string | null;
  sync_from: string;
}

// Phase 9B (8J-equivalent for sync): credentials are decrypted with the
// SAME service-role client either caller already uses for everything
// else — decrypt_email_credentials's own definition was read and
// confirmed to be a pure, stateless SQL function (pgp_sym_decrypt on the
// given ciphertext+key, no table access, no auth.uid(), not SECURITY
// DEFINER) with zero identity dependence, so calling it via serviceClient
// instead of a user's own client is behaviorally identical — it was only
// ever called via userClient before because decryption sat inline right
// after the userClient-gated authorization read, not because the RPC
// itself needed a user. Centralizing this here removes the duplicate
// decrypt-and-handle-failure block the automatic path would otherwise need.
export async function decryptAccountCredentials(
  // deno-lint-ignore no-explicit-any
  serviceClient: any,
  accountId: string,
  encryptionKey: string,
  // deno-lint-ignore no-explicit-any
): Promise<{ ok: true; credentials: any } | { ok: false; error: string }> {
  const { data: encryptedRow, error: readCredError } = await serviceClient
    .from("email_accounts")
    .select("encrypted_credentials")
    .eq("id", accountId)
    .single();
  if (readCredError || !encryptedRow?.encrypted_credentials) {
    return { ok: false, error: "Could not read stored credentials." };
  }
  const { data: decrypted, error: decryptError } = await serviceClient.rpc(
    "decrypt_email_credentials",
    { p_ciphertext: encryptedRow.encrypted_credentials, p_key: encryptionKey },
  );
  if (decryptError || !decrypted) {
    await serviceClient
      .from("email_accounts")
      .update({ status: "auth_required", status_detail: "Could not decrypt stored credentials." })
      .eq("id", accountId);
    return { ok: false, error: "Could not decrypt stored credentials." };
  }
  return { ok: true, credentials: JSON.parse(decrypted) };
}

export interface SyncResult {
  newMessages: number;
  partial: boolean;
}

/** Syncs ONE mailbox the caller has already authorized and locked.
 * Identical logic to what email-sync/index.ts's handle() used to do
 * inline, from provider dispatch through cursor advancement — moved
 * here verbatim except for two contract changes needed to make it
 * reusable outside an HTTP handler: on a listMessages failure it now
 * THROWS (after making the exact same email_sync_state/email_accounts
 * failure writes it always did) instead of directly returning a
 * jsonResponse; on success it RETURNS {newMessages, partial} instead of
 * a jsonResponse. Both callers translate that back to their own
 * response/reporting shape — see email-sync/index.ts (preserves its
 * existing 200/502 HTTP shape exactly) and email-sync-scan/index.ts
 * (per-mailbox result entry, same shape as email-monitor's own loop). */
export async function syncOneMailbox(
  // deno-lint-ignore no-explicit-any
  serviceClient: any,
  account: SyncAccount,
  // deno-lint-ignore no-explicit-any
  credentials: any,
): Promise<SyncResult> {
  // Phase 1 Option B — EXPERIMENTAL, defaulted OFF. Setting the
  // IMAP_WORKER_TEST_MODE secret to exactly "true" routes imap_smtp
  // syncs through imapRemoteAdapter (the Node worker) instead of
  // imapSmtpAdapter (in-process Deno ImapFlow) — used only for the
  // controlled test described in the Phase 1 investigation report. Any
  // other value, or the secret being unset entirely (the default,
  // production state), preserves today's exact behavior unchanged.
  const useImapWorker =
    account.provider === "imap_smtp" &&
    Deno.env.get("IMAP_WORKER_TEST_MODE") === "true";
  const adapter = useImapWorker
    ? imapRemoteAdapter
    : (ADAPTERS[account.provider as keyof typeof ADAPTERS] ?? imapSmtpAdapter);

  const { data: syncState } = await serviceClient
    .from("email_sync_state")
    .select("cursor, sent_cursor, consecutive_failures")
    .eq("email_account_id", account.id)
    .maybeSingle();
  const priorFailures = Math.max(0, (syncState?.consecutive_failures ?? 1) - 1);
  const errorText = (err: unknown) =>
    (err as { responseText?: string })?.responseText ||
    (err instanceof Error ? err.message : "Sync failed.");

  let trace: string[] = [];
  const fail = async (err: unknown): Promise<never> => {
    const message = errorText(err) + (trace.length ? ` (${trace.join(", ")})` : "");
    await serviceClient
      .from("email_sync_state")
      .update({ status: "failed", last_error: message })
      .eq("email_account_id", account.id);
    await serviceClient
      .from("email_accounts")
      .update({
        // a refused password is not retried: that can lock the account out
        status: isAuthFailure(err) ? "auth_required" : "sync_failed",
        status_detail: message,
      })
      .eq("id", account.id);
    throw new Error(message);
  };

  const startedAt = Date.now();
  let newMessages = 0;
  let partial = false;
  let stuck: string | null = null;

  /** One folder, from its own saved position. */
  const syncFolder = async (folder: "sent" | undefined) => {
    const column = folder === "sent" ? "sent_cursor" : "cursor";
    const cursor: string | undefined = syncState?.[column] ?? undefined;
    trace = [];
    const result = await adapter.listMessages(credentials, {
      trace,
      folder,
      since: cursor ? undefined : new Date(account.sync_from),
      cursor,
      limit: Math.max(1, MAX_MESSAGES_PER_SYNC >> Math.min(priorFailures, 5)),
    });

    // counted from here, so a slow listing cannot throw away what it fetched
    const writeDeadline = Date.now() + SYNC_WALL_CLOCK_BUDGET_MS;
    let lastWritten: string | null = cursor ?? null;
    let stoppedEarly = false;
    for (const msg of result.messages) {
      if (Date.now() > writeDeadline) {
        stoppedEarly = true;
        break;
      }
      await storeMessage(serviceClient, account, msg);
      newMessages++;
      lastWritten = msg.providerMessageId.replace("sent:", "");
      if (account.provider === "imap_smtp") {
        await serviceClient
          .from("email_sync_state")
          .update({ [column]: lastWritten })
          .eq("email_account_id", account.id);
      }
    }
    await serviceClient
      .from("email_sync_state")
      .update({ [column]: stoppedEarly ? lastWritten : result.nextCursor })
      .eq("email_account_id", account.id);
    partial ||= stoppedEarly || Boolean(result.partial);
    if (result.partial && !result.messages.length) stuck = `${folder ?? "Inbox"} made no progress: ${trace.join(", ")}`;
  };

  try {
    await syncFolder(undefined);
  } catch (err) {
    return await fail(err);
  }
  // the Inbox is what matters: trouble with Sent is reported, not fatal
  let sentProblem: string | null = null;
  // Sent gets its turn unless the Inbox already used most of the 150 s a run may take
  if (account.provider === "imap_smtp" && Date.now() - startedAt < 60_000) {
    try {
      await syncFolder("sent");
    } catch (err) {
      sentProblem = `Sent folder could not be read: ${errorText(err)} (${trace.join(", ")})`;
    }
  }

  const statusDetail =
    sentProblem ??
    stuck ??
    (partial ? `Partial sync: ${newMessages} message(s) processed so far. Next sync will continue.` : null);
  await serviceClient
    .from("email_sync_state")
    .update({
      status: "idle",
      last_synced_at: new Date().toISOString(),
      last_successful_sync_at: new Date().toISOString(),
      last_error: statusDetail,
      consecutive_failures: 0,
    })
    .eq("email_account_id", account.id);
  await serviceClient
    .from("email_accounts")
    .update({
      status: "connected",
      status_detail: statusDetail,
      last_sync_at: new Date().toISOString(),
    })
    .eq("id", account.id);

  return { newMessages, partial };
}

export function isAuthFailure(err: unknown): boolean {
  const e = err as { authenticationFailed?: boolean; responseText?: string; message?: string };
  return e?.authenticationFailed === true ||
    /authenticationfailed|authentication failed|invalid credentials|invalid login/i.test(
      `${e?.responseText ?? ""} ${e?.message ?? ""}`,
    );
}

const clean = (v: string | null | undefined) => v?.replaceAll("\u0000", "");

/** Writes one message and lists its attachments. Throws if either is lost. */
async function storeMessage(
  // deno-lint-ignore no-explicit-any
  serviceClient: any,
  account: SyncAccount,
  msg: EmailAdapterMessage,
): Promise<void> {
  const row: Record<string, unknown> = {
    organization_id: account.organization_id,
    email_account_id: account.id,
    provider_message_id: msg.providerMessageId,
    provider_thread_id: msg.providerThreadId ?? null,
    // Only ever what the adapter itself reported (never fabricated here).
    provider_internet_message_id: msg.internetMessageId ?? null,
    from_address: clean(msg.fromAddress),
    from_name: clean(msg.fromName) ?? null,
    to_addresses: msg.toAddresses,
    cc_addresses: msg.ccAddresses,
    subject: clean(msg.subject) ?? null,
    sent_at: msg.sentAt ?? null,
    is_read: msg.isRead,
    folder: msg.folder,
    direction: msg.direction ?? "in",
    in_reply_to: clean(msg.inReplyTo) ?? null,
    reference_ids: msg.references ?? [],
    is_automated: msg.automated ?? false,
    has_attachments: msg.attachments.length > 0,
    synced_at: new Date().toISOString(),
    ...(msg.receivedAt ? { received_at: msg.receivedAt } : {}),
  };
  // Only send body columns we actually got: an upsert overwrites what it names,
  // and a failed re-read must not blank a body stored earlier.
  const body: Record<string, unknown> = {};
  if (msg.bodyText) body.body_text = clean(msg.bodyText);
  if (msg.bodyHtml) body.body_html = clean(msg.bodyHtml);
  const snippet = clean(msg.bodyText ?? msg.bodyHtml)?.slice(0, 240);
  if (snippet) body.snippet = snippet;

  const upsert = (values: Record<string, unknown>) =>
    serviceClient
      .from("email_messages")
      .upsert(values, { onConflict: "email_account_id,provider_message_id" })
      .select("id")
      .single();
  let { data: saved, error } = await upsert({ ...row, ...body });
  // A body the database rejects must not block the mailbox: keep the headers.
  if (error) ({ data: saved, error } = await upsert(row));
  if (error || !saved) {
    throw new Error(`Could not save a message: ${error?.message ?? "no row returned"}`);
  }
  if (!msg.attachments.length) return;

  const { data: known, error: knownError } = await serviceClient
    .from("email_attachments")
    .select("filename")
    .eq("email_message_id", saved.id);
  if (knownError) throw new Error(`Could not read attachments: ${knownError.message}`);
  const have = new Map<string, number>();
  for (const k of known ?? []) have.set(k.filename, (have.get(k.filename) ?? 0) + 1);

  const missing = msg.attachments.filter((att) => {
    const n = have.get(att.filename) ?? 0;
    if (n > 0) have.set(att.filename, n - 1);
    return n === 0;
  });
  if (!missing.length) return;
  const { error: insertError } = await serviceClient.from("email_attachments").insert(
    missing.map((att) => {
      const tooLarge = (att.sizeBytes ?? 0) > MAX_ATTACHMENT_FETCH_BYTES;
      return {
        organization_id: account.organization_id,
        email_message_id: saved.id,
        filename: att.filename,
        mime_type: att.mimeType ?? null,
        size_bytes: att.sizeBytes ?? null,
        storage_path: tooLarge ? "" : `${PENDING_PREFIX}${att.id}`,
        processing_status: tooLarge ? "skipped_too_large" : "pending",
      };
    }),
  );
  if (insertError) throw new Error(`Could not record attachments: ${insertError.message}`);
}

/** Downloads ONE listed attachment into storage and returns its path. */
export async function fetchPendingAttachment(
  // deno-lint-ignore no-explicit-any
  serviceClient: any,
  provider: string,
  // deno-lint-ignore no-explicit-any
  credentials: any,
  attachment: {
    id: string;
    organization_id: string;
    email_message_id: string;
    filename: string;
    mime_type: string | null;
    storage_path: string;
    processing_status: string;
  },
  providerMessageId: string,
): Promise<string> {
  if (attachment.processing_status === "stored") return attachment.storage_path;
  if (
    attachment.processing_status !== "pending" ||
    !attachment.storage_path.startsWith(PENDING_PREFIX)
  ) {
    throw new Error("This attachment cannot be fetched here. Open it in your mail program.");
  }
  const adapter = ADAPTERS[provider as keyof typeof ADAPTERS] ?? imapSmtpAdapter;
  const bytes = await adapter.getAttachment(
    credentials,
    providerMessageId,
    attachment.storage_path.slice(PENDING_PREFIX.length),
  );
  const safeName = attachment.filename.replace(/[^A-Za-z0-9._ -]+/g, "_");
  // Fixed path per row, so two clicks cannot leave two copies.
  const path = `${attachment.organization_id}/${attachment.email_message_id}/${attachment.id}-${safeName}`;
  const { error: uploadError } = await withTimeout<{ error: { message: string } | null }>(
    serviceClient.storage.from("email-attachments").upload(path, bytes, {
      contentType: attachment.mime_type || "application/octet-stream",
      upsert: true,
    }),
    20_000,
  );
  if (uploadError) throw new Error(`Could not store the attachment: ${uploadError.message}`);
  const { error } = await serviceClient
    .from("email_attachments")
    .update({
      processing_status: "stored",
      storage_path: path,
      content_hash: await sha256Hex(bytes),
      size_bytes: bytes.byteLength,
    })
    .eq("id", attachment.id);
  if (error) throw new Error(`Could not record the attachment: ${error.message}`);
  return path;
}
