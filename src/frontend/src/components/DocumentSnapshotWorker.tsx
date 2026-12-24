// While FabFlow is open and the WhatsApp assistant is switched on, keep a
// current PDF of each document in private storage and make the ones asked for
// on WhatsApp. Same renderers as Download PDF; nothing is shown on screen.
import { useEffect } from "react";
import { useAuth } from "../AuthContext";
import {
  RECORD_TYPES,
  documentRecords,
  fingerprint,
  sha256,
} from "../lib/share/documentRecords";
import { refreshDocumentData, shareDocFor } from "../lib/share/documentSources";
import type { ShareDocType } from "../lib/share/shareApi";
import { getSupabase, isSupabaseConfigured } from "../lib/supabaseClient";
import { hasPermission } from "../permissions";
import { useStore } from "../store";

const IDLE = 20_000;
const NEXT = 4_000;
/** between two PDFs nobody has asked for yet: drawing one briefly holds the page */
const AHEAD = 15_000;
// ponytail: only recent documents are drawn ahead of time; an older one is made
// when somebody asks for it
const RECENT = 120 * 86_400_000;

/** A PDF drawn before the data arrived would be wrong, so wait for all of it. */
function ready(): boolean {
  const s = useStore.getState();
  return [
    s.settingsHydration,
    s.customersHydration,
    s.invoicesHydration,
    s.quotationsHydration,
    s.deliveryChallansHydration,
    s.companyPOsHydration,
  ].every((h) => h.status === "success");
}

async function store(
  type: ShareDocType,
  id: string,
  print: string,
  params: Record<string, string>,
): Promise<string> {
  const sb = getSupabase();
  const stored = () =>
    sb
      .from("document_snapshots")
      .select("id")
      .eq("doc_type", type)
      .eq("doc_id", id)
      .eq("fingerprint", print)
      .maybeSingle();
  const before = await stored();
  if (before.data) return before.data.id as string;
  const doc = shareDocFor(type, id, params);
  const file = await doc.getFile();
  const org = await sb.rpc("current_organization_id");
  if (org.error || !org.data) throw new Error("No organisation");
  const path = `${org.data}/snapshot/${type}/${crypto.randomUUID()}.pdf`;
  const up = await sb.storage
    .from("shared-documents")
    .upload(path, file.blob, { contentType: "application/pdf" });
  if (up.error) throw new Error(up.error.message);
  const row = await sb
    .from("document_snapshots")
    .insert({
      doc_type: type,
      doc_id: id,
      doc_number: doc.number,
      fingerprint: print,
      storage_path: path,
      file_name: file.fileName,
    })
    .select("id")
    .single();
  if (!row.error) return row.data.id as string;
  // somebody else stored the same page first: use theirs
  const have = await stored();
  if (!have.data) throw new Error(row.error.message);
  return have.data.id as string;
}

/** Every stored page, a thousand rows at a time (the API's own limit). */
async function storedKeys(): Promise<Set<string>> {
  const keys = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await getSupabase()
      .from("document_snapshots")
      .select("doc_type,doc_id,fingerprint")
      .order("id")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const d of data)
      keys.add(`${d.doc_type}:${d.doc_id}:${d.fingerprint}`);
    if (data.length < 1000) return keys;
  }
}

/** Makes one PDF if one is needed; returns how long to wait before the next. */
function makeWorker() {
  let enabled = { on: false, at: 0 };
  let have: Set<string> | undefined;
  const skip = new Set<string>();
  // only draw what this person can see all of, or figures would be missing
  const allowed = new Map<ShareDocType, boolean>();
  const mayDraw = async (type: ShareDocType) => {
    let may = allowed.get(type);
    if (may === undefined) {
      const { data } = await getSupabase().rpc("document_allowed", {
        p_doc_type: type,
      });
      may = data === true;
      allowed.set(type, may);
    }
    return may;
  };

  return async (): Promise<number> => {
    const sb = getSupabase();
    if (Date.now() - enabled.at > 5 * 60_000) {
      const { data } = await sb
        .from("agent_settings")
        .select("whatsapp_enabled")
        .maybeSingle();
      enabled = { on: data?.whatsapp_enabled === true, at: Date.now() };
      allowed.clear();
    }
    if (!enabled.on || !ready()) return IDLE;

    const asked = await sb
      .from("document_render_requests")
      .select("id,doc_type,doc_id,params")
      .eq("status", "pending")
      .gt("expires_at", new Date().toISOString())
      .order("created_at")
      .limit(5);
    for (const r of asked.data ?? []) {
      const type = r.doc_type as ShareDocType;
      if (skip.has(r.id) || !(await mayDraw(type))) continue;
      skip.add(r.id);
      try {
        await refreshDocumentData();
        const record = (RECORD_TYPES as readonly string[]).includes(type)
          ? documentRecords(type as (typeof RECORD_TYPES)[number]).find(
              (d) => d.id === r.doc_id,
            )?.record
          : undefined;
        // reports are computed afresh each time
        const print = record
          ? await fingerprint(record)
          : await sha256(`request:${r.id}`);
        const snapshot = await store(type, r.doc_id, print, r.params ?? {});
        const done = await sb
          .from("document_render_requests")
          .update({ status: "ready", snapshot_id: snapshot })
          .eq("id", r.id)
          .select("id");
        if (done.data?.length)
          await sb.functions.invoke("whatsapp-webhook", {
            body: { deliver: r.id },
          });
      } catch (e) {
        await sb
          .from("document_render_requests")
          .update({
            status: "failed",
            error: (e instanceof Error ? e.message : String(e)).slice(0, 200),
          })
          .eq("id", r.id);
      }
      return NEXT;
    }

    have ??= await storedKeys();
    for (const type of RECORD_TYPES) {
      if (!(await mayDraw(type))) continue;
      const recent = documentRecords(type)
        .filter((d) => d.createdAt > Date.now() - RECENT)
        .sort((a, b) => b.createdAt - a.createdAt);
      for (const d of recent) {
        const print = await fingerprint(d.record);
        const key = `${type}:${d.id}:${print}`;
        if (have.has(key) || skip.has(key)) continue;
        try {
          await store(type, d.id, print, {});
          have.add(key);
        } catch (e) {
          skip.add(key);
          console.warn("[snapshots]", type, d.number, e);
        }
        return AHEAD;
      }
    }
    return IDLE;
  };
}

export function DocumentSnapshotWorker() {
  const { currentUser } = useAuth();
  useEffect(() => {
    if (!currentUser || !isSupabaseConfigured) return;
    // the same permission that lets someone create a secure document link
    if (!hasPermission(currentUser, "document_sharing.link_create")) return;
    // the letterhead is only readable with settings access
    if (!hasPermission(currentUser, "settings.view")) return;
    const work = makeWorker();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      let wait = IDLE;
      try {
        wait = await work();
      } catch (e) {
        console.warn("[snapshots]", e);
      }
      if (!stopped) timer = setTimeout(tick, wait);
    };
    timer = setTimeout(tick, 10_000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [currentUser]);
  return null;
}
