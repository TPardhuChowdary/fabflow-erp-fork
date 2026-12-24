// Project timeline from linked records. A date appears only if a record holds it
// (or a person entered it as a milestone); nothing is estimated or back-filled.
import type {
  DeliveryChallan,
  Invoice,
  JobCard,
  MasterPO,
  Payment,
  Project,
  ProjectMilestone,
  Quotation,
} from "../types";
import { todayIST } from "./businessDate";
import { isTaxInvoice } from "./invoiceFinancials";

export const MILESTONES = [
  ["enquiry_received", "Enquiry received"],
  ["quotation_issued", "Quotation issued"],
  ["quotation_accepted", "Quotation accepted"],
  ["po_received", "Customer PO received"],
  ["project_started", "Project opened"],
  ["production_started", "Production started"],
  ["production_completed", "Production completed"],
  ["inspection_completed", "Inspection completed"],
  ["dispatch", "Dispatch"],
  ["invoice_issued", "Invoice issued"],
  ["payment_received", "Payment received"],
  ["project_completed", "Project completed"],
] as const;
export type MilestoneKey = (typeof MILESTONES)[number][0];

export interface TimelineEntry {
  key: MilestoneKey;
  label: string;
  /** First date it happened (IST, YYYY-MM-DD). */
  date?: string;
  /** Latest date when it happened more than once (part delivery, part payment). */
  last?: string;
  count?: number;
  source?: "record" | "manual";
}

export interface TimelineData {
  project: Project;
  quotations: Quotation[];
  customerPOs: MasterPO[];
  invoices: Invoice[];
  challans: DeliveryChallan[];
  payments: Payment[];
  jobCards: JobCard[];
  manual: ProjectMilestone[];
}

/** A stored date stays as written; a timestamp becomes its India date. */
export function istDate(
  v: string | number | undefined | null,
): string | undefined {
  if (!v) return undefined;
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : todayIST(d);
}

export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export function buildTimeline(d: TimelineData): TimelineEntry[] {
  const pid = d.project.id;
  const invoices = d.invoices.filter(
    (i) =>
      isTaxInvoice(i) &&
      (i.projectId === pid ||
        (i.lineItems ?? []).some((l) => l.projectId === pid)),
  );
  const invoiceIds = new Set(invoices.map((i) => i.id));
  const challans = d.challans.filter(
    (c) =>
      c.projectId === pid ||
      (c.projectEntries ?? []).some((e) => e.projectId === pid),
  );
  const jobs = d.jobCards.filter((j) => j.projectId === pid);
  const jobsDone =
    jobs.length > 0 && jobs.every((j) => j.status === "Completed");

  const records: Partial<
    Record<MilestoneKey, (string | number | undefined | null)[]>
  > = {
    quotation_issued: d.quotations.map((q) => q.quotationDate || q.createdAt),
    quotation_accepted: d.quotations.map((q) => q.approvedAt),
    po_received: [
      ...d.customerPOs.map((p) => p.poDate),
      ...(d.project.pos ?? []).map((p) => p.poDate),
    ],
    project_started: [d.project.createdAt],
    production_started: d.project.actualProductionStartDate
      ? [d.project.actualProductionStartDate]
      : jobs.map((j) => j.startTime || j.startDate),
    production_completed: jobsDone ? jobs.map((j) => j.endTime) : [],
    dispatch: challans.map((c) => c.dispatchDate),
    invoice_issued: invoices.map((i) => i.invoiceDate),
    payment_received: d.payments
      .filter((p) => invoiceIds.has(p.invoiceId))
      .map((p) => p.paymentDate),
    project_completed: [d.project.actualCompletionDate],
  };

  return MILESTONES.map(([key, label]) => {
    const dates = (records[key] ?? [])
      .map(istDate)
      .filter((x): x is string => !!x)
      .sort();
    // production is finished when the LAST job ends
    const first = key === "production_completed" ? dates.at(-1) : dates[0];
    if (first) {
      return {
        key,
        label,
        date: first,
        last:
          dates.length > 1 && dates.at(-1) !== first ? dates.at(-1) : undefined,
        count: dates.length,
        source: "record" as const,
      };
    }
    const m = d.manual.find((x) => x.projectId === pid && x.milestone === key);
    return m
      ? { key, label, date: m.occurredOn, source: "manual" as const }
      : { key, label };
  });
}

export interface Duration {
  label: string;
  days: number;
  /** true: the end has not happened yet, counted up to today. */
  running?: boolean;
}

export function durations(t: TimelineEntry[], today = todayIST()): Duration[] {
  const at = (k: MilestoneKey) => t.find((e) => e.key === k)?.date;
  const out: Duration[] = [];
  const add = (label: string, a?: string, b?: string) => {
    if (a && b) out.push({ label, days: daysBetween(a, b) });
  };
  add("Quotation to order", at("quotation_issued"), at("po_received"));
  add("Order to production", at("po_received"), at("production_started"));
  add("Production", at("production_started"), at("production_completed"));
  add("Production to dispatch", at("production_completed"), at("dispatch"));
  add("Dispatch to invoice", at("dispatch"), at("invoice_issued"));
  add("Invoice to payment", at("invoice_issued"), at("payment_received"));
  const start = t
    .map((e) => e.date)
    .filter((x): x is string => !!x)
    .sort()[0];
  if (start) {
    const end = at("project_completed");
    out.push({
      label: "Total project duration",
      days: daysBetween(start, end ?? today),
      running: !end,
    });
  }
  return out;
}

export interface Delay {
  kind: "customer" | "production" | "billing";
  text: string;
  days: number;
}

export function delays(
  t: TimelineEntry[],
  d: Pick<TimelineData, "project" | "invoices">,
  today = todayIST(),
  /** milestones this user is not allowed to see: absence proves nothing */
  hidden: ReadonlySet<MilestoneKey> = new Set(),
): Delay[] {
  const at = (k: MilestoneKey) => t.find((e) => e.key === k)?.date;
  const out: Delay[] = [];
  const quoted = at("quotation_issued");
  if (
    quoted &&
    !hidden.has("po_received") &&
    !at("po_received") &&
    !at("production_started")
  ) {
    const days = daysBetween(quoted, today);
    if (days > 14)
      out.push({
        kind: "customer",
        days,
        text: "Waiting for the customer's order since the quotation",
      });
  }
  const due =
    d.project.customerCommittedDeliveryDate || d.project.targetCompletionDate;
  if (due) {
    const done = at("production_completed") ?? at("project_completed");
    const days = daysBetween(due, done ?? today);
    if (days > 0 && (done || !hidden.has("production_completed")))
      out.push({
        kind: "production",
        days,
        text: done
          ? "Production finished after the committed date"
          : "Production is past the committed date",
      });
  }
  const dispatched = at("dispatch");
  if (dispatched && !hidden.has("invoice_issued")) {
    const days = daysBetween(dispatched, at("invoice_issued") ?? today);
    if (days > 3)
      out.push({
        kind: "billing",
        days,
        text: at("invoice_issued")
          ? "Invoiced late after dispatch"
          : "Dispatched but not yet invoiced",
      });
  }
  const pid = d.project.id;
  const overdue = d.invoices
    .filter(
      (i) =>
        isTaxInvoice(i) &&
        i.status !== "Paid" &&
        i.totalAmount > (i.paidAmount ?? 0) &&
        !!i.dueDate &&
        i.dueDate < today &&
        (i.projectId === pid ||
          (i.lineItems ?? []).some((l) => l.projectId === pid)),
    )
    .map((i) => i.dueDate as string)
    .sort()[0];
  if (overdue && !hidden.has("invoice_issued"))
    out.push({
      kind: "customer",
      days: daysBetween(overdue, today),
      text: "Customer payment is overdue",
    });
  return out;
}
