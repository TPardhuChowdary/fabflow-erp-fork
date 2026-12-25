import { toast } from "sonner";
import { todayIST } from "../../lib/businessDate";
import {
  type MailboxOverview,
  setMailboxAccess,
  setMailboxSyncFrom,
} from "../../lib/emailAccountsApi";
import type { OrgUserRow } from "../../lib/settingsUsersApi";

/** Sync health, history start date and (for super admins) who may see one
 * connected mailbox. */
export function MailboxControls({
  accountId,
  overview,
  users,
  onChanged,
}: {
  accountId: string;
  overview: MailboxOverview;
  users: OrgUserRow[];
  onChanged: () => void;
}) {
  const status = overview.status[accountId];
  if (!status) return null;
  const allowed = new Set(overview.access[accountId] ?? []);
  const others = users.filter((u) => u.isActive && !u.isAdmin);

  const apply = async (change: ReturnType<typeof setMailboxSyncFrom>) => {
    const result = await change;
    if (result.status !== "success") {
      toast.error(result.error ?? "Could not save the change.");
    }
    onChanged();
  };

  return (
    <div className="mt-1 space-y-1 text-xs text-muted-foreground">
      <p>
        Last successful sync:{" "}
        {status.lastSuccessfulSyncAt
          ? new Date(status.lastSuccessfulSyncAt).toLocaleString("en-IN", {
              timeZone: "Asia/Kolkata",
              dateStyle: "medium",
              timeStyle: "short",
            })
          : "never"}
        {" · "}
        {status.pendingAnalysis} waiting for AI review
      </p>
      {status.lastError && (
        <p className="text-destructive break-words">{status.lastError}</p>
      )}
      {overview.isSuperAdmin && (
        <>
          <label className="flex items-center gap-1.5 whitespace-nowrap">
            History from
            <input
              type="date"
              className="h-6 rounded border border-input bg-background px-1"
              defaultValue={status.syncFrom}
              key={status.syncFrom}
              max={todayIST()}
              onBlur={(e) => {
                const date = e.target.value;
                if (date && date !== status.syncFrom) {
                  void apply(setMailboxSyncFrom(accountId, date));
                }
              }}
            />
          </label>
          <details>
            <summary className="cursor-pointer">
              Who can see this mailbox (
              {others.filter((u) => allowed.has(u.id)).length} given access;
              super admins always can)
            </summary>
            <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
              {others.length === 0 && <span>No other active users.</span>}
              {others.map((u) => (
                <label key={u.id} className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={allowed.has(u.id)}
                    onChange={(e) =>
                      void apply(
                        setMailboxAccess(accountId, u.id, e.target.checked),
                      )
                    }
                  />
                  {u.username}
                </label>
              ))}
            </div>
          </details>
        </>
      )}
    </div>
  );
}
