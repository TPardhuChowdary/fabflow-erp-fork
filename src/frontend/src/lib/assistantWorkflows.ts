// Enquiry, complaint, drawing, finance and project items; follow-ups and the briefing.
// Everything runs as the signed-in user, so the database applies permissions.

import { type AssistantAction, linkEmail, updateAction } from "./assistantApi";
import { getSupabase } from "./supabaseClient";

export const ITEM_KINDS = [
  "enquiry",
  "complaint",
  "drawing",
  "finance",
  "project_update",
] as const;

export const KIND_LABEL: Record<string, string> = {
  customer_po: "Customer PO",
  enquiry: "Enquiry",
  complaint: "Complaint",
  drawing: "Drawing",
  finance: "Finance",
  project_update: "Project",
  follow_up: "Follow-up",
};

export interface MailLine {
  description: string;
  quantity: number | null;
  unit: string | null;
  material: string | null;
  thickness: string | null;
  finish: string | null;
  dimensions: string | null;
  drawingNumber: string | null;
  revision: string | null;
}

export interface MailItem {
  kind: string;
  category: string | null;
  isRevision: boolean;
  customerId: string | null;
  customerName: string | null;
  vendorId: string | null;
  vendorName: string | null;
  poNumber: string | null;
  invoiceNumber: string | null;
  quotationNumber: string | null;
  dcNumber: string | null;
  paymentReference: string | null;
  documentDate: string | null;
  dueDate: string | null;
  amount: number | null;
  gstAmount: number | null;
  lines: MailLine[];
  notes: Array<{ label: string; value: string }>;
  suggestedReply: string | null;
  projectCandidates: Array<{ id: string; label?: string; reason: string }>;
  quotationCandidates: Array<{ id: string; label?: string; reason: string }>;
}

export interface RecordMatch {
  type: string;
  id: string;
  label: string;
  info?: string;
}

export interface ItemDetails {
  item?: MailItem;
  matches?: RecordMatch[];
  duplicateOf?: RecordMatch | null;
  drawingRelation?: "new" | "revision" | "duplicate" | null;
  openJobs?: string[];
  attachmentsNotRead?: string[];
  // follow-up on a sent quotation
  quotationId?: string;
  quotationNo?: string;
  to?: string[];
  sentAt?: string;
}

export const itemDetails = (a: AssistantAction) =>
  a.details as unknown as ItemDetails;

/** A requirement as one line of text, with only what the email stated. */
export const lineText = (l: MailLine) =>
  [
    l.description,
    l.material,
    l.thickness,
    l.finish,
    l.dimensions,
    l.drawingNumber &&
      `Drg ${l.drawingNumber}${l.revision ? ` Rev ${l.revision}` : ""}`,
  ]
    .filter(Boolean)
    .join(", ");

/** What a person has to find out before this can be acted on. */
export function missingFacts(item: MailItem): string[] {
  if (item.kind !== "enquiry") return [];
  const none = (pick: (l: MailLine) => unknown) =>
    item.lines.filter((l) => !pick(l)).length;
  const out: string[] = [];
  if (!item.lines.length) out.push("what is to be made");
  else {
    const qty = none((l) => l.quantity);
    const material = none((l) => l.material);
    if (qty) out.push(`quantity on ${qty} of ${item.lines.length} lines`);
    if (material)
      out.push(`material on ${material} of ${item.lines.length} lines`);
  }
  if (!item.dueDate) out.push("date the quotation is needed by");
  return out;
}

export interface QuotationPrefill {
  alertId: string;
  emailMessageId: string | null;
  customerId: string;
  /** qty 0 = not stated in the email; prices are never filled. */
  lines: Array<{ desc: string; qty: number }>;
}

export function quotationPrefill(a: AssistantAction): QuotationPrefill {
  const item = itemDetails(a).item;
  return {
    alertId: a.id,
    emailMessageId: a.email_message_id,
    customerId: item?.customerId ?? "",
    lines: (item?.lines ?? []).map((l) => ({
      desc: lineText(l),
      qty: l.quantity ?? 0,
    })),
  };
}

export const drawingFileName = (line: MailLine | undefined, fallback: string) =>
  (line?.drawingNumber
    ? `${line.drawingNumber}${line.revision ? ` Rev ${line.revision}` : ""}`
    : fallback.replace(/\.(pdf|jpe?g|png|webp|gif)$/i, "")
  )
    .replace(/[\\/:*?"<>|]+/g, "-")
    .trim()
    .slice(0, 120);

/** Fixed wording: a follow-up needs no AI, and states nothing but what was sent. */
export function followUpDraft(d: ItemDetails, company: string) {
  const sent = d.sentAt
    ? new Date(d.sentAt).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "long",
        timeZone: "Asia/Kolkata",
      })
    : "";
  return {
    to: d.to ?? [],
    subject: `Following up: quotation ${d.quotationNo}`,
    body: `Dear Sir/Madam,\n\nWe sent you our quotation ${d.quotationNo}${sent ? ` on ${sent}` : ""}. Could you let us know whether you need any clarification, or your decision on it?\n\nRegards,\n${company}`,
  };
}

/** After the drafted quotation is saved: tie it to the enquiry and its email. */
export async function linkQuotation(
  prefill: Pick<QuotationPrefill, "alertId" | "emailMessageId" | "customerId">,
  quotationId: string,
  quotationNo: string,
): Promise<void> {
  if (prefill.emailMessageId)
    await linkEmail(prefill.emailMessageId, [
      { type: "quotation", id: quotationId },
      ...(prefill.customerId
        ? [{ type: "customer" as const, id: prefill.customerId }]
        : []),
    ]);
  await updateAction(prefill.alertId, {
    status: "acknowledged",
    result: { quotationId, quotationNo },
  });
}

export const STAGE_LABEL: Record<string, string> = {
  received: "Received",
  assigned: "Assigned",
  unanswered: "Unanswered",
  acknowledged: "Replied",
  clarified: "Customer answered",
  quoted: "Quotation drafted",
  sent: "Quotation sent",
  revised: "Quotation revised",
  accepted: "Accepted",
  rejected: "Rejected",
};

export async function listStages(): Promise<Map<string, string>> {
  const { data, error } = await getSupabase().rpc("enquiry_lifecycle");
  if (error) throw new Error(error.message);
  return new Map(
    ((data ?? []) as Array<{ alert_id: string; stage: string }>).map((r) => [
      r.alert_id,
      r.stage,
    ]),
  );
}

export interface BriefingRow {
  section: string;
  total: number;
  record_type: string;
  record_id: string;
  title: string;
  detail: string;
  due: string | null;
}

export const BRIEFING_SECTIONS: Array<[string, string]> = [
  ["overdue_tasks", "Overdue tasks"],
  ["complaints", "Customer complaints"],
  ["purchase_orders", "New purchase orders"],
  ["enquiries", "New enquiries"],
  ["quotations", "Pending quotations"],
  ["follow_ups", "Follow-ups due"],
  ["unanswered", "Unanswered emails"],
  ["drawings", "Drawings received"],
  ["deliveries", "Delivery deadlines"],
  ["receivables", "Overdue payments to collect"],
  ["payables", "Payments to make"],
  ["supplier_commitments", "Expected from suppliers"],
  ["developments", "Project developments"],
  ["finance", "Financial mail"],
  ["other_email", "Other mail needing attention"],
];

export async function getBriefing(): Promise<BriefingRow[]> {
  const { data, error } = await getSupabase().rpc("assistant_briefing");
  if (error) throw new Error(error.message);
  return (data ?? []) as BriefingRow[];
}

export interface AssistantSettings {
  followUpDays: number;
  quoteFollowUpDays: number;
  briefingDays: number;
  workDays: number[];
  workStart: number;
  workEnd: number;
  escalateTo: string | null;
  /** HH:MM, India time: when the day's briefing is announced in the app. */
  briefingTime: string;
}

export async function getAssistantSettings(): Promise<AssistantSettings> {
  const { data, error } = await getSupabase().rpc("assistant_settings");
  if (error) throw new Error(error.message);
  return data as AssistantSettings;
}

export async function saveAssistantSettings(
  settings: AssistantSettings,
): Promise<void> {
  const { error } = await getSupabase().from("company_settings").upsert(
    {
      setting_key: "assistant_settings",
      setting_value: settings,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "organization_id,setting_key" },
  );
  if (error) throw new Error(error.message);
}

/** Items confirmed against a project: its complaints, drawings and decisions. */
export async function projectItems(
  projectId: string,
): Promise<AssistantAction[]> {
  const { data, error } = await getSupabase()
    .from("email_operational_alerts")
    .select("*")
    .eq("result->>projectId", projectId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw new Error(error.message);
  return (data ?? []) as AssistantAction[];
}
