// The record behind each shareable document, and a fingerprint of what gets
// printed. The browser (which renders) and the server agent (which only reads)
// use this same file, so "is the stored PDF still current?" has one answer.
import { useStore } from "@/store";

/** Documents with a record of their own: their PDF can be kept and reused. */
export const RECORD_TYPES = [
  "invoice",
  "quotation",
  "delivery_challan",
  "company_po",
] as const;
export type RecordType = (typeof RECORD_TYPES)[number];

/** Raise when a renderer changes so that stored PDFs are made again. */
const LAYOUT = 1;

// fields that change without changing the printed page
const UNPRINTED = new Set([
  "status",
  "paidAmount",
  "updatedAt",
  "receivedAt",
  "file",
  "attachments",
  "ewayBillDocument",
  "selectedEmail",
  "reminderEnabled",
  "reminderIntervalDays",
  "reminderCount",
  "reminderFrequencyDays",
  "nextReminderAt",
  "nextReminderCustomDate",
  "lastReminderSentAt",
]);

const stable = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.entries(v as Record<string, unknown>)
      .filter(
        ([k, x]) =>
          !UNPRINTED.has(k) && x !== undefined && x !== null && x !== "",
      )
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => `${JSON.stringify(k)}:${stable(x)}`)
      .join(",")}}`;
  return JSON.stringify(v) ?? "null";
};

export async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(d)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export const fingerprint = (record: unknown): Promise<string> =>
  sha256(`${LAYOUT}:${stable(record)}`);

export interface DocRecord {
  id: string;
  number: string;
  createdAt: number;
  record: unknown;
}

// the company settings that appear on a printed document
const PRINTED_SETTINGS = [
  "companyLogo",
  "companyName",
  "companyGstin",
  "companyAddress",
  "companyPhone",
  "companyEmail",
  "companyStateCode",
  "companyStateName",
  "companyTerms",
  "companyDeclaration",
  "accountName",
  "accountNumber",
  "bankName",
  "bankBranch",
  "ifscCode",
];

/** FNV-1a: only to keep a large logo out of every record's fingerprint. */
const short = (text: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++)
    h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${(h >>> 0).toString(16)}.${text.length}`;
};

/**
 * Each record with everything else that is printed with it, so that a changed
 * letterhead or customer address also makes a new PDF.
 */
export function documentRecords(type: RecordType): DocRecord[] {
  const s = useStore.getState();
  const settings = s.settings as unknown as Record<string, unknown>;
  const company = short(
    PRINTED_SETTINGS.map((k) => String(settings[k] ?? "")).join("\n"),
  );
  const party = (id?: string) => s.customers.find((c) => c.id === id);
  if (type === "invoice")
    return s.invoices.map((r) => ({
      id: r.id,
      number: r.invNo,
      createdAt: r.createdAt,
      record: { r, party: party(r.customerId), company },
    }));
  if (type === "quotation")
    return s.quotations.map((r) => ({
      id: r.id,
      number: r.qtNo,
      createdAt: r.createdAt,
      record: { r, party: party(r.customerId), company },
    }));
  if (type === "delivery_challan")
    return s.deliveryChallans.map((r) => ({
      id: r.id,
      number: r.dcNo,
      createdAt: r.createdAt,
      record: {
        r,
        party: party(r.customerId),
        company,
        // the challan also prints its projects' purchase order numbers
        orders: s.projects.flatMap((p) =>
          (r.projectEntries ?? []).some((e) => e.projectId === p.id)
            ? (p.pos ?? []).map((po) => po.poNumber)
            : [],
        ),
      },
    }));
  return s.companyPOs.map((r) => ({
    id: r.id,
    number: r.cpoNumber,
    createdAt: r.createdAt,
    record: { r, company },
  }));
}

/** "215" or "INV-2026-215" → the matching records; an exact number wins. */
export function matchDocuments(type: RecordType, wanted: string): DocRecord[] {
  const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9-]/g, "");
  const w = clean(wanted);
  if (!w) return [];
  const all = documentRecords(type);
  const exact = all.filter((d) => clean(d.number) === w);
  return exact.length
    ? exact
    : all.filter((d) => clean(d.number).endsWith(`-${w}`));
}
