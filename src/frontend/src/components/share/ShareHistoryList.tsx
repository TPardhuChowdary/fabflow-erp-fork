import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatIST } from "@/lib/businessDate";
import {
  HISTORY_STATUS_LABEL,
  type HistoryStatus,
  type ShareDoc,
  type ShareHistoryRow,
  listShareHistory,
  revokeSecureLink,
} from "@/lib/share/shareApi";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

const METHOD_LABEL: Record<string, string> = {
  whatsapp_link: "WhatsApp (link)",
  whatsapp_pdf: "WhatsApp (PDF share sheet)",
  whatsapp_download: "WhatsApp (download & attach)",
  native: "Device share sheet",
  email: "Email",
  email_reply: "Email reply",
  email_forward: "Email forward",
  link: "Secure link",
  download: "Download",
  print: "Print",
  reminder_whatsapp: "Reminder (WhatsApp)",
  reminder_email: "Reminder (email)",
};

const TONE: Record<HistoryStatus, string> = {
  share_initiated: "bg-slate-100 text-slate-700",
  link_created: "bg-blue-100 text-blue-800",
  link_revoked: "bg-amber-100 text-amber-800",
  link_expired: "bg-amber-100 text-amber-800",
  draft: "bg-slate-100 text-slate-700",
  sending: "bg-blue-100 text-blue-800",
  sent: "bg-green-100 text-green-800",
  failed: "bg-red-100 text-red-800",
  unknown: "bg-orange-100 text-orange-800",
};

const HINT: Partial<Record<HistoryStatus, string>> = {
  share_initiated:
    "The share window was opened. FabFlow cannot see whether it was sent.",
  sent: "Accepted by the mail server. This is not a delivery or read receipt.",
};

export default function ShareHistoryList({ docs }: { docs: ShareDoc[] }) {
  const [rows, setRows] = useState<ShareHistoryRow[] | null>(null);
  const [error, setError] = useState<string>();
  const load = useCallback(() => {
    listShareHistory(docs)
      .then(setRows)
      .catch((e: Error) => setError(e.message));
  }, [docs]);
  useEffect(() => {
    load();
  }, [load]);

  if (error) return <p className="text-sm text-destructive">{error}</p>;
  if (!rows)
    return <p className="text-sm text-muted-foreground">Loading history…</p>;
  if (rows.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        Nothing has been shared yet.
      </p>
    );

  return (
    <ul className="space-y-2" data-ocid="share.history_list">
      {rows.map((r) => (
        <li key={r.id} className="rounded-md border p-2.5 text-xs space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">
              {METHOD_LABEL[r.method] ?? r.method}
            </span>
            <Badge className={TONE[r.status]} title={HINT[r.status]}>
              {HISTORY_STATUS_LABEL[r.status]}
            </Badge>
            <span className="text-muted-foreground ml-auto">
              {formatIST(r.createdAt)}
            </span>
          </div>
          <div className="text-muted-foreground">
            {r.docNumber} · by {r.createdByName ?? "—"}
            {r.emailTo?.length
              ? ` · to ${r.emailTo.join(", ")}`
              : r.recipient
                ? ` · ${r.recipient}`
                : ""}
            {r.emailCc?.length ? ` · cc ${r.emailCc.join(", ")}` : ""}
            {r.emailBcc?.length ? ` · bcc ${r.emailBcc.length}` : ""}
          </div>
          {r.emailSubject && <div>Subject: {r.emailSubject}</div>}
          {r.attachments.length > 0 && (
            <div className="text-muted-foreground">
              Attachments:{" "}
              {r.attachments
                .map((a) => a.filename)
                .filter(Boolean)
                .join(", ") || r.fileName}
            </div>
          )}
          {r.emailError && (
            <div className="text-destructive">{r.emailError}</div>
          )}
          {r.sharedLinkId && (
            <div className="flex items-center gap-2 text-muted-foreground">
              <span>
                {r.linkExpiresAt
                  ? `Valid until ${formatIST(r.linkExpiresAt)}`
                  : ""}
                {` · opened ${r.linkAccessCount ?? 0}×`}
              </span>
              {r.status === "link_created" && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 ml-auto"
                  onClick={() => {
                    if (!r.sharedLinkId) return;
                    revokeSecureLink(r.sharedLinkId)
                      .then(() => {
                        toast.success("Link revoked");
                        load();
                      })
                      .catch((e: Error) => toast.error(e.message));
                  }}
                >
                  Revoke
                </Button>
              )}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
