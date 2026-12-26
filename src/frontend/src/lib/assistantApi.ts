// The Assistant Inbox's reads and writes. All run as the signed-in user, so
// email permission and mailbox access are enforced by the database.

import type { EmailAlertMatchedRecord, EmailAlertSeverity } from "../types";
import { todayIST } from "./businessDate";
import { getSupabase, isSupabaseConfigured } from "./supabaseClient";

export type ActionStatus = "new" | "acknowledged" | "resolved" | "rejected";
export type ActionTab = "pending" | "postponed" | "history";

export interface PoDetails {
  po?: {
    customerName: string | null;
    customerId: string | null;
    poNumber: string | null;
    poDate: string | null;
    deliveryDate: string | null;
    deliveryAddress: string | null;
    taxInfo: string | null;
    conditions: string | null;
    currency: string | null;
    items: Array<{
      description: string;
      hsn: string | null;
      quantity: number | null;
      unit: string | null;
      unitPrice: number | null;
      deliveryDate: string | null;
    }>;
    quotationCandidates: Array<{ id: string; label?: string; reason: string }>;
    projectCandidates: Array<{ id: string; label?: string; reason: string }>;
  };
  relation?: "new" | "revision" | "duplicate";
  existingPoId?: string | null;
  attachmentsRead?: string[];
  attachmentsNotRead?: string[];
}

export interface AssistantAction {
  id: string;
  kind: string;
  status: ActionStatus;
  severity: EmailAlertSeverity;
  summary: string;
  issue_type: string;
  recommended_action: string | null;
  matched_records: EmailAlertMatchedRecord[];
  details: PoDetails & Record<string, unknown>;
  result: Record<string, string>;
  email_message_id: string | null;
  email_account_id: string;
  assigned_to: string | null;
  postponed_until: string | null;
  due_date: string | null;
  read_by: string[];
  created_at: string;
  updated_at: string;
}

export interface ActionEvent {
  id: number;
  actor: string | null;
  event: string;
  detail: Record<string, unknown>;
  created_at: string;
}

const RANK: Record<EmailAlertSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

/** Most urgent first: priority, then the nearest due date, then the newest. */
export const byUrgency = (a: AssistantAction, b: AssistantAction) =>
  RANK[a.severity] - RANK[b.severity] ||
  (a.due_date ?? "9999").localeCompare(b.due_date ?? "9999") ||
  b.created_at.localeCompare(a.created_at);

function client() {
  if (!isSupabaseConfigured) throw new Error("Supabase is not configured");
  return getSupabase();
}
function fail(error: { message: string } | null) {
  if (error) throw new Error(error.message);
}

export async function listActions(tab: ActionTab): Promise<AssistantAction[]> {
  let query = client().from("email_operational_alerts").select("*").limit(200);
  const today = todayIST();
  if (tab === "history") {
    query = query
      .in("status", ["resolved", "rejected"])
      .order("updated_at", { ascending: false });
  } else {
    query = query
      .in("status", ["new", "acknowledged"])
      .order("created_at", { ascending: false });
    query =
      tab === "postponed"
        ? query.gt("postponed_until", today)
        : query.or(`postponed_until.is.null,postponed_until.lte.${today}`);
  }
  const { data, error } = await query;
  fail(error);
  const rows = (data ?? []) as AssistantAction[];
  return tab === "history" ? rows : rows.sort(byUrgency);
}

export async function countUnreadActions(userId: string): Promise<number> {
  if (!isSupabaseConfigured) return 0;
  const { count, error } = await getSupabase()
    .from("email_operational_alerts")
    .select("id", { count: "exact", head: true })
    .eq("status", "new")
    .not("read_by", "cs", `{${userId}}`)
    .or(`postponed_until.is.null,postponed_until.lte.${todayIST()}`);
  return error ? 0 : (count ?? 0);
}

export async function markActionsRead(ids: string[]): Promise<void> {
  if (ids.length)
    await client().rpc("mark_assistant_actions_read", { p_ids: ids });
}

export async function updateAction(
  id: string,
  patch: Partial<
    Pick<
      AssistantAction,
      | "status"
      | "severity"
      | "due_date"
      | "assigned_to"
      | "postponed_until"
      | "result"
    >
  > & { resolved_at?: string },
): Promise<void> {
  const { data, error } = await client()
    .from("email_operational_alerts")
    .update(patch)
    .eq("id", id)
    .select("id");
  fail(error);
  if (!data?.length)
    throw new Error("You are not allowed to change this item.");
}

export async function getAction(id: string): Promise<AssistantAction | null> {
  const { data, error } = await client()
    .from("email_operational_alerts")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  fail(error);
  return data as AssistantAction | null;
}

export async function listActionEvents(
  alertId: string,
): Promise<ActionEvent[]> {
  const { data, error } = await client()
    .from("assistant_action_events")
    .select("id, actor, event, detail, created_at")
    .eq("alert_id", alertId)
    .order("id");
  fail(error);
  return (data ?? []) as ActionEvent[];
}

export async function listAssignees(
  accountId: string,
): Promise<Array<{ id: string; name: string }>> {
  const { data, error } = await client().rpc("assistant_assignees", {
    p_account: accountId,
  });
  fail(error);
  return (data ?? []) as Array<{ id: string; name: string }>;
}

/** Remembers that an email belongs to these records. Repeating it is harmless. */
export async function linkEmail(
  emailMessageId: string,
  links: Array<{
    type:
      | "project"
      | "customer_po"
      | "quotation"
      | "customer"
      | "vendor"
      | "invoice"
      | "payable"
      | "company_po"
      | "delivery_challan"
      | "drawing";
    id: string;
  }>,
): Promise<void> {
  if (!links.length) return;
  const { error } = await client()
    .from("email_record_links")
    .upsert(
      links.map((l) => ({
        email_message_id: emailMessageId,
        record_type: l.type,
        record_id: l.id,
      })),
      {
        onConflict: "email_message_id,record_type,record_id",
        ignoreDuplicates: true,
      },
    );
  fail(error);
}

/** When we first wrote back in this conversation after the message arrived. */
export async function acknowledgedAt(message: {
  id: string;
  conversationId?: string;
  sentAt?: number;
}): Promise<string | null> {
  const db = client();
  const after = new Date(message.sentAt ?? 0).toISOString();
  const [mail, sends] = await Promise.all([
    message.conversationId
      ? db
          .from("email_messages")
          .select("sent_at")
          .eq("conversation_id", message.conversationId)
          .eq("direction", "out")
          .gt("sent_at", after)
          .order("sent_at")
          .limit(1)
      : Promise.resolve({ data: [], error: null }),
    db
      .from("email_outbound_sends")
      .select("sent_at")
      .eq("reply_to_message_id", message.id)
      .eq("status", "sent")
      .order("sent_at")
      .limit(1),
  ]);
  fail(mail.error);
  fail(sends.error);
  return (
    [...(mail.data ?? []), ...(sends.data ?? [])]
      .map((r) => r.sent_at as string)
      .sort()[0] ?? null
  );
}

/** Server arrival and FabFlow arrival, to tell mail delay from sync delay. */
export async function messageTiming(emailMessageId: string): Promise<{
  sentAt: string | null;
  receivedAt: string | null;
  storedAt: string;
} | null> {
  const { data } = await client()
    .from("email_messages")
    .select("sent_at, received_at, created_at")
    .eq("id", emailMessageId)
    .maybeSingle();
  return data
    ? {
        sentAt: data.sent_at,
        receivedAt: data.received_at,
        storedAt: data.created_at,
      }
    : null;
}
