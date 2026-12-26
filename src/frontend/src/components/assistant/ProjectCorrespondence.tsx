// A project's history from mail: what was confirmed against it, and the linked
// conversations. Only mailboxes the reader may see appear (the database decides).

import { useAuth } from "@/AuthContext";
import type { AssistantAction } from "@/lib/assistantApi";
import { KIND_LABEL, projectItems } from "@/lib/assistantWorkflows";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabaseClient";
import { canView } from "@/permissions";
import { useEffect, useState } from "react";

interface Mail {
  message_id: string;
  direction: string;
  from_address: string;
  subject: string | null;
  sent_at: string | null;
  excerpt: string;
}

const day = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "Asia/Kolkata",
      })
    : "";

export function ProjectCorrespondence({ projectId }: { projectId: string }) {
  const { currentUser } = useAuth();
  const allowed = isSupabaseConfigured && canView(currentUser, "email");
  const [items, setItems] = useState<AssistantAction[]>([]);
  const [mail, setMail] = useState<Mail[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!allowed) return;
    void Promise.all([
      projectItems(projectId),
      getSupabase().rpc("record_correspondence", {
        p_type: "project",
        p_id: projectId,
      }),
    ])
      .then(([found, linked]) => {
        if (linked.error) throw new Error(linked.error.message);
        setItems(found);
        setMail((linked.data ?? []) as Mail[]);
      })
      .catch((e) => setError(e.message));
  }, [allowed, projectId]);

  if (!allowed) return null;
  return (
    <div className="space-y-2 rounded-md border border-border p-3 text-sm">
      <h3 className="font-semibold">Correspondence</h3>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {!error && !items.length && !mail.length && (
        <p className="text-muted-foreground">
          No email has been confirmed against this project yet.
        </p>
      )}
      {items.map((a) => (
        <p key={a.id} className="break-words">
          <span className="font-medium">
            {KIND_LABEL[a.kind] ?? "Alert"} · {day(a.created_at)} ·{" "}
            {a.status === "resolved" ? "done" : "open"}
          </span>
          {": "}
          {a.summary}
          {a.result?.resolution ? ` Resolution: ${a.result.resolution}` : ""}
        </p>
      ))}
      {mail.map((m) => (
        <details key={m.message_id}>
          <summary className="cursor-pointer break-words">
            {day(m.sent_at)} · {m.direction === "out" ? "Sent" : m.from_address}{" "}
            · {m.subject || "(no subject)"}
          </summary>
          <p className="whitespace-pre-wrap break-words pl-4 text-muted-foreground">
            {m.excerpt}
          </p>
        </details>
      ))}
    </div>
  );
}
