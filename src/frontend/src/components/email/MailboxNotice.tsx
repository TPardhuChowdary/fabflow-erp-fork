import { Button } from "@/components/ui/button";
import { countMailboxNotices } from "@/lib/emailAlertsApi";
import { AlertTriangle } from "lucide-react";
import { useEffect, useState } from "react";

/** Tells a super admin, on whichever page they are, that mail has stopped
 * arriving from a connected mailbox. */
export function MailboxNotice({
  onOpenSettings,
}: {
  onOpenSettings: () => void;
}) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    const load = () => void countMailboxNotices().then(setCount);
    load();
    const timer = setInterval(load, 5 * 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  if (!count) return null;
  return (
    <div
      role="alert"
      className="mb-3 flex items-center gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm"
    >
      <AlertTriangle className="w-4 h-4 text-warning shrink-0" />
      <span className="flex-1">
        {count === 1
          ? "A connected mailbox needs reconnecting. No new mail is arriving from it."
          : `${count} connected mailboxes need reconnecting. No new mail is arriving from them.`}
      </span>
      <Button
        size="sm"
        variant="outline"
        className="h-7"
        onClick={onOpenSettings}
      >
        Open Settings
      </Button>
    </div>
  );
}
