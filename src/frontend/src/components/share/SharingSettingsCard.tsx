import { useAuth } from "@/AuthContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { listEmailAccounts } from "@/lib/emailAccountsApi";
import { isSendable } from "@/lib/share/capabilities";
import {
  SHARE_DOC_LABEL,
  type ShareDocType,
  getShareSettings,
  saveShareSettings,
} from "@/lib/share/shareApi";
import { hasPermission } from "@/permissions";
import type { EmailAccount } from "@/types";
import { Share2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

// The document types that get their own default sender; everything else uses "default".
const SENDER_ROWS: (ShareDocType | "default")[] = [
  "quotation",
  "invoice",
  "payment_receipt",
  "statement",
  "delivery_challan",
  "company_po",
  "drawing",
  "default",
];

export default function SharingSettingsCard() {
  const { currentUser } = useAuth();
  const canEdit = hasPermission(currentUser, "settings.edit");
  const [days, setDays] = useState("7");
  const [defaults, setDefaults] = useState<Record<string, string>>({});
  const [accounts, setAccounts] = useState<EmailAccount[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void getShareSettings().then((s) => {
      setDays(String(s.linkExpiryDays));
      setDefaults(s.senderDefaults);
    });
    void listEmailAccounts().then((r) =>
      setAccounts(
        r.status === "success" ? (r.data ?? []).filter(isSendable) : [],
      ),
    );
  }, []);

  const save = async () => {
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > 90)
      return toast.error(
        "Link validity must be a whole number of days from 1 to 90.",
      );
    setSaving(true);
    try {
      await saveShareSettings({
        linkExpiryDays: n,
        senderDefaults: Object.fromEntries(
          Object.entries(defaults).filter(([, v]) => v),
        ),
      });
      toast.success("Sharing settings saved");
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : "Could not save sharing settings",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card data-ocid="settings.sharing.card">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-semibold flex items-center gap-2">
          <Share2 className="w-4 h-4 text-primary" />
          Document Sharing
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="max-w-xs space-y-1">
          <Label htmlFor="share-expiry-days">Secure link validity (days)</Label>
          <Input
            id="share-expiry-days"
            inputMode="numeric"
            value={days}
            disabled={!canEdit}
            onChange={(e) => setDays(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Links stop working after this many days (1–90). They can also be
            revoked at any time.
          </p>
        </div>
        <div className="space-y-2">
          <Label>Default sender mailbox by document</Label>
          <div className="grid gap-2 sm:grid-cols-2">
            {SENDER_ROWS.map((t) => (
              <div key={t} className="flex items-center gap-2 text-sm">
                <label htmlFor={`share-sender-${t}`} className="w-40 shrink-0">
                  {t === "default" ? "Everything else" : SHARE_DOC_LABEL[t]}
                </label>
                <select
                  id={`share-sender-${t}`}
                  className="w-full rounded-md border bg-background px-2 py-1.5 text-sm"
                  disabled={!canEdit}
                  value={defaults[t] ?? ""}
                  onChange={(e) =>
                    setDefaults((d) => ({ ...d, [t]: e.target.value }))
                  }
                >
                  <option value="">Automatic</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.displayName
                        ? `${a.displayName} <${a.emailAddress}>`
                        : a.emailAddress}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            "Automatic" picks a mailbox whose name suggests the department (for
            example Sales for quotations), else the default sender. Users can
            still change the sender on each email.
          </p>
        </div>
        {canEdit ? (
          <Button
            size="sm"
            disabled={saving}
            onClick={() => void save()}
            data-ocid="settings.sharing.save_button"
          >
            {saving ? "Saving…" : "Save sharing settings"}
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">
            Changing these needs the settings.edit permission.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
