// The web chat survives a reload: it is read back from the turns already saved
// on the server, and a proposal waiting for Confirm is kept beside WhatsApp's.
import { getSupabase, isSupabaseConfigured } from "@/lib/supabaseClient";
import type { LlmContentBlock, LlmMessage } from "./llm/client";
import type { PendingToolCall } from "./llm/orchestrator";

export interface WaitingAction {
  id: string;
  messages: LlmMessage[];
  pendingCalls: PendingToolCall[];
}

export interface SavedTurn {
  question: string;
  answer: string;
  attachments: LlmContentBlock[];
}

const HOURS = 24;
const key = (userId: string) => `fabflow-agent-chat:${userId}`;
const row = (userId: string) => `web:${userId}`;

// which chat is open is a preference of this browser; the chat itself is on the server
export function conversationId(userId: string): string {
  let id: string | null = null;
  try {
    id = localStorage.getItem(key(userId));
  } catch {}
  return id ?? newConversation(userId);
}

export function newConversation(userId: string): string {
  const id = crypto.randomUUID();
  try {
    localStorage.setItem(key(userId), id);
  } catch {}
  return id;
}

export async function loadTurns(conversation: string): Promise<SavedTurn[]> {
  if (!isSupabaseConfigured) return [];
  const { data, error } = await getSupabase()
    .from("agent_turns")
    .select("question, answer, attachments")
    .eq("conversation_id", conversation)
    .order("created_at", { ascending: false })
    .limit(50);
  return error ? [] : (data as SavedTurn[]).reverse();
}

/** What the model is given after a reload: the words and the recent files. */
export function toHistory(turns: SavedTurn[]): LlmMessage[] {
  return turns.slice(-12).flatMap((t): LlmMessage[] => [
    ...(t.question || t.attachments.length
      ? [
          {
            role: "user" as const,
            content: [
              { type: "text" as const, text: t.question || "(file)" },
              ...t.attachments,
            ],
          },
        ]
      : []),
    ...(t.answer
      ? [
          {
            role: "assistant" as const,
            content: [{ type: "text" as const, text: t.answer }],
          },
        ]
      : []),
  ]);
}

/** False if it could not be kept; the card still works until the page closes. */
export async function saveWaiting(
  userId: string,
  waiting: WaitingAction,
): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  const { error } = await getSupabase()
    .from("whatsapp_pending_actions")
    .upsert({
      phone: row(userId),
      user_id: userId,
      payload: waiting,
      expires_at: new Date(Date.now() + HOURS * 3_600_000).toISOString(),
    });
  return !error;
}

export async function loadWaiting(
  userId: string,
): Promise<WaitingAction | null> {
  if (!isSupabaseConfigured) return null;
  const { data } = await getSupabase()
    .from("whatsapp_pending_actions")
    .select("payload")
    .eq("phone", row(userId))
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  return (data?.payload as WaitingAction | undefined) ?? null;
}

/**
 * Takes the waiting action so it can run once. "gone" means another tab already
 * used or replaced it (or it expired); "unknown" that the server did not answer.
 */
export async function claimWaiting(
  userId: string,
  id: string,
): Promise<"mine" | "gone" | "unknown"> {
  if (!isSupabaseConfigured) return "mine";
  const { data, error } = await getSupabase()
    .from("whatsapp_pending_actions")
    .delete()
    .eq("phone", row(userId))
    .eq("payload->>id", id)
    .gt("expires_at", new Date().toISOString())
    .select("phone");
  if (error) return "unknown";
  return data.length ? "mine" : "gone";
}

export async function dropWaiting(userId: string): Promise<void> {
  if (!isSupabaseConfigured) return;
  await getSupabase()
    .from("whatsapp_pending_actions")
    .delete()
    .eq("phone", row(userId));
}
