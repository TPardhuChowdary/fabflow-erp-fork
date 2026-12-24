// One notes store for every record type. Notes are internal unless a person
// marks them customer visible; documents may only ever print the visible ones
// (customerNotesFor). Never persisted to the browser.
import { create } from "zustand";
import type { NoteRecordType, RecordNote } from "../types";
import { check } from "./programmeApi";
import { getSupabase, isSupabaseConfigured } from "./supabaseClient";

export const useRecordNotes = create<{ notes: RecordNote[] }>(() => ({
  notes: [],
}));

export const notesFor = (
  notes: RecordNote[],
  type: NoteRecordType,
  id: string,
) =>
  notes
    .filter((n) => n.recordType === type && n.recordId === id)
    .sort((a, b) => a.position - b.position);

export const customerNotesFor = (
  notes: RecordNote[],
  type: NoteRecordType,
  id: string,
) => notesFor(notes, type, id).filter((n) => n.customerVisible === true);

type Row = {
  id: string;
  record_type: NoteRecordType;
  record_id: string;
  title: string;
  body: string;
  customer_visible: boolean;
  position: number;
};
const toNote = (r: Row): RecordNote => ({
  id: r.id,
  recordType: r.record_type,
  recordId: r.record_id,
  title: r.title,
  body: r.body,
  customerVisible: r.customer_visible,
  position: r.position,
});

let pending: Promise<void> | null = null;

/** Loads every note the user may see (paged: the API caps a response at 1000). */
export function loadRecordNotes(force = false): Promise<void> {
  if (!isSupabaseConfigured) return Promise.resolve();
  if (pending && !force) return pending;
  pending = (async () => {
    const all: Row[] = [];
    for (let from = 0; ; from += 1000) {
      const page = check(
        await getSupabase()
          .from("record_notes")
          .select(
            "id,record_type,record_id,title,body,customer_visible,position",
          )
          .order("id")
          .range(from, from + 999),
      ) as Row[];
      all.push(...page);
      if (page.length < 1000) break;
    }
    useRecordNotes.setState({ notes: all.map(toNote) });
  })().catch((e) => {
    pending = null; // try again next time
    throw e;
  });
  return pending;
}

export function resetRecordNotes() {
  pending = null;
  useRecordNotes.setState({ notes: [] });
}

export async function saveRecordNote(
  n: Omit<RecordNote, "id"> & { id?: string },
) {
  const fields = {
    title: n.title.trim(),
    body: n.body.trim(),
    customer_visible: n.customerVisible,
    position: n.position,
  };
  const sb = getSupabase().from("record_notes");
  const rows = check(
    n.id
      ? await sb.update(fields).eq("id", n.id).select("*")
      : await sb
          .insert({
            ...fields,
            record_type: n.recordType,
            record_id: n.recordId,
          })
          .select("*"),
  ) as Row[];
  if (!rows?.length)
    throw new Error("You don't have permission to change these notes.");
  const saved = toNote(rows[0]);
  useRecordNotes.setState((s) => ({
    notes: [...s.notes.filter((x) => x.id !== saved.id), saved],
  }));
}

export async function deleteRecordNote(id: string) {
  const rows = check(
    await getSupabase().from("record_notes").delete().eq("id", id).select("id"),
  );
  if (!rows?.length)
    throw new Error("You don't have permission to delete this note.");
  useRecordNotes.setState((s) => ({
    notes: s.notes.filter((x) => x.id !== id),
  }));
}
