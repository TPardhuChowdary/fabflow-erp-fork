// FabFlow AI Agent -- document upload to private Storage (Phase 8).
//
// Files the user attaches in the Agent chat go straight from the browser
// to a dedicated, private Supabase Storage bucket -- never through the
// agent-chat Edge Function's JSON body (see openaiProvider.ts's
// MAX_REQUEST_BYTES: 500KB, far too small for real files, and this
// design deliberately never tries to raise it -- base64-in-JSON is not
// how this is done). Only a signed URL plus small metadata (filename,
// mimeType, sizeBytes) ever enters the LLM conversation.
//
// Session/org resolution mirrors drawingEditor/api/drawings.ts's own
// requireSession() exactly (same profiles.organization_id lookup) --
// not duplicated logic invented fresh, the same established pattern.
//
// Bucket: see the Phase 8 report for the exact creation steps this
// needs (bucket must exist, be private, and set file_size_limit and
// allowed_mime_types at the Storage level -- that is the real security
// boundary; the client-side checks below are a fast-fail UX convenience
// only, never the enforcement).

import { getSupabase } from "@/lib/supabaseClient";

export const AGENT_DOCUMENTS_BUCKET = "agent-documents";

// No existing size-limit convention was found anywhere in the app (PO,
// payment, and material attachment inputs enforce no size at all).
// Chosen conservative default for ERP documents/photos -- reported
// explicitly in the Phase 8 report, not silently assumed.
export const MAX_AGENT_FILE_BYTES = 10 * 1024 * 1024; // 10MB

// Matches the dominant accept="" pattern already used across the app
// (Payments, CompanyPOs, ProjectDetail material attachments all use
// .pdf,.jpg,.jpeg,.png) -- not a new policy invented from nothing.
export const ALLOWED_AGENT_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
]);

// Signed URLs are used instead of a public bucket (never expose
// permanent public URLs). One year is long enough for ERP document
// retention without being unbounded/public -- a known, disclosed
// trade-off: whoever holds this exact URL string can read the file
// until it expires, same as any signed URL. No regeneration-on-view
// mechanism exists yet (a real limitation, reported, not hidden).
const SIGNED_URL_TTL_SECONDS = 60 * 60 * 24 * 365;

export interface AgentFileValidationError {
  ok: false;
  reason: string;
}

/** Fast client-side pre-check so the picker can reject before ever
 * attempting a network call -- NOT the security boundary (see header). */
export function validateAgentFile(
  file: File,
): { ok: true } | AgentFileValidationError {
  if (!ALLOWED_AGENT_MIME_TYPES.has(file.type)) {
    return {
      ok: false,
      reason: `Unsupported file type (${file.type || "unknown"}). Allowed: PDF, JPG, PNG.`,
    };
  }
  if (file.size > MAX_AGENT_FILE_BYTES) {
    return {
      ok: false,
      reason: `File is too large (${(file.size / (1024 * 1024)).toFixed(1)}MB). Maximum is ${MAX_AGENT_FILE_BYTES / (1024 * 1024)}MB.`,
    };
  }
  if (file.size === 0) {
    return { ok: false, reason: "File is empty." };
  }
  return { ok: true };
}

export interface UploadedAgentFile {
  ok: true;
  storagePath: string;
  signedUrl: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface UploadAgentFileError {
  ok: false;
  fileName: string;
  error: string;
}

/** Sanitizes a filename for use as a Storage path segment: strips path
 * separators and anything outside printable ASCII so a malicious filename
 * (for example one containing "../" or embedded slashes) can never escape
 * the intended `${orgId}/${uploadId}/` prefix or inject extra path
 * segments. The random uploadId prefix is the primary defense (the
 * sanitized name is never used alone to build the path); this is
 * defense in depth on top of that.
 *
 * Restricted to ASCII 32-126 (plain space through `~`) rather than just
 * excluding control characters — reproduced live: macOS inserts U+202F
 * (NARROW NO-BREAK SPACE, not a plain space) before "AM"/"PM" in
 * Screenshot-named files, e.g. "Screenshot 2026-09-09 at 1.24.12 PM.png".
 * It is visually indistinguishable from a normal space, the previous
 * `code > 31` check let it straight through (8239 > 31), and Supabase
 * Storage's own key validator rejects it at upload time with
 * `Invalid key: <path>` — the exact error this fixes. Any other non-ASCII
 * character (accented letters, other scripts, emoji, other Unicode
 * whitespace) is replaced the same way rather than allow-listed one by
 * one, since Storage's accepted key range is ASCII, not "everything
 * except this one character we happened to find". */
function sanitizeFileName(rawName: string): string {
  const noSeparators = rawName.split("/").join("_").split("\\").join("_");
  let safe = "";
  for (let i = 0; i < noSeparators.length; i++) {
    const code = noSeparators.charCodeAt(i);
    safe += code >= 32 && code <= 126 ? noSeparators[i] : "_";
  }
  const trimmed = safe.slice(-200);
  return trimmed.length > 0 ? trimmed : "file";
}

// ponytail: 2600px is above what the model looks at (2048), so nothing it can
// read is lost; raise it if fine print on a photographed drawing suffers
const PHOTO_EDGE = 2600;

/** A large phone photo is made smaller before upload; anything else is kept. */
async function shrinkPhoto(file: File): Promise<File> {
  if (file.type !== "image/jpeg" || file.size < 1_500_000) return file;
  try {
    const image = await createImageBitmap(file);
    const scale = PHOTO_EDGE / Math.max(image.width, image.height);
    if (scale >= 1) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    canvas
      .getContext("2d")
      ?.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) =>
      canvas.toBlob(done, "image/jpeg", 0.9),
    );
    return blob && blob.size < file.size
      ? new File([blob], file.name, { type: "image/jpeg" })
      : file;
  } catch {
    return file;
  }
}

/** Uploads one file to the private agent-documents bucket and returns a
 * signed URL plus metadata -- never raw bytes back to the caller, never
 * a public URL. Each file is independent: a caller processing multiple
 * files must call this once per file and handle each result on its own
 * (never let one failure block or falsely report on another). */
export async function uploadAgentDocument(
  original: File,
): Promise<UploadedAgentFile | UploadAgentFileError> {
  const file = await shrinkPhoto(original);
  const validation = validateAgentFile(file);
  if (!validation.ok) {
    return { ok: false, fileName: file.name, error: validation.reason };
  }

  const client = getSupabase();
  const {
    data: { session },
  } = await client.auth.getSession();
  if (!session) {
    return { ok: false, fileName: file.name, error: "Not signed in." };
  }
  const { data: profile, error: profileError } = await client
    .from("profiles")
    .select("organization_id")
    .eq("id", session.user.id)
    .maybeSingle();
  if (profileError || !profile) {
    return {
      ok: false,
      fileName: file.name,
      error: "Could not resolve your organization.",
    };
  }
  const orgId = (profile as { organization_id: string }).organization_id;

  const uploadId = crypto.randomUUID();
  const path = `${orgId}/${uploadId}/${sanitizeFileName(file.name)}`;

  const { error: uploadError } = await client.storage
    .from(AGENT_DOCUMENTS_BUCKET)
    .upload(path, file, {
      contentType: file.type,
      upsert: false, // never silently overwrite
    });
  if (uploadError) {
    return {
      ok: false,
      fileName: file.name,
      error: `Upload failed: ${uploadError.message}`,
    };
  }

  const { data: signedData, error: signError } = await client.storage
    .from(AGENT_DOCUMENTS_BUCKET)
    .createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
  if (signError || !signedData) {
    return {
      ok: false,
      fileName: file.name,
      error: `Uploaded, but could not generate an access link: ${signError?.message ?? "unknown error"}`,
    };
  }

  return {
    ok: true,
    storagePath: path,
    signedUrl: signedData.signedUrl,
    fileName: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
  };
}

// Uploaded files stay with the saved chat they belong to, so a declined or
// refused action does not delete them.

/** Recovers the Storage path from a signed URL this module generated, so
 * only our own private bucket is ever read. Matches the exact shape
 * `createSignedUrl()` produces for this bucket
 * (".../object/sign/agent-documents/<path>?..."); returns null for
 * anything else rather than guessing. */
export function extractAgentDocumentStoragePath(url: string): string | null {
  const marker = `/object/sign/${AGENT_DOCUMENTS_BUCKET}/`;
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  const afterMarker = url.slice(idx + marker.length);
  const path = afterMarker.split("?")[0];
  return path ? decodeURIComponent(path) : null;
}

/** The short id of a chat upload: the folder it was stored in. */
export function attachmentIdOf(url: string): string | null {
  return extractAgentDocumentStoragePath(url)?.split("/")[1] ?? null;
}

/**
 * A chat upload by the id the model was given (or its signed link), with a fresh
 * link. Read with the user's own access; anything outside our bucket is refused.
 */
export async function resolveAttachment(
  ref: string,
): Promise<{ path: string; url: string; fileName: string } | null> {
  let path = extractAgentDocumentStoragePath(ref);
  if (!path && !/^[0-9a-f-]{36}$/i.test(ref)) return null;
  const client = getSupabase();
  if (!path) {
    const { data: session } = await client.auth.getSession();
    const { data: profile } = await client
      .from("profiles")
      .select("organization_id")
      .eq("id", session.session?.user.id ?? "")
      .maybeSingle();
    const org = (profile as { organization_id: string } | null)
      ?.organization_id;
    if (!org) return null;
    const { data: files } = await client.storage
      .from(AGENT_DOCUMENTS_BUCKET)
      .list(`${org}/${ref}`, { limit: 1 });
    if (files?.[0]) path = `${org}/${ref}/${files[0].name}`;
  }
  if (!path) return null;
  const { data } = await client.storage
    .from(AGENT_DOCUMENTS_BUCKET)
    .createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
  return data
    ? { path, url: data.signedUrl, fileName: path.split("/").pop() ?? "file" }
    : null;
}
