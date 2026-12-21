// Public, login-free access to ONE shared document snapshot.
//   GET /functions/v1/share-link?t=<token>[&download=1]
// Deploy with --no-verify-jwt: the unguessable token IS the credential. The token's sha256 is the
// lookup key (the token itself is never stored). Every attempt is logged via log_shared_link_access.
// Nothing but the one stored file is ever readable here; no other record or organisation data.
import { createClient } from "jsr:@supabase/supabase-js@2";

const INLINE_OK = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"]);
const BASE_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; sandbox",
};

function plain(message: string, status: number): Response {
  return new Response(message, { status, headers: { ...BASE_HEADERS, "Content-Type": "text/plain; charset=utf-8" } });
}

async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  try {
    if (req.method !== "GET" && req.method !== "HEAD") return plain("Method not allowed", 405);
    const url = new URL(req.url);
    const token = url.searchParams.get("t") ?? "";
    // Wrong shape = nothing to look up (also avoids a DB hit for scanners).
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return plain("Link not found", 404);

    const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
    const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!SUPABASE_URL || !SERVICE_KEY) return plain("Server misconfigured", 500);
    const svc = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

    const { data: link } = await svc
      .from("shared_links")
      .select("id, storage_path, file_name, content_type, sha256, expires_at, revoked_at")
      .eq("token_hash", await sha256Hex(token))
      .maybeSingle();
    if (!link) return plain("Link not found", 404);

    const download = url.searchParams.get("download") === "1";
    const head = req.method === "HEAD"; // link-preview probes: validate, but don't count or stream
    const log = (outcome: string) =>
      head
        ? Promise.resolve()
        : svc.rpc("log_shared_link_access", {
            p_link_id: link.id,
            p_action: download ? "download" : "view",
            p_outcome: outcome,
            p_user_agent: req.headers.get("user-agent") ?? "",
          });

    if (link.revoked_at) {
      await log("revoked");
      return plain("This link has been revoked by the sender.", 410);
    }
    if (Date.parse(link.expires_at) <= Date.now()) {
      await log("expired");
      return plain("This link has expired. Please ask the sender for a new one.", 410);
    }

    const { data: blob, error } = await svc.storage.from("shared-documents").download(link.storage_path);
    if (error || !blob) {
      await log("missing_file");
      return plain("This document is not available.", 404);
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    // The snapshot is tamper-evident: the bytes must still hash to what was recorded at share time.
    if ((await sha256Hex(bytes)) !== link.sha256) {
      await log("integrity_failed");
      return plain("This document is not available.", 404);
    }
    await log("ok");

    const type = INLINE_OK.has(link.content_type) ? link.content_type : "application/octet-stream";
    const disposition = download || type === "application/octet-stream" ? "attachment" : "inline";
    const name = String(link.file_name).replace(/[^A-Za-z0-9._-]+/g, "_");
    return new Response(head ? null : bytes, {
      status: 200,
      headers: {
        ...BASE_HEADERS,
        "Content-Type": type,
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": `${disposition}; filename="${name}"`,
      },
    });
  } catch (_err) {
    return plain("Something went wrong. Please try again later.", 500);
  }
});
