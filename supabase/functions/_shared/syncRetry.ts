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
