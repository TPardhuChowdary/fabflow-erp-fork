// A project's history from mail: what was confirmed against it, and the linked
// conversations. Only mailboxes the reader may see appear (the database decides).

import { useAuth } from "@/AuthContext";
import { Button } from "@/components/ui/button";
import type { AssistantAction } from "@/lib/assistantApi";
import { KIND_LABEL, projectItems } from "@/lib/assistantWorkflows";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabaseClient";
import { canView, hasPermission } from "@/permissions";
import { useQmsStore } from "@/qms/store/useQmsStore";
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

/** A complaint's link into the existing QMS: that project's inspections, and the way there. */
export function ProjectQuality({
  projectId,
  onOpen,
}: {
  projectId: string;
  onOpen: () => void;
}) {
  const { currentUser } = useAuth();
  const all = useQmsStore((s) => s.projectQmsInspections);
  if (!currentUser || !hasPermission(currentUser, "inspection_sheets.view"))
    return null;
  const inspections = all.filter((i) => i.projectId === projectId);
  return (
    <div className="space-y-1 rounded-md border border-border p-2">
      <p className="text-xs font-semibold">Quality inspections (QMS)</p>
      {inspections.length ? (
        <ul className="text-xs">
          {inspections.map((i) => (
            <li
              key={i.id}
              className={i.status === "Failed" ? "text-destructive" : ""}
            >
              {i.libraryInspectionName} · {i.status}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">
          None set up for this project yet.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        Record the failure and its corrective action there.
      </p>
      <Button size="sm" variant="outline" onClick={onOpen}>
        Open QMS for this project
      </Button>
    </div>
  );
}

/** Shown above a project's QMS inspections, so quality staff see what the customer reported. */
export function ProjectOpenComplaints({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState<AssistantAction[]>([]);
  useEffect(() => {
    void projectItems(projectId)
      .then((found) =>
        setOpen(
          found.filter(
            (a) =>
              a.kind === "complaint" &&
              a.status !== "resolved" &&
              a.status !== "rejected",
          ),
        ),
      )
      .catch(() => setOpen([]));
  }, [projectId]);
  if (!open.length) return null;
  return (
    <div
      role="note"
      className="mb-3 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm"
    >
      <p className="font-semibold">Open customer complaints</p>
      {open.map((a) => (
        <p key={a.id} className="break-words">
          {a.summary}
          {a.due_date ? ` · resolve by ${a.due_date}` : ""}
        </p>
      ))}
    </div>
  );
}
