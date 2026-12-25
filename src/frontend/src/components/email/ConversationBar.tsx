import { useAuth } from "@/AuthContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  type ConversationState,
  addPartyEmail,
  getConversationAddresses,
  setConversationDone,
} from "@/lib/emailMessagesApi";
import { type PartyMatch, suggestParties } from "@/lib/partyMatch";
import { canEdit } from "@/permissions";
import { useStore } from "@/store";
import type { EmailMessage } from "@/types";
import { useEffect, useState } from "react";
import { toast } from "sonner";

export const CONVERSATION_LABELS: Record<
  ConversationState,
  { label: string; className: string } | null
> = {
  awaiting_reply: { label: "Awaiting reply", className: "text-warning" },
  replied: { label: "Replied", className: "text-success" },
  closed: { label: "Done", className: "text-muted-foreground" },
  no_reply_needed: {
    label: "No reply needed",
    className: "text-muted-foreground",
  },
  sent: null,
};

/** Whether the open conversation still needs an answer, and which customer or
 * supplier the sender may be. Nothing is assigned without a click. */
export function ConversationBar({
  message,
  state,
  onStateChange,
}: {
  message: EmailMessage;
  state?: ConversationState;
  onStateChange: () => void;
}) {
  const { currentUser } = useAuth();
  const { customers, vendors, updateCustomer, updateVendor } = useStore();
  const [others, setOthers] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    setOthers([]);
    if (message.conversationId) {
      void getConversationAddresses(message.conversationId).then((list) => {
        if (live) setOthers(list);
      });
    }
    return () => {
      live = false;
    };
  }, [message.conversationId]);

  const matches =
    message.direction === "out"
      ? []
      : suggestParties(
          { address: message.fromAddress, name: message.fromName },
          customers,
          vendors,
          others,
        );
  const info = state ? CONVERSATION_LABELS[state] : null;

  const toggleDone = async (done: boolean) => {
    if (!message.conversationId) return;
    const result = await setConversationDone(message.conversationId, done);
    if (result.status !== "success") {
      toast.error(result.error ?? "Could not update the conversation.");
    }
    onStateChange();
  };

  const confirm = async (match: PartyMatch) => {
    setSaving(true);
    const result = await addPartyEmail(match.type, match.id, {
      email: message.fromAddress.toLowerCase(),
      type: "General",
      name: message.fromName,
    });
    setSaving(false);
    if (result.status !== "success" || !result.data) {
      toast.error(result.error ?? "Could not save the address.");
      return;
    }
    if (match.type === "customer") {
      const record = customers.find((c) => c.id === match.id);
      if (record) updateCustomer({ ...record, emails: result.data });
    } else {
      const record = vendors.find((v) => v.id === match.id);
      if (record) updateVendor({ ...record, emails: result.data });
    }
    toast.success(`Address saved to ${match.name}`);
  };

  return (
    <div className="mt-2 space-y-1 text-xs">
      {info && (
        <div className="flex items-center gap-2">
          <Badge variant="outline" className={info.className}>
            {info.label}
          </Badge>
          {(state === "awaiting_reply" || state === "closed") && (
            <Button
              size="sm"
              variant="ghost"
              className="h-6 text-xs"
              onClick={() => void toggleDone(state === "awaiting_reply")}
              data-ocid="email_center.conversation_done"
            >
              {state === "closed" ? "Reopen" : "Mark as done"}
            </Button>
          )}
        </div>
      )}
      {matches.map((m) => (
        <div
          key={`${m.type}-${m.id}`}
          className="flex items-center gap-2 text-muted-foreground"
        >
          <span>
            {m.confidence === "confirmed"
              ? m.type === "customer"
                ? "Customer: "
                : "Supplier: "
              : m.type === "customer"
                ? "Possibly customer: "
                : "Possibly supplier: "}
            <span className="text-foreground font-medium">{m.name}</span>
            {m.confidence === "suggested" && ` — ${m.reason}`}
          </span>
          {m.confidence === "suggested" &&
            canEdit(
              currentUser,
              m.type === "customer" ? "customers" : "vendors",
            ) && (
              <Button
                size="sm"
                variant="outline"
                className="h-6 text-xs"
                disabled={saving}
                onClick={() => void confirm(m)}
                data-ocid="email_center.confirm_sender"
              >
                Confirm
              </Button>
            )}
        </div>
      ))}
    </div>
  );
}
