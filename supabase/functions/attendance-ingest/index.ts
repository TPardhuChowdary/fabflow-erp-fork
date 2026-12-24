// Sync endpoint for attendance machines, or a small local program that reads one.
//   POST /functions/v1/attendance-ingest
//   header x-device-key: <key shown once under Attendance → Setup>
//   body   {"events":[{"deviceUserId":"17","at":"2026-12-24T09:02:00+05:30","direction":"in"}]}
// Deploy with --no-verify-jwt: the device key is the credential. Re-sending the
// same events adds nothing. Only user numbers and times are accepted, never
// fingerprint images or templates.
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function handle(req: Request, svc: SupabaseClient): Promise<Response> {
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  const key = req.headers.get("x-device-key") ?? "";
  if (!/^[0-9a-f]{64}$/.test(key)) return reply({ error: "Unknown device" }, 401);
  const { data: device } = await svc.from("attendance_devices").select("id, organization_id, is_active").eq("api_key_hash", await sha256Hex(key)).maybeSingle();
  // deno-lint-ignore no-explicit-any
  const d = device as any;
  if (!d?.is_active) return reply({ error: "Unknown device" }, 401);
  if (Number(req.headers.get("content-length") ?? 0) > 1_000_000) return reply({ error: "Too large" }, 413);
  let events: unknown;
  try {
    events = (await req.json())?.events;
  } catch {
    return reply({ error: "Invalid JSON" }, 400);
  }
  if (!Array.isArray(events) || events.length === 0 || events.length > 5000) return reply({ error: "Send 1 to 5000 events" }, 400);
  const clean = events.map((e) => ({
    deviceUserId: String(e?.deviceUserId ?? ""),
    at: String(e?.at ?? ""),
    direction: ["in", "out"].includes(String(e?.direction).toLowerCase()) ? String(e.direction).toLowerCase() : undefined,
  }));
  const { data, error } = await svc.rpc("ingest_attendance_events", { p_org: d.organization_id, p_device: d.id, p_source: "api", p_events: clean });
  if (error) {
    console.error("attendance-ingest failed:", error.code);
    return reply({ error: "Could not save the events" }, 500);
  }
  return reply(data);
}

if (import.meta.main) {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) throw new Error("Server misconfigured");
  const svc = createClient(url, serviceKey, { auth: { persistSession: false } });
  Deno.serve((req) => handle(req, svc));
}
