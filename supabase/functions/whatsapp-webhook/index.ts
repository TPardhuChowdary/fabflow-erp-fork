// WhatsApp (official Cloud API) webhook for the read-only FabFlow agent.
// Deploy with --no-verify-jwt: requests are authenticated by Meta's signature.
// Secrets: WHATSAPP_APP_SECRET and WHATSAPP_VERIFY_TOKEN (required),
// WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID (to actually send; without
// them every reply is only recorded as "simulated").
import * as supabaseJs from "jsr:@supabase/supabase-js@2";
import createAgentEngine from "../_shared/agentEngine.js";

const MAX_PER_HOUR = 30;
const BUCKET = "shared-documents";

type Svc = supabaseJs.SupabaseClient;
export interface AgentReply { text: string; tools: string[]; files: { storagePath: string; fileName: string }[] }
export interface Outgoing { to: string; text?: string; document?: { link: string; filename: string } }
export interface Deps {
  svc: Svc;
  env: (key: string) => string | undefined;
  runAgent: (userId: string, text: string, history: { role: "user" | "assistant"; text: string }[]) => Promise<AgentReply>;
  send: (m: Outgoing) => Promise<{ status: "sent" | "simulated" | "failed"; error?: string }>;
  /** run after the response, so the provider is not kept waiting */
  defer: (work: Promise<unknown>) => void | Promise<unknown>;
}

async function validSignature(secret: string, body: string, header: string | null): Promise<boolean> {
  const hex = header?.startsWith("sha256=") ? header.slice(7).toLowerCase() : "";
  if (!/^[0-9a-f]{64}$/.test(hex)) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const sig = new Uint8Array(hex.match(/../g)!.map((h) => parseInt(h, 16)));
  return crypto.subtle.verify("HMAC", key, sig, new TextEncoder().encode(body)); // constant-time
}

// deno-lint-ignore no-explicit-any
async function processMessage(m: any, d: Deps): Promise<void> {
  const id = String(m?.id ?? "");
  const from = String(m?.from ?? "").replace(/\D/g, "");
  if (!id || !from) return;
  const phone = `+${from}`;
  const { data: link } = await d.svc.from("whatsapp_links").select("user_id, organization_id").eq("phone_e164", phone).eq("is_active", true).maybeSingle();
  // unknown numbers get no reply at all: nothing to confirm to a stranger
  if (!link) return console.warn("whatsapp: ignored a message from an unmapped number");

  const text = m.type === "text" ? String(m.text?.body ?? "").trim().slice(0, 1000) : "";
  const base = { organization_id: link.organization_id, user_id: link.user_id, phone };
  // the unique provider id is the lock: a redelivery inserts nothing and stops here
  const row = await d.svc.from("whatsapp_messages").insert({ ...base, wa_message_id: id, direction: "in", body: text, status: "processing" }).select("id").single();
  if (row.error) {
    if (row.error.code !== "23505") console.error("whatsapp: could not record a message:", row.error.code);
    return;
  }
  const finish = (status: string, error?: string, tools: string[] = []) => d.svc.from("whatsapp_messages").update({ status, error: error ?? null, tools }).eq("id", row.data.id);
  const reply = async (out: Omit<Outgoing, "to">) => {
    const r = await d.send({ to: from, ...out });
    await d.svc.from("whatsapp_messages").insert({ ...base, direction: "out", body: out.text ?? `[document] ${out.document?.filename}`, status: r.status, error: r.error ?? null });
  };

  const { count } = await d.svc.from("whatsapp_messages").select("id", { count: "exact", head: true })
    .eq("user_id", link.user_id).eq("direction", "in").gte("created_at", new Date(Date.now() - 3_600_000).toISOString());
  if ((count ?? 0) > MAX_PER_HOUR) {
    await finish("rate_limited");
    if (count === MAX_PER_HOUR + 1) await reply({ text: "That is a lot of questions in one hour. Please try again later." });
    return;
  }
  if (!text) {
    await finish("rejected", "not a text message");
    return reply({ text: "Please send your question as text." });
  }
  try {
    // context is this user's own exchange from this number in the last 30 minutes
    const { data: past } = await d.svc.from("whatsapp_messages").select("direction, body, status")
      .eq("user_id", link.user_id).eq("phone", phone).neq("id", row.data.id)
      .gte("created_at", new Date(Date.now() - 1_800_000).toISOString()).order("created_at", { ascending: false }).limit(8);
    const history = (past ?? []).reverse()
      .filter((h) => (h.direction === "out" ? h.status !== "failed" : h.status === "answered"))
      .map((h) => ({ role: h.direction === "in" ? "user" as const : "assistant" as const, text: h.body as string }));
    const answer = await d.runAgent(link.user_id, text, history);
    await reply({ text: answer.text.slice(0, 4000) });
    for (const f of answer.files) {
      const signed = await d.svc.storage.from(BUCKET).createSignedUrl(f.storagePath, 600);
      if (signed.error) await reply({ text: "I could not attach the saved PDF. Please share it from FabFlow." });
      else await reply({ document: { link: signed.data.signedUrl, filename: f.fileName } });
    }
    await finish("answered", undefined, answer.tools);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    console.error("whatsapp: could not answer:", why);
    await finish("failed", why.slice(0, 300));
    await reply({ text: "Sorry, I could not get that just now. Please try again." });
  }
}

export async function handle(req: Request, d: Deps): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === "GET") {
    const token = d.env("WHATSAPP_VERIFY_TOKEN");
    if (token && url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === token)
      return new Response(url.searchParams.get("hub.challenge") ?? "");
    return new Response("Forbidden", { status: 403 });
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (Number(req.headers.get("content-length") ?? 0) > 262_144) return new Response("Too large", { status: 413 });
  const body = await req.text();
  const secret = d.env("WHATSAPP_APP_SECRET");
  // no secret configured = nothing is accepted
  if (!secret || !(await validSignature(secret, body, req.headers.get("x-hub-signature-256")))) return new Response("Unauthorized", { status: 401 });
  // deno-lint-ignore no-explicit-any
  let payload: any;
  try {
    payload = JSON.parse(body);
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  const ours = d.env("WHATSAPP_PHONE_NUMBER_ID");
  // deno-lint-ignore no-explicit-any
  const messages = (payload.entry ?? []).flatMap((e: any) => e.changes ?? []).filter((c: any) => !ours || c.value?.metadata?.phone_number_id === ours).flatMap((c: any) => c.value?.messages ?? []).slice(0, 10);
  await d.defer((async () => {
    for (const m of messages) await processMessage(m, d);
  })().catch((e) => console.error("whatsapp:", e instanceof Error ? e.message : e)));
  return new Response("OK");
}

/** A fresh copy of the agent for one request; its Supabase client keeps the session in memory only. */
export function freshAgent(supabaseUrl: string, anonKey: string) {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k) };
  const require = (name: string) => {
    if (name !== "@supabase/supabase-js") throw new Error(`unexpected import ${name}`);
    return { ...supabaseJs, createClient: (u: string, k: string) => supabaseJs.createClient(u, k, { auth: { persistSession: false, autoRefreshToken: false } }) };
  };
  const engine = createAgentEngine(require, { env: { SUPABASE_URL: supabaseUrl, SUPABASE_ANON_KEY: anonKey, NODE_ENV: "production" } }, storage, undefined, undefined);
  return engine as unknown as {
    answer: (input: { accessToken: string; refreshToken: string; userId: string; text: string; history: { role: "user" | "assistant"; text: string }[] }) => Promise<AgentReply>;
  };
}

export function liveDeps(env: (key: string) => string | undefined): Deps {
  const url = env("SUPABASE_URL")!;
  const anonKey = env("SUPABASE_ANON_KEY")!;
  const svc = supabaseJs.createClient(url, env("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  return {
    svc,
    env,
    // a short-lived session for the mapped user, so row-level security applies to every read
    runAgent: async (userId, text, history) => {
      const user = await svc.auth.admin.getUserById(userId);
      if (!user.data.user?.email) throw new Error("User account not found");
      const link = await svc.auth.admin.generateLink({ type: "magiclink", email: user.data.user.email }); // sends no email
      if (link.error) throw new Error("Could not create a session");
      const anon = supabaseJs.createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data, error } = await anon.auth.verifyOtp({ type: "magiclink", token_hash: link.data.properties.hashed_token });
      if (error || !data.session) throw new Error("Could not create a session");
      return freshAgent(url, anonKey).answer({ accessToken: data.session.access_token, refreshToken: data.session.refresh_token, userId, text, history });
    },
    send: async ({ to, text, document }) => {
      const token = env("WHATSAPP_ACCESS_TOKEN");
      const phoneId = env("WHATSAPP_PHONE_NUMBER_ID");
      if (!token || !phoneId) return { status: "simulated" };
      const res = await fetch(`https://graph.facebook.com/${env("WHATSAPP_API_VERSION") ?? "v27.0"}/${phoneId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", to, ...(document ? { type: "document", document } : { type: "text", text: { body: text } }) }),
      });
      return res.ok ? { status: "sent" } : { status: "failed", error: `WhatsApp returned ${res.status}` };
    },
    // deno-lint-ignore no-explicit-any
    defer: (work) => ((globalThis as any).EdgeRuntime?.waitUntil ? void (globalThis as any).EdgeRuntime.waitUntil(work) : work),
  };
}

if (import.meta.main) {
  if (!Deno.env.get("SUPABASE_URL") || !Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || !Deno.env.get("SUPABASE_ANON_KEY")) throw new Error("Server misconfigured");
  const deps = liveDeps((k) => Deno.env.get(k));
  Deno.serve((req) => handle(req, deps));
}
