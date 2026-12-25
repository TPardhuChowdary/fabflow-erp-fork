// Fetches an email's PDF and image attachments for the model, on demand only.

import { decryptAccountCredentials, fetchPendingAttachment } from "../_shared/emailSyncCore.ts";
import type { ChatMessage } from "../_shared/provider.ts";
import type { AttachmentReader } from "./runner.ts";

const MAX_FILES = 3;
const MAX_BYTES = 5 * 1024 * 1024;
const readable = (mime: string | null) => mime === "application/pdf" || /^image\/(png|jpe?g|webp|gif)$/.test(mime ?? "");

export function attachmentReader(
  // deno-lint-ignore no-explicit-any
  client: any,
  account: { id: string; provider: string },
  encryptionKey: string | undefined,
): AttachmentReader {
  const list = async (messageId: string) => {
    const { data, error } = await client
      .from("email_attachments")
      .select("id, organization_id, email_message_id, filename, mime_type, size_bytes, storage_path, processing_status")
      .eq("email_message_id", messageId)
      .order("filename");
    if (error) throw new Error(error.message);
    return data ?? [];
  };

  return {
    list,
    async open(messageId) {
      const blocks: ChatMessage["content"] = [];
      const read: string[] = [];
      const notRead: string[] = [];
      const { data: message } = await client
        .from("email_messages").select("provider_message_id").eq("id", messageId).maybeSingle();
      // deno-lint-ignore no-explicit-any
      let credentials: any;
      for (const file of await list(messageId)) {
        if (!readable(file.mime_type) || (file.size_bytes ?? 0) > MAX_BYTES || read.length >= MAX_FILES) {
          notRead.push(file.filename);
          continue;
        }
        try {
          if (file.processing_status !== "stored" && !credentials) {
            const got = await decryptAccountCredentials(client, account.id, encryptionKey ?? "");
            if (!got.ok) throw new Error(got.error);
            credentials = got.credentials;
          }
          const path = await fetchPendingAttachment(client, account.provider, credentials, file, message?.provider_message_id);
          const { data: signed, error } = await client.storage.from("email-attachments").createSignedUrl(path, 600);
          if (error || !signed) throw new Error(error?.message ?? "no link");
          blocks.push({
            type: file.mime_type === "application/pdf" ? "document" : "image",
            url: signed.signedUrl,
            mimeType: file.mime_type,
            fileName: file.filename,
          });
          read.push(file.filename);
        } catch (err) {
          console.error("attachment not read", file.id, err instanceof Error ? err.message : err);
          notRead.push(file.filename);
        }
      }
      return { blocks, read, notRead };
    },
  };
}
