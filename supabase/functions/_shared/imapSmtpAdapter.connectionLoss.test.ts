// A mail server that stops answering must fail the sync, not kill the worker
// (no "error" listener) and not look like "no new mail".
// Run with: deno test --allow-net --allow-env --allow-read --allow-sys --node-modules-dir=auto supabase/functions/_shared/imapSmtpAdapter.connectionLoss.test.ts
import { assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { imapSmtpAdapter } from "./imapSmtpAdapter.ts";

Deno.test({
  name: "a server that never answers SEARCH rejects the sync",
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    const server = Deno.listen({ port: 0, hostname: "127.0.0.1" });
    const serve = async (c: Deno.Conn) => {
      const say = (s: string) => c.write(new TextEncoder().encode(`${s}\r\n`));
      await say("* OK ready");
      const buf = new Uint8Array(4096);
      for (let n; (n = await c.read(buf).catch(() => null)) !== null;) {
        const line = new TextDecoder().decode(buf.subarray(0, n));
        const tag = line.split(" ")[0];
        if (/ CAPABILITY/i.test(line)) await say(`* CAPABILITY IMAP4rev1\r\n${tag} OK done`);
        else if (/ (SELECT|EXAMINE)/i.test(line)) await say(`* 1 EXISTS\r\n* OK [UIDVALIDITY 1] ok\r\n${tag} OK [READ-WRITE] done`);
        else if (!/ SEARCH/i.test(line)) await say(`${tag} OK done`);
      }
    };
    (async () => {
      for await (const c of server) serve(c).catch(() => {});
    })();
    const creds = {
      username: "u",
      password: "p",
      imapHost: "127.0.0.1",
      imapPort: (server.addr as Deno.NetAddr).port,
      imapEncryption: "none" as const,
      smtpHost: "127.0.0.1",
      smtpPort: 1,
      smtpEncryption: "none" as const,
    };
    // Takes about 20s: the adapter's own socket timeout.
    await assertRejects(() => imapSmtpAdapter.listMessages(creds, {}), Error, "did not complete the search");
    server.close();
  },
});
