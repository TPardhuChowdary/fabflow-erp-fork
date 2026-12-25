// One delivery, one copy in Sent, the same bytes; a second attempt adds nothing.
// Run: deno test -A supabase/functions/_shared/imapSmtpAdapter.sentCopy.test.ts
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { imapSmtpAdapter } from "./imapSmtpAdapter.ts";

const enc = new TextEncoder(), dec = new TextDecoder("latin1");
const delivered: string[] = [], filed: string[] = [];

function serve(handle: (c: Deno.Conn, read: (until: (b: string) => number) => Promise<string | null>) => Promise<void>) {
  const server = Deno.listen({ port: 0, hostname: "127.0.0.1" });
  (async () => {
    for await (const c of server) {
      let buf = "";
      const chunk = new Uint8Array(65536);
      const read = async (until: (b: string) => number) => {
        for (;;) {
          const end = until(buf);
          if (end > 0) {
            const out = buf.slice(0, end);
            buf = buf.slice(end);
            return out;
          }
          const n = await c.read(chunk).catch(() => null);
          if (n === null) return null;
          buf += dec.decode(chunk.subarray(0, n));
        }
      };
      handle(c, read).catch(() => {});
    }
  })();
  return server;
}
const line = (b: string) => b.indexOf("\r\n") + 2 > 1 ? b.indexOf("\r\n") + 2 : 0;
const say = (c: Deno.Conn, s: string) => c.write(enc.encode(`${s}\r\n`));

const smtp = serve(async (c, read) => {
  await say(c, "220 ready");
  for (let l; (l = await read(line)) !== null;) {
    if (/^EHLO/i.test(l)) await say(c, "250-x\r\n250 AUTH PLAIN");
    else if (/^AUTH/i.test(l)) await say(c, "235 ok");
    else if (/^DATA/i.test(l)) {
      await say(c, "354 go");
      delivered.push((await read((b) => b.indexOf("\r\n.\r\n") < 0 ? 0 : b.indexOf("\r\n.\r\n") + 5))!);
      await say(c, "250 ok");
    } else if (/^QUIT/i.test(l)) await say(c, "221 bye");
    else await say(c, "250 ok");
  }
});

const imap = serve(async (c, read) => {
  await say(c, "* OK ready");
  for (let l; (l = await read(line)) !== null;) {
    const tag = l.split(" ")[0];
    if (/ CAPABILITY/i.test(l)) await say(c, "* CAPABILITY IMAP4rev1");
    else if (/ LIST /i.test(l)) await say(c, '* LIST (\\HasNoChildren) "." "INBOX"\r\n* LIST (\\HasNoChildren \\Sent) "." "INBOX.Sent"');
    else if (/ (SELECT|EXAMINE) /i.test(l)) await say(c, `* ${filed.length} EXISTS\r\n* OK [UIDVALIDITY 1] ok`);
    else if (/ SEARCH /i.test(l)) {
      const id = l.match(/<[^>]+>/)?.[0] ?? "none";
      await say(c, `* SEARCH${filed.some((m) => m.includes(id)) ? " 1" : ""}`);
    } else if (/ APPEND /i.test(l)) {
      const size = Number(l.match(/\{(\d+)\+?\}/)![1]);
      await say(c, "+ go");
      filed.push((await read((b) => b.length >= size + 2 ? size + 2 : 0))!.slice(0, size));
    }
    await say(c, `${tag} OK done`);
  }
});

const port = (s: Deno.Listener) => (s.addr as Deno.NetAddr).port;
const creds = {
  username: "us@company.test", password: "p",
  imapHost: "127.0.0.1", imapPort: port(imap), imapEncryption: "none" as const,
  smtpHost: "127.0.0.1", smtpPort: port(smtp), smtpEncryption: "none" as const,
};

Deno.test({
  name: "one delivery and one Sent copy of the same message",
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    const sent = await imapSmtpAdapter.sendMessage(creds, {
      to: ["buyer@acme.test"], bcc: ["boss@company.test"], subject: "Re: PO 77", bodyText: "Received, thank you.",
    });
    assert(sent.raw && sent.providerMessageId);
    assertEquals(await imapSmtpAdapter.saveSentCopy!(creds, sent.raw, sent.providerMessageId), "saved");
    assertEquals(await imapSmtpAdapter.saveSentCopy!(creds, sent.raw, sent.providerMessageId), "saved");
    assertEquals([delivered.length, filed.length], [1, 1]);
    assert(filed[0].includes(`Message-ID: ${sent.providerMessageId}`));
    assert(delivered[0].startsWith(filed[0].slice(0, 200)));
    assert(!filed[0].includes("boss@company.test"), "Bcc is not written into the message");
    for (const host of ["smtp.gmail.com", "smtp.office365.com"]) {
      assertEquals(await imapSmtpAdapter.saveSentCopy!({ ...creds, smtpHost: host }, sent.raw, sent.providerMessageId), "provider");
    }
    assertEquals(filed.length, 1);
  },
});
