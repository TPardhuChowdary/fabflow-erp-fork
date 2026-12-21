// confirm -> sending -> email-send -> real outcome, for emails composed in the Share dialog.
// Same transitions the Agent uses; the final status always comes from the database row, never a guess.
import {
  confirmEmailOutboundSend,
  getEmailOutboundSend,
  markEmailOutboundSendSending,
  markEmailOutboundSendUnreachable,
  requestEmailOutboundSend,
} from "@/lib/emailOutboundApi";

export interface SendOutcome {
  draftId: string;
  status: "sent" | "failed" | "unknown";
  message: string;
}

export async function sendDraft(draftId: string): Promise<SendOutcome> {
  const fail = (message: string): SendOutcome => ({
    draftId,
    status: "failed",
    message,
  });
  const confirmed = await confirmEmailOutboundSend(draftId);
  if (confirmed.status !== "success")
    return fail(
      `Could not confirm the email: ${confirmed.error ?? confirmed.status}`,
    );
  const sending = await markEmailOutboundSendSending(draftId);
  if (sending.status !== "success" || !sending.data)
    return fail(`Could not start sending: ${sending.error ?? sending.status}`);

  const result = await requestEmailOutboundSend(
    draftId,
    sending.data.idempotencyKey,
  );
  if (result.status === "success" && result.data?.status === "sent")
    return {
      draftId,
      status: "sent",
      message: "Email accepted by the mail server.",
    };

  // Anything else: ask the database what really happened (the function writes the terminal status itself).
  const row = await getEmailOutboundSend(draftId);
  const real = row.status === "success" ? row.data?.status : undefined;
  if (real === "sent")
    return {
      draftId,
      status: "sent",
      message: "Email accepted by the mail server.",
    };
  if (real === "failed_before_provider" || real === "provider_rejected")
    return fail(
      row.data?.lastError ?? "The mail server did not accept the email.",
    );
  if (real === "unknown")
    return {
      draftId,
      status: "unknown",
      message:
        row.data?.lastError ??
        "The send outcome is unknown. Check the mailbox's Sent items before retrying.",
    };
  // still 'sending': the request itself never completed
  const detail = result.error ?? result.data?.error ?? result.status;
  await markEmailOutboundSendUnreachable(
    draftId,
    `Send request could not be completed: ${detail}`,
  );
  return {
    draftId,
    status: "unknown",
    message: `The send request could not be completed (${detail}). Check the mailbox's Sent items before trying again — the email may or may not have gone out.`,
  };
}
