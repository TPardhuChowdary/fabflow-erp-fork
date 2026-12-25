// WhatsApp (official Cloud API) channel for the FabFlow agent.
// Deploy with --no-verify-jwt: Meta's requests are authenticated by signature,
// the app's own requests (status check, document delivery) by the user's token.
// Secrets: WHATSAPP_APP_SECRET and WHATSAPP_VERIFY_TOKEN (required),
// WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID (to actually send; without
// them every reply is only recorded as "simulated"), OPENAI_API_KEY (voice),
// PDF_RENDER_URL and PDF_RENDER_SECRET (optional: services/pdf-renderer, so
// PDFs are made without anyone having FabFlow open).
import * as supabaseJs from "jsr:@supabase/supabase-js@2";
import createAgentEngine from "../_shared/agentEngine.js";

const MAX_PER_HOUR = 30;
const BUCKET = "shared-documents";
// files people send are kept with the chat files, where they can be filed later
const CHAT_BUCKET = "agent-documents";
const PENDING_MINUTES = 10;
const MEDIA_LIMIT: Record<string, number> = {
  image: 5_242_880,
  document: 8_388_608,
  audio: 16_777_216,
};
const READABLE: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "application/pdf": "pdf" };
const MEDIA_HOSTS = [".fbsbx.com", ".facebook.com", ".whatsapp.net", ".fbcdn.net"];
const YES = /^\s*(yes|y|ok|okay|confirm|avunu|అవును|సరే)[\s.!]*$/iu;
const NO = /^\s*(no|n|cancel|vaddu|వద్దు|కాదు)[\s.!]*$/iu;
const HUMAN = /^\s*(((talk|speak|connect( me)?)( to| with)?( a| the)? ?(person|human|someone))|human)[\s.!?]*$/i;
const BODY_LIMIT = 1024; // WhatsApp's limit for a message with buttons
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// the same patterns as agent/memory.ts: a password typed into a chat is not kept
const redact = (s: string) =>
  s.replace(/\b(password|passwd|pwd|passcode|otp|pin|api[ _-]?key|secret|token)(\s*(?:is|:|=)\s*)(\S+)/gi, "$1$2[removed]")
    .replace(/\bsk-[A-Za-z0-9_-]{16,}|\beyJ[A-Za-z0-9_-]{20,}[A-Za-z0-9_.-]*/g, "[removed]");

type Svc = supabaseJs.SupabaseClient;
export interface AgentInput {
  text: string;
  history: { role: "user" | "assistant"; text: string }[];
  attachments?: Record<string, unknown>[];
  recentFiles?: Record<string, unknown>[];
  serverRenders?: boolean;
  decision?: { pending: unknown; approved?: boolean };
}
export interface AgentReply {
  text: string;
  tools: string[];
  files: { storagePath: string; fileName: string }[];
  confirm?: unknown;
  queued?: string[];
}
export interface Outgoing { to: string; text?: string; document?: { link: string; filename: string }; buttons?: { id: string; title: string }[] }
export interface Sent { status: "sent" | "simulated" | "failed"; id?: string; error?: string }
export interface Deps {
  svc: Svc;
  env: (key: string) => string | undefined;
  runAgent: (userId: string, input: AgentInput) => Promise<AgentReply>;
  mayReceive: (userId: string, docType: string) => Promise<boolean>;
  send: (m: Outgoing) => Promise<Sent>;
  media: (mediaId: string, limit: number) => Promise<{ bytes: Uint8Array; mime: string } | null>;
  transcribe: (bytes: Uint8Array, mime: string) => Promise<string | null>;
  /** the signed-in app user behind a request, with their permission check */
  appUser: (token: string) => Promise<{ id: string; can: (module: string, action: string) => Promise<boolean> } | null>;
  /** keeps a file the user sent, as that user, and returns a link to it */
  storeFile: (userId: string, path: string, bytes: Uint8Array, mime: string) => Promise<string | null>;
  /** asks the render service to make a queued PDF, signed in as that user */
  render: (userId: string, requestId: string) => Promise<string>;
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

const enabled = async (svc: Svc, org: string) =>
  (await svc.from("agent_settings").select("whatsapp_enabled").eq("organization_id", org).maybeSingle()).data?.whatsapp_enabled === true;

/** Sends and records one reply. */
async function deliverReply(d: Deps, base: Record<string, unknown>, to: string, out: Omit<Outgoing, "to">): Promise<Sent> {
  const r = await d.send({ to, ...out });
  await d.svc.from("whatsapp_messages").insert({
    ...base,
    wa_message_id: r.id ?? null,
    direction: "out",
    body: out.text === undefined ? `[document] ${out.document?.filename}` : redact(out.text),
    status: r.status,
    error: r.error ?? null,
  });
  return r;
}

// deno-lint-ignore no-explicit-any
async function processMessage(m: any, d: Deps): Promise<void> {
  const id = String(m?.id ?? "");
  const from = String(m?.from ?? "").replace(/\D/g, "");
  if (!id || !from) return;
  const phone = `+${from}`;
  const { data: link } = await d.svc.from("whatsapp_links").select("id, user_id, organization_id, verify_code, verified_at").eq("phone_e164", phone).eq("is_active", true).maybeSingle();
  // unknown numbers get no reply at all: nothing to confirm to a stranger
  if (!link) return console.warn("whatsapp: ignored a message from an unmapped number");

  const type = String(m.type ?? "");
  // a tapped button says which proposal it belongs to
  const pressed = type === "interactive" ? /^(yes|no):([0-9a-f-]{36})$/.exec(String(m.interactive?.button_reply?.id ?? "")) : null;
  const typed = pressed
    ? pressed[1] === "yes" ? "Confirm" : "Cancel"
    : String((type === "text" ? m.text?.body : m[type]?.caption) ?? "").trim().slice(0, 1000);
  const base = { organization_id: link.organization_id, user_id: link.user_id, phone };
  // the unique provider id is the lock: a redelivery inserts nothing and stops here
  const row = await d.svc.from("whatsapp_messages").insert({ ...base, wa_message_id: id, direction: "in", body: link.verified_at ? redact(typed) : "[verification]", media_type: type === "text" || pressed ? null : type, status: "processing" }).select("id").single();
  if (row.error) {
    if (row.error.code !== "23505") console.error("whatsapp: could not record a message:", row.error.code);
    return;
  }
  const finish = (status: string, error?: string, tools: string[] = [], body?: string) =>
    d.svc.from("whatsapp_messages").update({ status, error: error ?? null, tools, ...(body === undefined ? {} : { body }) }).eq("id", row.data.id);
  const reply = (out: Omit<Outgoing, "to">) => deliverReply(d, base, from, out);

  if (!(await enabled(d.svc, link.organization_id))) return void (await finish("rejected", "assistant is switched off"));

  const { count } = await d.svc.from("whatsapp_messages").select("id", { count: "exact", head: true })
    .eq("user_id", link.user_id).eq("direction", "in").gte("created_at", new Date(Date.now() - 3_600_000).toISOString());
  if ((count ?? 0) > MAX_PER_HOUR) {
    await finish("rate_limited");
    if (count === MAX_PER_HOUR + 1) await reply({ text: "That is a lot of questions in one hour. Please try again later." });
    return;
  }

  // the phone proves it belongs to this person by sending the code FabFlow shows
  if (!link.verified_at) {
    // exactly the code: a long message full of guesses does not count
    if (link.verify_code && typed === link.verify_code) {
      await d.svc.from("whatsapp_links").update({ verified_at: new Date().toISOString() }).eq("id", link.id);
      await finish("answered");
      await reply({ text: "This number is verified. Ask me about your business." });
    } else {
      await finish("rejected", "number not verified");
      await reply({ text: "This number is not verified yet. Send the 6-digit code shown in FabFlow under Settings → WhatsApp assistant." });
    }
    return;
  }

  try {
    if (HUMAN.test(typed)) {
      const { data: company } = await d.svc.from("company_settings").select("setting_value").eq("organization_id", link.organization_id).eq("setting_key", "company_profile").maybeSingle();
      const p = (company?.setting_value ?? {}) as { companyName?: string; companyPhone?: string; companyEmail?: string };
      const how = [p.companyPhone && `call ${p.companyPhone}`, p.companyEmail && `write to ${p.companyEmail}`].filter(Boolean).join(" or ");
      await finish("answered");
      return void (await reply({ text: how ? `To reach a person at ${p.companyName ?? "the office"}, ${how}.` : "Please contact your FabFlow administrator." }));
    }
    let text = typed;
    let heard = "";
    const attachments: Record<string, unknown>[] = [];
    if (type !== "text" && !pressed) {
      const limit = MEDIA_LIMIT[type];
      const file = limit && m[type]?.id ? await d.media(String(m[type].id), limit) : null;
      const mime = String(file?.mime ?? "").split(";")[0].trim();
      if (type === "audio" && file) {
        heard = (await d.transcribe(file.bytes, mime))?.trim().slice(0, 1000) ?? "";
        text = heard;
      } else if (file && READABLE[mime]) {
        const fileName = String(m[type]?.filename ?? `attachment.${READABLE[mime]}`).slice(0, 120);
        const path = `${link.organization_id}/${crypto.randomUUID()}/${fileName.replace(/[^\w.-]+/g, "_")}`;
        const url = await d.storeFile(link.user_id, path, file.bytes, mime);
        if (!url) throw new Error("could not store the attachment");
        attachments.push({
          type: mime === "application/pdf" ? "document" : "image",
          url,
          fileName,
          mimeType: mime,
          sizeBytes: file.bytes.length,
        });
        text ||= "Tell me what is in this file.";
      }
    }
    if (!text) {
      await finish("rejected", `unreadable ${type} message`);
      return void (await reply({ text: "I could not read that. Please send text, a voice note, a photo (JPG/PNG) or a PDF." }));
    }

    // an action waiting for YES is used once; any other reply is read as a correction
    let decision: AgentInput["decision"];
    const claim = d.svc.from("whatsapp_pending_actions").delete().eq("phone", phone).eq("user_id", link.user_id);
    // an old button must not confirm, or drop, a newer proposal
    const { data: waiting } = await (pressed ? claim.eq("payload->>nonce", pressed[2]) : claim).select("payload, expires_at").maybeSingle();
    if (waiting && new Date(waiting.expires_at).getTime() > Date.now())
      decision = { pending: waiting.payload, approved: YES.test(text) ? true : NO.test(text) ? false : undefined };
    else if (pressed) {
      await finish("answered");
      return void (await reply({ text: "That request is no longer waiting, so nothing was done. Please ask again." }));
    }

    let question = text;
    if (m.context?.id) {
      const { data: quoted } = await d.svc.from("whatsapp_messages").select("body").eq("wa_message_id", String(m.context.id)).eq("user_id", link.user_id).maybeSingle();
      if (quoted?.body) question = `(Replying to: "${String(quoted.body).slice(0, 300)}")\n${text}`;
    }

    // context is this user's own exchange from this number in the last 30 minutes
    const { data: past } = await d.svc.from("whatsapp_messages").select("direction, body, status")
      .eq("user_id", link.user_id).eq("phone", phone).neq("id", row.data.id)
      .gte("created_at", new Date(Date.now() - 1_800_000).toISOString()).order("created_at", { ascending: false }).limit(8);
    const history = (past ?? []).reverse()
      .filter((h) => h.body && (h.direction === "out" ? h.status !== "failed" : h.status === "answered"))
      .map((h) => ({ role: h.direction === "in" ? "user" as const : "assistant" as const, text: h.body as string }));

    // a file sent in the last half hour can still be filed or linked
    const { data: earlier } = await d.svc.from("agent_turns").select("attachments").eq("user_id", link.user_id).eq("channel", "whatsapp").neq("attachments", "[]")
      .gte("created_at", new Date(Date.now() - 1_800_000).toISOString()).order("created_at", { ascending: false }).limit(1).maybeSingle();
    const serverRenders = !!d.env("PDF_RENDER_URL");

    const answer = await d.runAgent(link.user_id, { text: question, history, attachments, recentFiles: earlier?.attachments ?? [], serverRenders, decision });
    const full = `${heard ? `Heard: "${heard.slice(0, 200)}"\n\n` : ""}${answer.text}`.slice(0, 4000);
    if (answer.confirm) {
      const nonce = crypto.randomUUID();
      await d.svc.from("whatsapp_pending_actions").upsert({ phone, user_id: link.user_id, payload: { ...(answer.confirm as object), nonce }, expires_at: new Date(Date.now() + PENDING_MINUTES * 60_000).toISOString() });
      const buttons = [{ id: `yes:${nonce}`, title: "Confirm" }, { id: `no:${nonce}`, title: "Cancel" }];
      // nothing to be confirmed is ever cut off: long details go first, then the buttons
      if (full.length > BODY_LIMIT) await reply({ text: full });
      await reply({ text: full.length > BODY_LIMIT ? "Do it as described above?" : full, buttons });
    } else await reply({ text: full });
    for (const f of answer.files) {
      const signed = await d.svc.storage.from(BUCKET).createSignedUrl(f.storagePath, 600);
      if (signed.error) await reply({ text: "I could not attach the saved PDF. Please share it from FabFlow." });
      else await reply({ document: { link: signed.data.signedUrl, filename: f.fileName } });
    }
    await finish("answered", undefined, answer.tools, heard ? redact(heard) : undefined);
    if (serverRenders)
      for (const request of answer.queued ?? []) {
        // if the render service is unreachable it stays queued for an open FabFlow
        const made = await d.render(link.user_id, request).catch((e) => void console.error("whatsapp: render failed:", e instanceof Error ? e.message : e));
        if (made === "failed") await reply({ text: "I could not make that PDF. Please send it from FabFlow." });
      }
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    console.error("whatsapp: could not answer:", why);
    await finish("failed", why.slice(0, 300));
    await reply({ text: "Sorry, I could not get that just now. Please try again." });
  }
}

/** Meta's delivery receipts for what we sent. A later state never goes back. */
// deno-lint-ignore no-explicit-any
async function processStatus(s: any, d: Deps): Promise<void> {
  const status = String(s?.status ?? "");
  const earlier: Record<string, string[]> = { delivered: ["sent"], read: ["sent", "delivered"], failed: ["sent", "delivered"] };
  if (!s?.id || !earlier[status]) return;
  const why = s.errors?.[0] ? `WhatsApp ${s.errors[0].code}: ${String(s.errors[0].title ?? "").slice(0, 200)}` : null;
  await d.svc.from("whatsapp_messages").update({ status, ...(why ? { error: why } : {}) })
    .eq("wa_message_id", String(s.id)).eq("direction", "out").in("status", earlier[status]);
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

/** Sends a PDF the app has just made to the person who asked for it, once. */
async function deliver(requestId: string, caller: string, d: Deps): Promise<Response> {
  const { data: me } = await d.svc.from("profiles").select("organization_id, is_active").eq("id", caller).maybeSingle();
  const { data: req } = await d.svc.from("document_render_requests").select("*").eq("id", requestId).maybeSingle();
  if (!me?.is_active || !req || req.organization_id !== me.organization_id) return json({ error: "Not found" }, 404);
  if (req.status !== "ready" || new Date(req.expires_at).getTime() < Date.now()) return json({ error: "Nothing to send" }, 409);
  const { data: snap } = await d.svc.from("document_snapshots").select("organization_id, doc_type, doc_id, storage_path, file_name").eq("id", req.snapshot_id).maybeSingle();
  const { data: user } = await d.svc.from("profiles").select("is_active").eq("id", req.user_id).maybeSingle();
  // the number they last wrote from, still mapped, verified and switched on
  const { data: last } = await d.svc.from("whatsapp_messages").select("phone").eq("user_id", req.user_id).eq("direction", "in")
    .gte("created_at", new Date(Date.now() - 23 * 3_600_000).toISOString()).order("created_at", { ascending: false }).limit(1).maybeSingle();
  const { data: link } = last
    ? await d.svc.from("whatsapp_links").select("verified_at").eq("phone_e164", last.phone).eq("user_id", req.user_id).eq("is_active", true).maybeSingle()
    : { data: null };
  const ok = snap && snap.organization_id === req.organization_id && snap.doc_type === req.doc_type && snap.doc_id === req.doc_id;
  if (!ok || !user?.is_active || !link?.verified_at || !(await enabled(d.svc, req.organization_id)) || !(await d.mayReceive(req.user_id, req.doc_type).catch(() => false))) {
    await d.svc.from("document_render_requests").update({ status: "failed", error: "Not allowed to send any more" }).eq("id", requestId);
    return json({ error: "Not allowed" }, 403);
  }
  // claim it, so two tabs cannot send it twice
  const claim = await d.svc.from("document_render_requests").update({ status: "sent" }).eq("id", requestId).eq("status", "ready").select("id");
  if (!claim.data?.length) return json({ status: "already sent" });
  const base = { organization_id: req.organization_id, user_id: req.user_id, phone: last!.phone };
  const signed = await d.svc.storage.from(BUCKET).createSignedUrl(snap.storage_path, 600);
  const r = signed.error ? { status: "failed" as const } : await deliverReply(d, base, last!.phone.slice(1), { document: { link: signed.data.signedUrl, filename: snap.file_name } });
  if (r.status === "failed") await d.svc.from("document_render_requests").update({ status: "failed", error: "WhatsApp did not accept the file" }).eq("id", requestId);
  return json({ status: r.status });
}

/** Requests from the signed-in FabFlow app. */
async function fromApp(req: Request, body: string, d: Deps): Promise<Response> {
  const user = await d.appUser(req.headers.get("authorization")!.replace(/^Bearer /i, ""));
  if (!user) return json({ error: "Not authenticated" }, 401);
  let ask: { deliver?: unknown; status?: unknown };
  try {
    ask = JSON.parse(body);
  } catch {
    return json({ error: "Bad request" }, 400);
  }
  if (ask.status === true) {
    if (!(await user.can("settings", "edit"))) return json({ error: "Not allowed" }, 403);
    // only whether each secret is present, never its value
    const has = (k: string) => !!d.env(k);
    return json({
      signature: has("WHATSAPP_APP_SECRET"),
      verifyToken: has("WHATSAPP_VERIFY_TOKEN"),
      sending: has("WHATSAPP_ACCESS_TOKEN") && has("WHATSAPP_PHONE_NUMBER_ID"),
      voice: has("OPENAI_API_KEY"),
    });
  }
  if (typeof ask.deliver === "string" && /^[0-9a-f-]{36}$/i.test(ask.deliver)) return deliver(ask.deliver, user.id, d);
  return json({ error: "Bad request" }, 400);
}

export async function handle(req: Request, d: Deps): Promise<Response> {
  const url = new URL(req.url);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method === "GET") {
    const token = d.env("WHATSAPP_VERIFY_TOKEN");
    if (token && url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === token)
      return new Response(url.searchParams.get("hub.challenge") ?? "");
    return new Response("Forbidden", { status: 403 });
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  if (Number(req.headers.get("content-length") ?? 0) > 262_144) return new Response("Too large", { status: 413 });
  const body = await req.text();
  if (!req.headers.has("x-hub-signature-256") && req.headers.has("authorization")) return fromApp(req, body, d);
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
  const changes = (payload.entry ?? []).flatMap((e: any) => e.changes ?? []).filter((c: any) => !ours || c.value?.metadata?.phone_number_id === ours);
  // deno-lint-ignore no-explicit-any
  const messages = changes.flatMap((c: any) => c.value?.messages ?? []).slice(0, 10);
  // deno-lint-ignore no-explicit-any
  const statuses = changes.flatMap((c: any) => c.value?.statuses ?? []).slice(0, 50);
  await d.defer((async () => {
    for (const s of statuses) await processStatus(s, d);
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
    answer: (input: AgentInput & { accessToken: string; refreshToken: string; userId: string }) => Promise<AgentReply>;
  };
}

export function liveDeps(env: (key: string) => string | undefined): Deps {
  const url = env("SUPABASE_URL")!;
  const anonKey = env("SUPABASE_ANON_KEY")!;
  const svc = supabaseJs.createClient(url, env("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const graph = `https://graph.facebook.com/${env("WHATSAPP_API_VERSION") ?? "v27.0"}`;
  // a short-lived session for the mapped user, so row-level security applies to every read
  const signIn = async (userId: string) => {
    const user = await svc.auth.admin.getUserById(userId);
    if (!user.data.user?.email) throw new Error("User account not found");
    const link = await svc.auth.admin.generateLink({ type: "magiclink", email: user.data.user.email }); // sends no email
    if (link.error) throw new Error("Could not create a session");
    const anon = supabaseJs.createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await anon.auth.verifyOtp({ type: "magiclink", token_hash: link.data.properties.hashed_token });
    if (error || !data.session) throw new Error("Could not create a session");
    return { client: anon, session: data.session };
  };
  return {
    svc,
    env,
    runAgent: async (userId, input) => {
      const { session } = await signIn(userId);
      return freshAgent(url, anonKey).answer({ ...input, accessToken: session.access_token, refreshToken: session.refresh_token, userId });
    },
    mayReceive: async (userId, docType) => {
      const { client } = await signIn(userId);
      return (await client.rpc("document_allowed", { p_doc_type: docType })).data === true;
    },
    storeFile: async (userId, path, bytes, mime) => {
      const { client } = await signIn(userId);
      const bucket = client.storage.from(CHAT_BUCKET);
      if ((await bucket.upload(path, bytes, { contentType: mime })).error) return null;
      return (await bucket.createSignedUrl(path, 60 * 60 * 24 * 365)).data?.signedUrl ?? null;
    },
    render: async (userId, requestId) => {
      const { session } = await signIn(userId);
      const res = await fetch(env("PDF_RENDER_URL")!, {
        method: "POST",
        headers: { Authorization: `Bearer ${env("PDF_RENDER_SECRET")}`, "Content-Type": "application/json" },
        // the access token only: the render service cannot renew the sign-in
        body: JSON.stringify({ requestId, session: { ...session, refresh_token: "not-shared" } }),
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) throw new Error(`render service returned ${res.status}`);
      return String((await res.json()).status);
    },
    send: async ({ to, text, document, buttons }) => {
      const token = env("WHATSAPP_ACCESS_TOKEN");
      const phoneId = env("WHATSAPP_PHONE_NUMBER_ID");
      if (!token || !phoneId) return { status: "simulated" };
      const res = await fetch(`${graph}/${phoneId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to,
          ...(document
            ? { type: "document", document }
            : buttons
              ? { type: "interactive", interactive: { type: "button", body: { text }, action: { buttons: buttons.map((b) => ({ type: "reply", reply: b })) } } }
              : { type: "text", text: { body: text } }),
        }),
      });
      if (!res.ok) return { status: "failed", error: `WhatsApp returned ${res.status}` };
      return { status: "sent", id: (await res.json().catch(() => null))?.messages?.[0]?.id };
    },
    media: async (mediaId, limit) => {
      const token = env("WHATSAPP_ACCESS_TOKEN");
      if (!token || !/^[0-9A-Za-z_-]{1,128}$/.test(mediaId)) return null;
      const headers = { Authorization: `Bearer ${token}` };
      const meta = await fetch(`${graph}/${mediaId}`, { headers }).then((r) => (r.ok ? r.json() : null));
      if (!meta?.url || Number(meta.file_size ?? 0) > limit) return null;
      const at = new URL(meta.url);
      // the token is only ever sent to Meta's own hosts
      if (at.protocol !== "https:" || !MEDIA_HOSTS.some((h) => at.hostname.endsWith(h))) return null;
      const res = await fetch(at, { headers });
      if (!res.ok) return null;
      const bytes = new Uint8Array(await res.arrayBuffer());
      return bytes.length > limit ? null : { bytes, mime: String(meta.mime_type ?? "") };
    },
    transcribe: async (bytes, mime) => {
      const key = env("OPENAI_API_KEY");
      if (!key) return null;
      const form = new FormData();
      const ext = mime.includes("ogg") ? "ogg" : mime.includes("mpeg") ? "mp3" : "m4a";
      form.append("file", new Blob([bytes as BlobPart], { type: mime }), `voice.${ext}`);
      form.append("model", "gpt-4o-mini-transcribe");
      const res = await fetch("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: form });
      if (!res.ok) {
        console.error("whatsapp: transcription failed with", res.status);
        return null;
      }
      return (await res.json().catch(() => null))?.text ?? null;
    },
    appUser: async (token) => {
      const { data } = await svc.auth.getUser(token);
      if (!data.user) return null;
      const as = supabaseJs.createClient(url, anonKey, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${token}` } } });
      return {
        id: data.user.id,
        can: async (module, action) => (await as.rpc("has_permission", { p_module: module, p_action: action })).data === true,
      };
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
