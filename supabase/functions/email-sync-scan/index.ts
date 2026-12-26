// Phase 9B — the dedicated, unattended sync Edge Function. The scheduled call
// starts one call per due mailbox: several in one worker exceeded the
// platform's resource limit and the whole run was killed.
// Same architecture as email-monitor (Phase 8), and deliberately
// independent of it — this function never calls email-monitor and vice
// versa; each is its own pg_cron -> pg_net -> Edge Function job. A
// message this function just synced simply becomes eligible on
// email-monitor's own next tick, via its existing eligibility logic —
// no direct coupling needed.
//
//   trigger (pg_cron -> pg_net, once approved/enabled)
//     -> this function (service-role, no user session, no LLM at all)
//     -> recover runs that were killed mid-sync
//     -> trusted mailbox discovery (email_accounts, every organization),
//        then dueMailboxes, one request to this function for each
//     -> scanMailboxes (_shared/emailSyncLock.ts) — the same loop shape
//        as email-monitor's own: ensure state row -> claim lock -> per
//        mailbox try/catch/isolate -> release lock, plus the overall
//        wall-clock budget email-monitor's own loop doesn't need (no
//        per-account I/O there is as expensive as a full provider sync)
//     -> per mailbox: decrypt credentials (service-role — confirmed
//        identity-agnostic, see emailSyncCore.ts) -> syncOneMailbox (the
//        SAME per-mailbox logic email-sync's human-triggered endpoint
//        uses — one synchronization implementation, not two)
//
// There is no LLM anywhere in this function — trivially satisfies "the
// LLM must never choose organization_id/email_account_id/message
// scope" for this function, since no model is ever invoked here at all.
// Every id used below comes from this function's own trusted queries.

import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  decryptAccountCredentials,
  syncOneMailbox,
} from "../_shared/emailSyncCore.ts";
import { recoverStaleSyncs, scanMailboxes } from "../_shared/emailSyncLock.ts";
import { dueMailboxes } from "../_shared/syncRetry.ts";

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// Unused headroom with one mailbox per run; scanMailboxes still requires it.
const OVERALL_BUDGET_MS = 60_000;

Deno.serve(async (req: Request) => {
  try {
    return await handle(req);
  } catch (err) {
    return jsonResponse(
      {
        error: err instanceof Error ? err.message : "Unexpected server error.",
      },
      500,
    );
  }
});

async function handle(req: Request): Promise<Response> {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const ENCRYPTION_KEY = Deno.env.get("EMAIL_CREDENTIALS_ENCRYPTION_KEY");
  const SYNC_SECRET = Deno.env.get("EMAIL_SYNC_SECRET");

  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    return jsonResponse(
      { error: "Server misconfigured: missing Supabase environment." },
      500,
    );
  }
  if (!SYNC_SECRET) {
    // Fail closed rather than silently accepting any caller — same
    // reasoning as email-monitor's own EMAIL_MONITOR_SECRET: this
    // function has no user JWT to check, so its own shared secret IS
    // the authorization boundary, distinct from holding any Supabase API key.
    return jsonResponse(
      { error: "Server misconfigured: EMAIL_SYNC_SECRET is not set." },
      500,
    );
  }
  if (req.headers.get("x-sync-secret") !== SYNC_SECRET) {
    return jsonResponse({ error: "Not authorized." }, 401);
  }
  if (!ENCRYPTION_KEY) {
    return jsonResponse(
      {
        error:
          "Email credential encryption is not configured yet (missing EMAIL_CREDENTIALS_ENCRYPTION_KEY secret).",
      },
      501,
    );
  }

  const serviceClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  // The scheduled call names no mailbox: it starts one call per mailbox that is
  // due, so each gets its own resource limits however many there are.
  const { emailAccountId } = await req.json().catch(() => ({}));
  const recovered = emailAccountId ? 0 : await recoverStaleSyncs(serviceClient);
  let query = serviceClient
    .from("email_accounts")
    .select(
      "id, organization_id, provider, status, imap_host, imap_port, imap_encryption, " +
        "smtp_host, smtp_port, smtp_encryption, imap_username, sync_from",
    )
    .in("status", ["connected", "sync_failed"]);
  if (emailAccountId) query = query.eq("id", emailAccountId);
  const { data: accounts, error: accountsError } = await query;
  if (accountsError) {
    return jsonResponse(
      { error: `Could not list connected mailboxes: ${accountsError.message}` },
      500,
    );
  }
  const rows = (accounts ?? []) as any[];
  const { data: states, error: statesError } = await serviceClient
    .from("email_sync_state")
    .select("email_account_id, consecutive_failures, updated_at, locked_until")
    .in("email_account_id", rows.map((a) => a.id));
  if (statesError) {
    return jsonResponse({ error: `Could not read sync state: ${statesError.message}` }, 500);
  }
  const due = dueMailboxes(
    rows,
    new Map((states ?? []).map((s) => [s.email_account_id as string, s])),
    Date.now(),
  );

  if (!emailAccountId) {
    // ponytail: Supabase allows 30 function-to-function calls per run per minute;
    // start them in batches once there are more than 30 mailboxes.
    const forward = new Headers({ "Content-Type": "application/json" });
    for (const name of ["authorization", "apikey", "x-sync-secret"]) {
      const value = req.headers.get(name);
      if (value) forward.set(name, value);
    }
    const results = await Promise.allSettled(due.map(async (account) => {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/email-sync-scan`, {
        method: "POST",
        headers: forward,
        body: JSON.stringify({ emailAccountId: account.id }),
      });
      if (!res.ok) throw new Error(`${res.status}`);
    }));
    const failed = results.filter((r) => r.status === "rejected").length;
    return jsonResponse({ started: due.length, failed, recovered }, 200);
  }

  const summary = await scanMailboxes(
    serviceClient,
    due,
    OVERALL_BUDGET_MS,
    async (account) => {
      const credResult = await decryptAccountCredentials(
        serviceClient,
        account.id,
        ENCRYPTION_KEY,
      );
      if (!credResult.ok) {
        throw new Error(credResult.error);
      }
      // deno-lint-ignore no-explicit-any
      return syncOneMailbox(
        serviceClient,
        account as any,
        credResult.credentials,
      );
    },
  );

  // New mail: analyse it now instead of at the monitor's next scheduled run, which stays as
  // the recovery path. The monitor's per-mailbox lock keeps the two from overlapping.
  const monitorSecret = Deno.env.get("EMAIL_MONITOR_SECRET");
  const arrived = summary.results.find((r) => (r.newMessages ?? 0) > 0);
  if (arrived && monitorSecret) {
    const headers = new Headers({ "Content-Type": "application/json", "x-monitor-secret": monitorSecret });
    for (const name of ["authorization", "apikey"]) {
      const value = req.headers.get(name);
      if (value) headers.set(name, value);
    }
    const call = fetch(`${SUPABASE_URL}/functions/v1/email-monitor`, {
      method: "POST",
      headers,
      body: JSON.stringify({ emailAccountId: arrived.emailAccountId }),
    }).then((res) => res.ok || console.error(`[email-sync-scan] monitor trigger ${res.status}`))
      .catch((err) => console.error("[email-sync-scan] monitor trigger failed", err?.message));
    // keep the call alive after this response has been sent
    // deno-lint-ignore no-explicit-any
    (globalThis as any).EdgeRuntime?.waitUntil(call);
  }

  return jsonResponse({ ...summary, recovered }, 200);
}
