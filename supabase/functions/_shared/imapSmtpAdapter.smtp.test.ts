// Run: deno test --allow-all supabase/functions/_shared/imapSmtpAdapter.smtp.test.ts
import { effectiveSmtp } from "./imapSmtpAdapter.ts";

const eq = (a: unknown, b: unknown) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} != ${JSON.stringify(b)}`);
};
const c = (smtpHost: string, smtpPort: number, smtpEncryption: string) => ({ smtpHost, smtpPort, smtpEncryption });

Deno.test("Gmail saved on 587 sends on 465 with implicit TLS", () =>
  eq(effectiveSmtp(c("smtp.gmail.com", 587, "starttls")), { host: "smtp.gmail.com", port: 465, secure: true }));
Deno.test("every other setting is used as saved", () => {
  eq(effectiveSmtp(c("smtp.hostinger.com", 465, "ssl")), { host: "smtp.hostinger.com", port: 465, secure: true });
  eq(effectiveSmtp(c("smtp.office365.com", 587, "starttls")), { host: "smtp.office365.com", port: 587, secure: false });
});
