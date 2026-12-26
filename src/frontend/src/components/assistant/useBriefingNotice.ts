// Once a day, after the set time on a working day, say what the briefing holds.
// Shown in the app's existing top banner; only to people who can open the inbox.
import { useAuth } from "@/AuthContext";
import {
  BRIEFING_SECTIONS,
  type BriefingRow,
  getAssistantSettings,
  getBriefing,
} from "@/lib/assistantWorkflows";
import { briefingDue } from "@/lib/briefingDue";
import { todayIST } from "@/lib/businessDate";
import { getSupabase, isSupabaseConfigured } from "@/lib/supabaseClient";
import { canView } from "@/permissions";
import { useEffect, useState } from "react";

const OPEN = "open-briefing";
const READ = "briefing-read";
let requested = false; // for an inbox page that is not on screen yet

export const briefingRequested = () => requested;
export const clearBriefingRequest = () => {
  requested = false;
};
export function openBriefing() {
  requested = true;
  window.dispatchEvent(new Event(OPEN));
}
export const onOpenBriefing = (run: () => void) => {
  window.addEventListener(OPEN, run);
  return () => window.removeEventListener(OPEN, run);
};

export async function markBriefingRead(): Promise<void> {
  if (!isSupabaseConfigured) return;
  await getSupabase()
    .from("assistant_briefing_reads")
    .upsert({ day: todayIST() }, { onConflict: "user_id" });
  window.dispatchEvent(new Event(READ));
}

function summary(rows: BriefingRow[]): string {
  const totals = new Map(rows.map((r) => [r.section, r.total]));
  const parts = BRIEFING_SECTIONS.filter(([id]) => totals.has(id)).map(
    ([id, label]) => `${label}: ${totals.get(id)}`,
  );
  const more = parts.length - 4;
  return parts.slice(0, 4).join(" · ") + (more > 0 ? ` · ${more} more` : "");
}

export function useBriefingNotice(): string {
  const { currentUser } = useAuth();
  const [text, setText] = useState("");
  const id =
    currentUser && canView(currentUser, "email") ? currentUser.id : null;

  useEffect(() => {
    setText("");
    if (!id || !isSupabaseConfigured) return;
    let live = true;
    let settled = ""; // the day already announced or read
    const check = async () => {
      if (settled === todayIST()) return;
      const [settings, read] = await Promise.all([
        getAssistantSettings(),
        getSupabase()
          .from("assistant_briefing_reads")
          .select("day")
          .maybeSingle(),
      ]);
      if (read.data?.day === todayIST()) settled = todayIST();
      if (!briefingDue(new Date(), settings, read.data?.day ?? null)) return;
      const rows = await getBriefing();
      if (!live || !rows.length) return;
      settled = todayIST();
      setText(summary(rows));
    };
    // a failed check is simply tried again
    const run = () => void check().catch(() => {});
    const clear = () => {
      settled = todayIST();
      setText("");
    };
    run();
    const timer = setInterval(run, 2 * 60 * 1000);
    window.addEventListener(READ, clear);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener(READ, clear);
    };
  }, [id]);

  return text;
}
