// Add, edit, order and show/hide additional information on any record.
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ArrowDown, ArrowUp, NotebookPen, Pencil, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  deleteRecordNote,
  loadRecordNotes,
  notesFor,
  saveRecordNote,
  useRecordNotes,
} from "../lib/recordNotes";
import { categoryLabel, effectiveWorkSpecs, specLines } from "../lib/workSpecs";
import { useStore } from "../store";
import type { NoteRecordType, RecordNote } from "../types";

const empty = {
  id: undefined as string | undefined,
  title: "",
  body: "",
  customerVisible: false,
};

/** A label wrapping its control component. */
export function Field({
  children,
  className,
}: { children: ReactNode; className?: string }) {
  // biome-ignore lint/a11y/noLabelWithoutControl: the control is passed in as a child
  return <label className={className}>{children}</label>;
}

export const run = async (job: () => Promise<unknown>, done?: string) => {
  try {
    await job();
    if (done) toast.success(done);
    return true;
  } catch (e) {
    toast.error(e instanceof Error ? e.message : "That did not work.");
    return false;
  }
};

/** `projectIds`: projects whose notes and specifications can be copied in as
 *  this record's own, editable rows (later project edits do not change them). */
export function RecordNotesPanel({
  type,
  id,
  projectIds = [],
}: { type: NoteRecordType; id: string; projectIds?: (string | undefined)[] }) {
  const all = useRecordNotes((s) => s.notes);
  const projects = useStore((s) => s.projects);
  const [draft, setDraft] = useState(empty);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void run(() => loadRecordNotes());
  }, []);
  const notes = notesFor(all, type, id);
  const nextPosition = notes.reduce((m, n) => Math.max(m, n.position), 0) + 1;

  const sources = [...new Set(projectIds.filter((p): p is string => !!p))]
    .flatMap((pid) => {
      if (type === "project" && pid === id) return [];
      const p = projects.find((x) => x.id === pid);
      if (!p) return [];
      return [
        ...notesFor(all, "project", pid).map((n) => ({
          title: n.title,
          body: n.body,
          customerVisible: n.customerVisible,
        })),
        ...effectiveWorkSpecs(p)
          .filter((w) => w.specs.length > 0)
          .map((w) => ({
            title: `${w.category} (${p.projectName || categoryLabel(p)})`,
            body: specLines(w),
            customerVisible: !!w.customerVisible,
          })),
      ];
    })
    .filter(
      (src) => !notes.some((n) => n.title === src.title && n.body === src.body),
    );

  const save = async (
    n: Omit<RecordNote, "id"> & { id?: string },
    done?: string,
  ) => {
    setBusy(true);
    const ok = await run(() => saveRecordNote(n), done);
    setBusy(false);
    return ok;
  };
  const move = async (i: number, by: number) => {
    const a = notes[i];
    const b = notes[i + by];
    if (!a || !b) return;
    await save({ ...a, position: b.position });
    await save({ ...b, position: a.position });
  };

  return (
    <div className="space-y-3" data-ocid="record_notes.panel">
      {notes.length === 0 && (
        <p className="text-sm text-muted-foreground">Nothing added yet.</p>
      )}
      {notes.map((n, i) => (
        <div key={n.id} className="rounded-md border p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              {n.title && (
                <p className="text-sm font-medium break-words">{n.title}</p>
              )}
              <p className="text-sm whitespace-pre-line break-words">
                {n.body}
              </p>
              <Badge
                variant={n.customerVisible ? "default" : "secondary"}
                className="mt-1"
              >
                {n.customerVisible ? "Shown to customer" : "Internal only"}
              </Badge>
            </div>
            <div className="flex shrink-0">
              <Button
                size="icon"
                variant="ghost"
                aria-label="Move up"
                disabled={busy || i === 0}
                onClick={() => move(i, -1)}
              >
                <ArrowUp className="h-4 w-4" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label="Move down"
                disabled={busy || i === notes.length - 1}
                onClick={() => move(i, 1)}
              >
                <ArrowDown className="h-4 w-4" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label="Edit note"
                onClick={() => setDraft(n)}
              >
                <Pencil className="h-4 w-4" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label="Delete note"
                disabled={busy}
                onClick={() => {
                  if (window.confirm("Delete this note?"))
                    void run(() => deleteRecordNote(n.id));
                }}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
      ))}
      {sources.length > 0 && (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          data-ocid="record_notes.copy_from_project"
          onClick={async () => {
            let position = nextPosition;
            for (const src of sources)
              if (
                !(await save({
                  ...src,
                  recordType: type,
                  recordId: id,
                  position: position++,
                }))
              )
                break;
          }}
        >
          Copy {sources.length} item{sources.length > 1 ? "s" : ""} from project
        </Button>
      )}
      <div className="space-y-2 rounded-md border border-dashed p-3">
        <Input
          placeholder="Heading (optional)"
          value={draft.title}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          data-ocid="record_notes.title"
        />
        <Textarea
          placeholder="Specification, instruction or any other information"
          value={draft.body}
          onChange={(e) => setDraft({ ...draft, body: e.target.value })}
          data-ocid="record_notes.body"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Field className="flex items-center gap-2 text-sm">
            <Switch
              checked={draft.customerVisible}
              onCheckedChange={(v) =>
                setDraft({ ...draft, customerVisible: v })
              }
              data-ocid="record_notes.visible"
            />
            Show on customer documents
          </Field>
          <div className="flex gap-2">
            {draft.id && (
              <Button size="sm" variant="ghost" onClick={() => setDraft(empty)}>
                Cancel
              </Button>
            )}
            <Button
              size="sm"
              disabled={busy || !draft.body.trim()}
              data-ocid="record_notes.save"
              onClick={async () => {
                const current = notes.find((n) => n.id === draft.id);
                if (
                  await save(
                    {
                      ...draft,
                      recordType: type,
                      recordId: id,
                      position: current?.position ?? nextPosition,
                    },
                    "Saved",
                  )
                )
                  setDraft(empty);
              }}
            >
              {draft.id ? "Save changes" : "Add"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function RecordNotesButton(props: {
  type: NoteRecordType;
  id: string;
  projectIds?: (string | undefined)[];
  className?: string;
  iconOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const count = useRecordNotes(
    (s) => notesFor(s.notes, props.type, props.id).length,
  );
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={props.className}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        data-ocid="record_notes.open"
        title="Additional information"
      >
        <NotebookPen className="h-4 w-4" />
        {!props.iconOnly && <span className="ml-1">Information</span>}
        {count > 0 && <span className="ml-1 text-xs">({count})</span>}
      </Button>
      {open && (
        <Dialog open onOpenChange={setOpen}>
          <DialogContent
            className="max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <DialogHeader>
              <DialogTitle>Additional information</DialogTitle>
            </DialogHeader>
            <RecordNotesPanel
              type={props.type}
              id={props.id}
              projectIds={props.projectIds}
            />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
