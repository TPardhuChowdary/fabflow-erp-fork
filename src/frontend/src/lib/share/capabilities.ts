// Pure helpers for the Share dialog: what this browser can really do, and the messages it sends.
// Nothing here claims more than the browser reports: WhatsApp has no URL/API that attaches a file,
// so a PDF only reaches WhatsApp through (a) the OS share sheet where canShare({files}) is true,
// (b) a secure link, or (c) download + manual attach.

export interface ShareNavigator {
  share?: (data: ShareData) => Promise<void>;
  canShare?: (data?: ShareData) => boolean;
}

/** True only when this browser reports it can hand these files to the OS share sheet. */
export function canNativeShareFiles(
  files: File[],
  nav: ShareNavigator | undefined = typeof navigator === "undefined"
    ? undefined
    : navigator,
): boolean {
  try {
    return (
      !!nav &&
      typeof nav.share === "function" &&
      typeof nav.canShare === "function" &&
      files.length > 0 &&
      nav.canShare({ files })
    );
  } catch {
    return false;
  }
}

/** wa.me with only text: WhatsApp opens its own contact/group chooser, so no phone number is needed. */
export function whatsappShareUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export function shareMessage(
  title: string,
  link?: string,
  expires?: string,
): string {
  const lines = [title];
  if (link) {
    lines.push(link);
    if (expires) lines.push(`(link valid until ${expires})`);
  }
  return lines.join("\n");
}

/** User cancelled the OS share sheet (not an error to report). */
export function isShareAbort(e: unknown): boolean {
  return e instanceof DOMException && e.name === "AbortError";
}

export interface SenderAccount {
  id: string;
  emailAddress: string;
  displayName?: string;
  status: string;
  isDefaultSender?: boolean;
}

/** Accounts that can send: SMTP works while the IMAP read side is failing; auth/disconnected cannot. */
export const isSendable = (a: SenderAccount) =>
  a.status === "connected" || a.status === "sync_failed";

// Only a hint used when no explicit default is configured: which mailbox name usually fits the document.
const HINT: Record<string, string[]> = {
  quotation: ["sales", "quotes", "quotation"],
  invoice: ["accounts", "billing", "finance"],
  payment_receipt: ["accounts", "billing", "finance"],
  statement: ["accounts", "billing", "finance"],
  drawing: ["design", "engineering"],
};

/** configured default for the type -> configured general default -> name hint -> default sender -> first. */
export function suggestSender(
  accounts: SenderAccount[],
  docType: string,
  defaults: Record<string, string> = {},
): SenderAccount | undefined {
  const ok = accounts.filter(isSendable);
  const byId = (id?: string) => ok.find((a) => a.id === id);
  const configured = byId(defaults[docType]) ?? byId(defaults.default);
  if (configured) return configured;
  const hints = HINT[docType] ?? ["info"];
  const hinted = ok.find((a) =>
    hints.some((h) => a.emailAddress.toLowerCase().startsWith(`${h}@`)),
  );
  return hinted ?? ok.find((a) => a.isDefaultSender) ?? ok[0];
}

const EMAIL_RE = /^[^\s@,;<>()]+@[^\s@,;<>()]+\.[^\s@,;<>()]{2,}$/;
export const isValidEmail = (s: string) => EMAIL_RE.test(s.trim());

/** Splits pasted "a@x.com, b@y.com; c@z.com" into unique valid addresses and the rejects. */
export function parseAddresses(input: string): {
  valid: string[];
  invalid: string[];
} {
  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const raw of input.split(/[,;\s]+/)) {
    const t = raw.trim();
    if (!t) continue;
    if (!isValidEmail(t)) invalid.push(t);
    else if (!seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      valid.push(t);
    }
  }
  return { valid, invalid };
}

export const MAX_EMAIL_ATTACHMENT_BYTES = 20 * 1024 * 1024;

/** {{doc_type}} {{doc_number}} {{customer}} {{amount}} {{company}} {{link}} — unknown keys are left visible. */
export function fillTemplate(
  text: string,
  vars: Record<string, string | undefined>,
): string {
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k: string) => vars[k] ?? m);
}

/** The forwarded email's attachment that already is this file, so it is not attached twice. */
export function sameNameAttachment<A extends { filename: string }>(
  fileName: string | undefined,
  attachments: A[],
): A | undefined {
  return fileName
    ? attachments.find((a) => a.filename === fileName)
    : undefined;
}
