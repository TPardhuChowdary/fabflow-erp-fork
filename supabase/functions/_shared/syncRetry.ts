// Backoff for mailboxes whose last sync failed. Gentle on purpose: repeated bad
// logins can get a mailbox locked by the provider, so retries stop after
// a person has to reconnect (no automatic credential changes).
const BASE_MS = 3 * 60 * 1000; // 3, 6, 12, 24 minutes, then every 30
const CAP_MS = 30 * 60 * 1000;

/** A passing failure is retried for as long as it lasts. A refused password
 * sets the mailbox to auth_required, which the scan does not pick up. */
export function isRetryDue(
  consecutiveFailures: number,
  lastAttemptMs: number,
  nowMs: number,
): boolean {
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
/** Every mailbox that should be synced now, the longest waiting first. */
export function dueMailboxes<A extends { id: string; status: string }>(
  accounts: A[],
  stateById: Map<string, MailboxSyncState>,
  nowMs: number,
): A[] {
  const due = accounts.flatMap((account) => {
    const st = stateById.get(account.id);
    const last = Date.parse(st?.updated_at ?? "") || 0;
    if ((Date.parse(st?.locked_until ?? "") || 0) > nowMs) return [];
    const ok = account.status === "connected" ||
      isRetryDue(st?.consecutive_failures ?? 0, last, nowMs);
    return ok ? [{ account, last }] : [];
  });
  return due.sort((a, b) => a.last - b.last).map((d) => d.account);
}
