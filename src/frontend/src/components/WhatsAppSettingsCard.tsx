// Administration of the WhatsApp channel: on/off, connection state, who may use
// it (each number gets exactly that user's permissions), activity, errors and
// usage. Integration secrets live on the server; only "present or not" is shown.
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../AuthContext";
import { formatIST, todayIST } from "../lib/businessDate";
import { check } from "../lib/programmeApi";
import { getSupabase } from "../lib/supabaseClient";
import { hasPermission } from "../permissions";
import { run } from "./RecordNotes";

// List prices checked 2026-12-25. Meta: 1,000 free replies per number a month;
// the India rate is from a third-party summary. OpenAI: gpt-5.6-luna.
const FREE_REPLIES = 1000;
const INR_PER_REPLY = 0.115;
const USD_PER_M = { input: 0.2, cached: 0.02, output: 1.2 };

type LinkRow = {
  id: string;
  user_id: string;
  phone_e164: string;
  is_active: boolean;
  verify_code: string | null;
  verified_at: string | null;
};
type MessageRow = {
  id: string;
  direction: "in" | "out";
  phone: string;
  body: string;
  status: string;
  error: string | null;
  tools: string[];
  created_at: string;
};
type Usage = {
  username: string;
  channel: string;
  turns: number;
  input_tokens: number;
  cached_tokens: number;
  output_tokens: number;
};
type Server = {
  signature: boolean;
  verifyToken: boolean;
  sending: boolean;
  voice: boolean;
};

export function WhatsAppSettingsCard() {
  const { currentUser } = useAuth();
  const allowed = hasPermission(currentUser, "settings.edit");
  const [settings, setSettings] = useState({
    whatsapp_enabled: false,
    memory_enabled: true,
  });
  const [server, setServer] = useState<Server | null>();
  const [links, setLinks] = useState<LinkRow[]>([]);
  const [users, setUsers] = useState<{ id: string; username: string }[]>([]);
  const [log, setLog] = useState<MessageRow[]>([]);
  const [usage, setUsage] = useState<Usage[]>([]);
  const [replies, setReplies] = useState(0);
  const [waiting, setWaiting] = useState(0);
  const [userId, setUserId] = useState("");
  const [phone, setPhone] = useState("+91");

  const reload = useCallback(
    () =>
      run(async () => {
        const sb = getSupabase();
        // the 1st of this month, India time
        const month = `${todayIST().slice(0, 7)}-01T00:00:00+05:30`;
        const [s, l, u, m, a, r, w] = await Promise.all([
          sb
            .from("agent_settings")
            .select("whatsapp_enabled,memory_enabled")
            .maybeSingle(),
          sb
            .from("whatsapp_links")
            .select("id,user_id,phone_e164,is_active,verify_code,verified_at")
            .order("created_at"),
          sb
            .from("profiles")
            .select("id,username")
            .eq("is_active", true)
            .order("username"),
          sb
            .from("whatsapp_messages")
            .select("id,direction,phone,body,status,error,tools,created_at")
            .order("created_at", { ascending: false })
            .limit(50),
          sb.rpc("agent_usage", { p_since: month }),
          sb
            .from("whatsapp_messages")
            .select("id", { count: "exact", head: true })
            .eq("direction", "out")
            .in("status", ["sent", "delivered", "read"])
            .gte("created_at", month),
          sb
            .from("document_render_requests")
            .select("id", { count: "exact", head: true })
            .eq("status", "pending")
            .gt("expires_at", new Date().toISOString()),
        ]);
        const row = check(s);
        if (row) setSettings(row);
        setLinks(check(l) as LinkRow[]);
        setUsers(check(u) as { id: string; username: string }[]);
        setLog(check(m) as MessageRow[]);
        setUsage((check(a) ?? []) as Usage[]);
        setReplies(r.count ?? 0);
        setWaiting(w.count ?? 0);
      }),
    [],
  );

  useEffect(() => {
    if (!allowed) return;
    void reload();
    // null = the server function is not deployed or unreachable
    void getSupabase()
      .functions.invoke<Server>("whatsapp-webhook", { body: { status: true } })
      .then(({ data, error }) => setServer(error ? null : data));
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
  const setSwitch = (patch: Partial<typeof settings>) =>
    change(
      () =>
        getSupabase()
          .from("agent_settings")
          .upsert({
            ...settings,
            ...patch,
            updated_at: new Date().toISOString(),
          })
          .select("organization_id"),
      "Saved",
    );
  const clean = phone.replace(/[\s()-]/g, "");
  const connected = !!server && server.signature && server.sending;
  const cost = usage.reduce(
    (sum, x) =>
      sum +
      ((x.input_tokens - x.cached_tokens) * USD_PER_M.input +
        x.cached_tokens * USD_PER_M.cached +
        x.output_tokens * USD_PER_M.output) /
        1_000_000,
    0,
  );

  return (
    <Card data-ocid="whatsapp.settings">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          WhatsApp assistant
          <Badge variant={connected ? "default" : "secondary"}>
            {server === undefined
              ? "Checking…"
              : connected
                ? "Connected to Meta"
                : "Not connected"}
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          A verified number can ask questions, receive documents and make changes
          with that user's permissions. Each change waits for Confirm. Only an
          administrator can map another person's number.
        </p>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={settings.whatsapp_enabled}
            onChange={(e) =>
              void setSwitch({ whatsapp_enabled: e.target.checked })
            }
            data-ocid="whatsapp.enabled"
          />
          Assistant switched on (also prepares PDFs while FabFlow is open)
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={settings.memory_enabled}
            onChange={(e) =>
              void setSwitch({ memory_enabled: e.target.checked })
            }
            data-ocid="agent.memory.enabled"
          />
          Agent memory and company knowledge in use (web and WhatsApp)
        </label>
        <p className="text-xs text-muted-foreground">
          Server:{" "}
          {server
            ? `signature ${server.signature ? "set" : "missing"} · verify token ${server.verifyToken ? "set" : "missing"} · sending ${server.sending ? "set" : "missing"} · voice ${server.voice ? "set" : "missing"}`
            : server === null
              ? "the WhatsApp function is not deployed"
              : "checking"}
          {waiting > 0 && ` · ${waiting} document(s) waiting to be prepared`}
        </p>

        {links.map((l) => (
          <div
            key={l.id}
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <span>
              {l.phone_e164} →{" "}
              {users.find((u) => u.id === l.user_id)?.username ??
                "inactive user"}{" "}
              {l.verified_at ? (
                <Badge variant="outline">verified</Badge>
              ) : (
                <span className="text-xs">
                  send <b>{l.verify_code}</b> from this phone to verify
                </span>
              )}{" "}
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

        <details>
          <summary className="cursor-pointer">Usage this month</summary>
          <p className="mt-2 text-xs">
            WhatsApp replies: {replies} of {FREE_REPLIES} free
            {replies > FREE_REPLIES &&
              ` · about ₹${((replies - FREE_REPLIES) * INR_PER_REPLY).toFixed(2)} + GST beyond that`}
            . AI model: about ${cost.toFixed(2)} at list price.
          </p>
          <ul className="text-xs text-muted-foreground">
            {usage.map((x) => (
              <li key={`${x.username}-${x.channel}`}>
                {x.username} · {x.channel}: {x.turns} question(s),{" "}
                {x.input_tokens.toLocaleString("en-IN")} tokens in (
                {x.cached_tokens.toLocaleString("en-IN")} cached),{" "}
                {x.output_tokens.toLocaleString("en-IN")} out
              </li>
            ))}
          </ul>
        </details>

        {log.length > 0 && (
          <details>
            <summary className="cursor-pointer">
              Messages and errors (last {log.length})
            </summary>
            <ul className="mt-2 max-h-80 space-y-1 overflow-y-auto text-xs">
              {log.map((m) => (
                <li key={m.id} className="break-words">
                  <span className="text-muted-foreground">
                    {formatIST(m.created_at)}{" "}
                    {m.direction === "in" ? "from" : "to"} {m.phone} ·{" "}
                    {m.status}
                    {m.error ? ` (${m.error})` : ""}
                    {m.tools.length > 0 && ` · used ${m.tools.join(", ")}`}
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
