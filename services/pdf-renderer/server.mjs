// Makes the PDFs FabFlow queued for WhatsApp without anyone having FabFlow open:
// a headless browser loads the app signed in as the person who asked, and the
// app's own DocumentSnapshotWorker draws and sends the document. Nothing about
// the PDF layout lives here.
//
// Settings (environment): APP_URL, SUPABASE_URL, SUPABASE_ANON_KEY,
// PDF_RENDER_SECRET; CHROME_PATH, CHROME_FLAGS and PORT are optional.
import { spawn } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const env = process.env;
const DEADLINE = 110_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Starts a throwaway browser and returns a way to send it commands. */
async function browser() {
  const profile = await mkdtemp(join(tmpdir(), "pdf-"));
  const child = spawn(
    env.CHROME_PATH || "/usr/bin/chromium",
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--disable-gpu",
      "--hide-scrollbars", // a Linux scrollbar would narrow long pages
      "--disable-dev-shm-usage",
      "--use-mock-keychain",
      "--password-store=basic",
      ...(env.CHROME_FLAGS ? env.CHROME_FLAGS.split(" ") : []),
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  const close = async () => {
    child.kill("SIGKILL");
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  };
  try {
    const url = await new Promise((resolve, reject) => {
      let seen = "";
      const timer = setTimeout(() => reject(new Error("browser did not start")), 20_000);
      child.on("error", reject);
      child.stderr.on("data", (d) => {
        seen = (seen + d).slice(-4000);
        const m = /DevTools listening on (ws:\S+)/.exec(seen);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]);
        }
      });
    });
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = () => reject(new Error("could not reach the browser"));
    });
    const waiting = new Map();
    let next = 0;
    socket.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      waiting.get(m.id)?.(m);
      waiting.delete(m.id);
    };
    const send = (method, params = {}, sessionId) =>
      new Promise((resolve, reject) => {
        const id = ++next;
        waiting.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
        socket.send(JSON.stringify({ id, method, params, sessionId }));
      });
    return { send, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/** Returns the request's final status: "sent", "failed", "ready" or "pending". */
export async function render({ requestId, session }) {
  const app = new URL(env.APP_URL);
  const key = `sb-${new URL(env.SUPABASE_URL).hostname.split(".")[0]}-auth-token`;
  const status = async () => {
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/document_render_requests?id=eq.${requestId}&select=status`, {
      headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${session.access_token}` },
    });
    return res.ok ? ((await res.json())[0]?.status ?? "failed") : "pending";
  };
  const b = await browser();
  try {
    const { targetId } = await b.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await b.send("Target.attachToTarget", { targetId, flatten: true });
    await b.send("Page.enable", {}, sessionId);
    // signed in as the asker, and only on FabFlow's own address
    await b.send(
      "Page.addScriptToEvaluateOnNewDocument",
      { source: `if (location.origin === ${JSON.stringify(app.origin)}) localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(JSON.stringify(session))});` },
      sessionId,
    );
    await b.send("Page.navigate", { url: app.href }, sessionId);
    const end = Date.now() + DEADLINE;
    let now = "pending";
    let readySince = 0;
    while (Date.now() < end) {
      await wait(2000);
      now = await status();
      if (now === "sent" || now === "failed") break;
      // the app delivers right after marking it ready; give it a moment
      if (now === "ready") {
        readySince ||= Date.now();
        if (Date.now() - readySince > 30_000) break;
      }
    }
    return now;
  } finally {
    await b.close();
  }
}

export const allowed = (header) => {
  const want = Buffer.from(`Bearer ${env.PDF_RENDER_SECRET}`);
  const got = Buffer.from(header ?? "");
  return got.length === want.length && timingSafeEqual(got, want);
};

export const server = createServer(async (req, res) => {
  const reply = (code, body) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (req.method !== "POST") return reply(405, { error: "POST only" });
  if (!allowed(req.headers.authorization)) return reply(401, { error: "Not allowed" });
  let input;
  try {
    // Vercel reads the request itself and leaves it on req.body
    if (req.body !== undefined) input = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    else {
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 64_000) return reply(413, { error: "Too large" });
      }
      input = JSON.parse(body);
    }
  } catch {}
  if (!UUID.test(input?.requestId ?? "") || !input?.session?.access_token) return reply(400, { error: "Bad request" });
  try {
    reply(200, { status: await render(input) });
  } catch (error) {
    // never the session or the secret, only what went wrong
    console.error("render failed:", error.message);
    reply(500, { error: "Could not render" });
  }
});

if (import.meta.main ?? process.argv[1]?.endsWith("server.mjs")) {
  for (const name of ["APP_URL", "SUPABASE_URL", "SUPABASE_ANON_KEY", "PDF_RENDER_SECRET"])
    if (!env[name]) throw new Error(`${name} is not set`);
  server.listen(Number(env.PORT || 8080));
}
