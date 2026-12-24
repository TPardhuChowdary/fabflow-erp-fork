// Backoff for mailboxes whose last sync failed. Gentle on purpose: repeated bad
// logins can get a mailbox locked by the provider, so retries stop after
// MAX_RETRIES and a person has to reconnect (no automatic credential changes).
export const MAX_RETRIES = 5;
const BASE_MS = 30 * 60 * 1000; // 30 min, doubling: 30m, 1h, 2h, 4h, 8h
const CAP_MS = 8 * 60 * 60 * 1000;

export function isRetryDue(
  consecutiveFailures: number,
  lastAttemptMs: number,
  nowMs: number,
): boolean {
  if (consecutiveFailures >= MAX_RETRIES) return false;
  if (consecutiveFailures <= 0) return true;
  const wait = Math.min(BASE_MS * 2 ** (consecutiveFailures - 1), CAP_MS);
  return nowMs - lastAttemptMs >= wait;
}

export interface MailboxSyncState {
  consecutive_failures?: number | null;
  locked_until?: string | null;
  updated_at?: string | null; // bumped by every claim/release = last attempt
}

/** The ONE mailbox this run syncs: of those not locked and due, the one
 * attempted longest ago (never attempted first), so every mailbox gets a turn.
 * A "connected" mailbox ignores the retry cap: reconnecting must revive it. */
export function pickNextMailbox<A extends { id: string; status: string }>(
  accounts: A[],
  stateById: Map<string, MailboxSyncState>,
  nowMs: number,
): A | null {
  const due = accounts.flatMap((account) => {
    const st = stateById.get(account.id);
    const last = Date.parse(st?.updated_at ?? "") || 0;
    if ((Date.parse(st?.locked_until ?? "") || 0) > nowMs) return [];
    const ok = account.status === "connected" ||
      isRetryDue(st?.consecutive_failures ?? 0, last, nowMs);
    return ok ? [{ account, last }] : [];
  });
  return due.sort((a, b) => a.last - b.last)[0]?.account ?? null;
}
