// Run: npx tsx src/lib/share/share.test.ts
// Pure parts of the sharing system: what the browser can do, messages, recipients, sender choice, permissions.
import { canDoOnDoc, requiredAction, shareAccess } from "./access";
import {
  canNativeShareFiles,
  fillTemplate,
  isShareAbort,
  isValidEmail,
  parseAddresses,
  sameNameAttachment,
  shareMessage,
  suggestSender,
  whatsappShareUrl,
} from "./capabilities";
import { contactsFrom } from "./docs";

let fail = 0;
const check = (name: string, ok: boolean) => {
  if (!ok) fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
};
const file = new File(["x"], "a.pdf", { type: "application/pdf" });

// ---- native file sharing is only claimed when the browser reports it
check(
  "no navigator.share -> no native share",
  !canNativeShareFiles([file], {}),
);
check(
  "share without canShare -> no",
  !canNativeShareFiles([file], { share: async () => {} }),
);
check(
  "canShare false -> no",
  !canNativeShareFiles([file], {
    share: async () => {},
    canShare: () => false,
  }),
);
check(
  "canShare true -> yes",
  canNativeShareFiles([file], { share: async () => {}, canShare: () => true }),
);
check(
  "canShare throws -> no",
  !canNativeShareFiles([file], {
    share: async () => {},
    canShare: () => {
      throw new Error("x");
    },
  }),
);
check(
  "no files -> no",
  !canNativeShareFiles([], { share: async () => {}, canShare: () => true }),
);
check("undefined navigator -> no", !canNativeShareFiles([file], undefined));

// ---- WhatsApp: text only, no phone number needed, nothing claims an attachment
const wa = whatsappShareUrl("Invoice INV-1\nhttps://x/y?t=a b");
check("wa.me url has no phone number", wa.startsWith("https://wa.me/?text="));
check("text is encoded", !wa.includes("\n") && !wa.includes(" "));
check(
  "message with link and expiry",
  shareMessage("T", "L", "E") === "T\nL\n(link valid until E)",
);
check("message without link", shareMessage("T") === "T");
check(
  "AbortError is a cancel, other errors are not",
  isShareAbort(new DOMException("x", "AbortError")) &&
    !isShareAbort(new Error("x")),
);

// ---- recipients
check("valid address", isValidEmail("a.b@x.co"));
check(
  "invalid addresses",
  !isValidEmail("a@b") &&
    !isValidEmail("a b@x.com") &&
    !isValidEmail("<a@x.com>"),
);
const p = parseAddresses("a@x.com, B@y.com; a@x.com junk");
check(
  "parse: unique valid + rejects",
  p.valid.join() === "a@x.com,B@y.com" && p.invalid.join() === "junk",
);

// ---- templates
check(
  "template fills known keys",
  fillTemplate("Hi {{customer}}, {{doc_number}}", {
    customer: "ACME",
    doc_number: "INV-1",
  }) === "Hi ACME, INV-1",
);
check(
  "template leaves unknown keys visible",
  fillTemplate("{{nope}}", {}) === "{{nope}}",
);

// ---- sender defaults are configurable; hints only when nothing is configured
const acc = (
  id: string,
  email: string,
  status = "connected",
  isDefaultSender = false,
) => ({ id, emailAddress: email, status, isDefaultSender });
const accounts = [
  acc("1", "info@c.com", "connected", true),
  acc("2", "sales@c.com"),
  acc("3", "accounts@c.com", "sync_failed"),
  acc("4", "design@c.com", "auth_required"),
];
check(
  "configured per-type default wins",
  suggestSender(accounts, "quotation", { quotation: "3" })?.id === "3",
);
check(
  "configured general default next",
  suggestSender(accounts, "invoice", { default: "2" })?.id === "2",
);
check(
  "hint: quotation -> sales",
  suggestSender(accounts, "quotation")?.id === "2",
);
check(
  "hint: invoice -> accounts (sync_failed can still send)",
  suggestSender(accounts, "invoice")?.id === "3",
);
check(
  "auth_required mailbox is never suggested",
  suggestSender(accounts, "drawing")?.id === "1",
);
check(
  "configured but unsendable default is ignored",
  suggestSender(accounts, "drawing", { drawing: "4" })?.id === "1",
);
check(
  "no sendable mailbox -> undefined",
  suggestSender([acc("9", "x@c.com", "auth_required")], "invoice") ===
    undefined,
);

// ---- contacts come only from linked records
const cs = contactsFrom(
  [
    {
      name: "ACME",
      primaryEmail: "p@a.com",
      emails: [{ email: "p@a.com" }, { email: "q@a.com" }],
    },
    null,
    { name: "V", email: "v@v.com" },
  ],
  ["x@a.com", "", undefined],
);
check(
  "contacts: unique, from records",
  cs.map((c) => c.email).join() === "p@a.com,q@a.com,v@v.com,x@a.com",
);

// ---- permissions mirror the database (share/download/print where a module has them, else export, else view)
check(
  "module with share action",
  requiredAction("invoices", "share") === "share" &&
    requiredAction("invoices", "download") === "download",
);
check(
  "ledger has export/print, no share -> view",
  requiredAction("ledger", "download") === "export" &&
    requiredAction("ledger", "share") === "view",
);
check(
  "drawings: export for download",
  requiredAction("drawing_editor", "download") === "export",
);
check("unknown module -> view", requiredAction("projects", "print") === "view");
const admin = { role: "Admin" };
const none = { role: "Worker", permissions: {} as Record<string, boolean> };
const noInv = {
  role: "Worker",
  permissions: { "invoices.view": true } as Record<string, boolean>,
};
const mail = {
  role: "Worker",
  permissions: {
    "invoices.share": true,
    "email.send": true,
    "document_sharing.link_create": true,
  } as Record<string, boolean>,
};
check(
  "admin may do everything",
  shareAccess(admin, "invoice").link &&
    shareAccess(admin, "invoice").email &&
    shareAccess(admin, "invoice").history,
);
check(
  "no permissions -> nothing",
  !Object.values(shareAccess(none, "invoice")).some(Boolean),
);
check(
  "view alone does not allow invoice sharing",
  !canDoOnDoc(noInv, "invoice", "share"),
);
check(
  "share + email.send -> email and link",
  shareAccess(mail, "invoice").email && shareAccess(mail, "invoice").link,
);
check(
  "email needs the document share right too",
  !shareAccess({ ...mail, permissions: { "email.send": true } }, "invoice")
    .email,
);
check(
  "secure link needs link_create",
  !shareAccess({ ...mail, permissions: { "invoices.share": true } }, "invoice")
    .link,
);
check("no user -> nothing", !canDoOnDoc(null, "invoice", "share"));

const originals = [{ filename: "Invoice_1.pdf", sizeBytes: 5 }];
check(
  "forward: same PDF already in the original -> reused",
  sameNameAttachment("Invoice_1.pdf", originals)?.sizeBytes === 5,
);
check(
  "forward: different or unprepared file -> attached",
  !sameNameAttachment("Invoice_2.pdf", originals) &&
    !sameNameAttachment(undefined, originals),
);

console.log(fail ? `\n${fail} FAILED` : "\nall ok");
process.exit(fail ? 1 : 0);
