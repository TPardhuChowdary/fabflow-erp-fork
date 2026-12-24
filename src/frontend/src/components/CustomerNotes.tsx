import { customerNotesFor, notesFor, useRecordNotes } from "../lib/recordNotes";
// What documents print. Inline styles only: the PDF and print windows have no
// app CSS. Only customer-visible notes ever reach this block.
import type { NoteRecordType, RecordNote } from "../types";

export function NotesBlock({ notes }: { notes: RecordNote[] }) {
  if (notes.length === 0) return null;
  return (
    <div
      style={{
        border: "1px solid #d1d5db",
        borderRadius: "4px",
        padding: "8px 14px",
        marginBottom: "14px",
        fontSize: "12px",
        color: "#111",
      }}
    >
      <div
        style={{
          fontWeight: 700,
          fontSize: "11px",
          letterSpacing: "0.6px",
          color: "#6b7280",
          marginBottom: "4px",
        }}
      >
        ADDITIONAL INFORMATION
      </div>
      {notes.map((n) => (
        <div key={n.id} style={{ breakInside: "avoid", marginBottom: "4px" }}>
          {n.title && <div style={{ fontWeight: 700 }}>{n.title}</div>}
          <div style={{ whiteSpace: "pre-line" }}>{n.body}</div>
        </div>
      ))}
    </div>
  );
}

/** `internal` is for documents that never leave the company (job cards). */
export function CustomerNotes({
  type,
  id,
  internal,
}: { type: NoteRecordType; id: string; internal?: boolean }) {
  const notes = useRecordNotes((s) => s.notes);
  return (
    <NotesBlock
      notes={(internal ? notesFor : customerNotesFor)(notes, type, id)}
    />
  );
}
