// Which WhatsApp number may ask the agent questions, and as which user. The
// number gets exactly that user's permissions, read-only.
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../AuthContext";
import { formatIST } from "../lib/businessDate";
import { check } from "../lib/programmeApi";
import { getSupabase } from "../lib/supabaseClient";
import { hasPermission } from "../permissions";
import { run } from "./RecordNotes";

// Flip when the whatsapp-webhook function is deployed with its Meta secrets.
const WHATSAPP_ACTIVE = false;

type LinkRow = {
  id: string;
  user_id: string;
  phone_e164: string;
  is_active: boolean;
};
type MessageRow = {
  id: string;
  direction: "in" | "out";
  phone: string;
  body: string;
  status: string;
  error: string | null;
  created_at: string;
};

export function WhatsAppSettingsCard() {
  const { currentUser } = useAuth();
  const allowed = hasPermission(currentUser, "settings.edit");
  const [links, setLinks] = useState<LinkRow[]>([]);
  const [users, setUsers] = useState<{ id: string; username: string }[]>([]);
  const [log, setLog] = useState<MessageRow[]>([]);
  const [userId, setUserId] = useState("");
  const [phone, setPhone] = useState("+91");

  const reload = useCallback(
    () =>
      run(async () => {
        const sb = getSupabase();
        setLinks(
          check(
            await sb
              .from("whatsapp_links")
              .select("id,user_id,phone_e164,is_active")
              .order("created_at"),
          ) as LinkRow[],
        );
        setUsers(
          check(
            await sb
              .from("profiles")
              .select("id,username")
              .eq("is_active", true)
              .order("username"),
          ) as { id: string; username: string }[],
        );
        setLog(
          check(
            await sb
              .from("whatsapp_messages")
              .select("id,direction,phone,body,status,error,created_at")
              .order("created_at", { ascending: false })
              .limit(20),
          ) as MessageRow[],
        );
      }),
    [],
  );
  useEffect(() => {
    if (allowed) void reload();
  }, [allowed, reload]);
  if (!allowed) return null;

  const change = async (
    job: () => PromiseLike<{
      data: unknown[] | null;
      error: { message: string } | null;
    }>,
    done: string,
  ) => {
    const ok = await run(async () => {
      if (!check(await job())?.length) throw new Error("Nothing was changed.");
    }, done);
    if (ok) await reload();
    return ok;
  };
  const clean = phone.replace(/[\s()-]/g, "");

  return (
    <Card data-ocid="whatsapp.settings">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          WhatsApp assistant
          {!WHATSAPP_ACTIVE && (
            <Badge variant="secondary">Inactive: not connected</Badge>
          )}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          A mapped number can ask read-only questions with that user's
          permissions. It works only after the WhatsApp Business connection has
          been activated on the server. Only an administrator can map another
          person's number.
        </p>
        <fieldset
          disabled={!WHATSAPP_ACTIVE}
          className="space-y-3 disabled:opacity-60"
        >
          {links.map((l) => (
            <div
              key={l.id}
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <span>
                {l.phone_e164} →{" "}
                {users.find((u) => u.id === l.user_id)?.username ??
                  "inactive user"}{" "}
                {!l.is_active && <Badge variant="secondary">off</Badge>}
              </span>
              <span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    change(
                      () =>
                        getSupabase()
                          .from("whatsapp_links")
                          .update({ is_active: !l.is_active })
                          .eq("id", l.id)
                          .select("id"),
                      "Saved",
                    )
                  }
                >
                  {l.is_active ? "Turn off" : "Turn on"}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    window.confirm(`Remove ${l.phone_e164}?`) &&
                    change(
                      () =>
                        getSupabase()
                          .from("whatsapp_links")
                          .delete()
                          .eq("id", l.id)
                          .select("id"),
                      "Removed",
                    )
                  }
                >
                  Remove
                </Button>
              </span>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <select
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              aria-label="User"
              data-ocid="whatsapp.user"
            >
              <option value="">User…</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.username}
                </option>
              ))}
            </select>
            <Input
              className="w-48"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91XXXXXXXXXX"
              data-ocid="whatsapp.phone"
            />
            <Button
              size="sm"
              disabled={!userId || !/^\+[1-9][0-9]{7,14}$/.test(clean)}
              data-ocid="whatsapp.add"
              onClick={async () => {
                if (
                  await change(
                    () =>
                      getSupabase()
                        .from("whatsapp_links")
                        .insert({ user_id: userId, phone_e164: clean })
                        .select("id"),
                    "Number mapped",
                  )
                ) {
                  setUserId("");
                  setPhone("+91");
                }
              }}
            >
              Map number
            </Button>
          </div>
        </fieldset>
        {log.length > 0 && (
          <details>
            <summary className="cursor-pointer">Recent messages</summary>
            <ul className="mt-2 space-y-1 text-xs">
              {log.map((m) => (
                <li key={m.id} className="break-words">
                  <span className="text-muted-foreground">
                    {formatIST(m.created_at)}{" "}
                    {m.direction === "in" ? "from" : "to"} {m.phone} ·{" "}
                    {m.status}
                    {m.error ? ` (${m.error})` : ""}
                  </span>
                  <br />
                  {m.body.slice(0, 200)}
                </li>
              ))}
            </ul>
          </details>
        )}
      </CardContent>
    </Card>
  );
}
