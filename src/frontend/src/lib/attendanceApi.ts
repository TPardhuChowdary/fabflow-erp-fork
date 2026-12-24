// Attendance data access. Devices never store templates: an event is just the
// device's user number and a time.
import type { Correction, Punch, Shift } from "./attendance";
import { addDays } from "./attendance";
import { check } from "./programmeApi";
import { getSupabase } from "./supabaseClient";

export interface Device {
  id: string;
  name: string;
  location: string | null;
  is_active: boolean;
  last_sync_at: string | null;
}
export interface Identity {
  id: string;
  employee_id: string;
  device_id: string | null;
  device_user_id: string;
}
export interface CorrectionRequest extends Correction {
  id: string;
  reason: string;
  status: "pending" | "approved" | "rejected";
  decidedAt?: string;
  decisionNote?: string;
  createdAt: string;
}
export interface SyncBatch {
  id: string;
  device_id: string | null;
  source: "api" | "csv";
  received: number;
  inserted: number;
  duplicates: number;
  unmatched: string[];
  rejected: number;
  created_at: string;
}
export interface IngestResult {
  received: number;
  inserted: number;
  duplicates: number;
  unmatched: string[];
  rejected: number;
}

const DEVICE_COLUMNS = "id,name,location,is_active,last_sync_at";

type ShiftRow = {
  id: string;
  name: string;
  start_time: string;
  end_time: string;
  grace_minutes: number;
  break_minutes: number;
  weekly_off: number[];
  is_default: boolean;
};
const toShift = (r: ShiftRow): Shift => ({
  id: r.id,
  name: r.name,
  startTime: r.start_time.slice(0, 5),
  endTime: r.end_time.slice(0, 5),
  graceMinutes: r.grace_minutes,
  breakMinutes: r.break_minutes,
  weeklyOff: r.weekly_off,
  isDefault: r.is_default,
});

export async function loadAttendanceSetup() {
  const sb = getSupabase();
  const [shifts, devices, identities, assigned] = await Promise.all([
    sb.from("attendance_shifts").select("*").order("name"),
    sb.from("attendance_devices").select(DEVICE_COLUMNS).order("name"),
    sb
      .from("attendance_identities")
      .select("id,employee_id,device_id,device_user_id")
      .limit(1000),
    sb
      .from("attendance_employee_shifts")
      .select("employee_id,shift_id")
      .limit(1000),
  ]);
  return {
    shifts: (check(shifts) as ShiftRow[]).map(toShift),
    devices: check(devices) as Device[],
    identities: check(identities) as Identity[],
    employeeShifts: Object.fromEntries(
      (check(assigned) as { employee_id: string; shift_id: string }[]).map(
        (r) => [r.employee_id, r.shift_id],
      ),
    ) as Record<string, string>,
  };
}

/** Events and approved/pending corrections for `from`..`to` (IST dates), padded for night shifts. */
export async function loadAttendance(from: string, to: string) {
  const sb = getSupabase();
  const punches: Punch[] = [];
  for (let at = 0; ; at += 1000) {
    const page = check(
      await sb
        .from("attendance_events")
        .select("employee_id,event_at,direction,notes")
        .neq("result", "failed")
        .gte("event_at", `${addDays(from, -1)}T00:00:00+05:30`)
        .lte("event_at", `${addDays(to, 2)}T00:00:00+05:30`)
        .order("event_at")
        .order("id")
        .range(at, at + 999),
    ) as {
      employee_id: string;
      event_at: string;
      direction: "in" | "out";
      notes: string | null;
    }[];
    punches.push(
      ...page.map((r) => ({
        employeeId: r.employee_id,
        at: r.event_at,
        direction: r.direction,
        directionUnknown: r.notes === "direction-unknown",
      })),
    );
    if (page.length < 1000) break;
  }
  const rows = check(
    await sb
      .from("attendance_correction_requests")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(1000),
  ) as {
    id: string;
    employee_id: string;
    work_date: string;
    requested_in: string | null;
    requested_out: string | null;
    reason: string;
    status: CorrectionRequest["status"];
    decided_at: string | null;
    decision_note: string | null;
    created_at: string;
  }[];
  const requests: CorrectionRequest[] = rows.map((r) => ({
    id: r.id,
    employeeId: r.employee_id,
    date: r.work_date,
    requestedIn: r.requested_in ?? undefined,
    requestedOut: r.requested_out ?? undefined,
    reason: r.reason,
    status: r.status,
    decidedAt: r.decided_at ?? undefined,
    decisionNote: r.decision_note ?? undefined,
    createdAt: r.created_at,
  }));
  return { punches, requests };
}

export async function loadSyncBatches() {
  return check(
    await getSupabase()
      .from("attendance_sync_batches")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(20),
  ) as SyncBatch[];
}

const changed = (rows: unknown[] | null) => {
  if (!rows?.length)
    throw new Error("You don't have permission to change attendance settings.");
};

export async function saveShift(s: Omit<Shift, "id">) {
  changed(
    check(
      await getSupabase()
        .from("attendance_shifts")
        .insert({
          name: s.name,
          start_time: s.startTime,
          end_time: s.endTime,
          grace_minutes: s.graceMinutes,
          break_minutes: s.breakMinutes,
          weekly_off: s.weeklyOff,
          is_default: !!s.isDefault,
        })
        .select("id"),
    ),
  );
}
export async function deleteShift(id: string) {
  changed(
    check(
      await getSupabase()
        .from("attendance_shifts")
        .delete()
        .eq("id", id)
        .select("id"),
    ),
  );
}
export async function setEmployeeShift(employeeId: string, shiftId: string) {
  const t = getSupabase().from("attendance_employee_shifts");
  if (!shiftId) check(await t.delete().eq("employee_id", employeeId));
  else
    changed(
      check(
        await t
          .upsert(
            { employee_id: employeeId, shift_id: shiftId },
            { onConflict: "employee_id" },
          )
          .select("employee_id"),
      ),
    );
}

const hex = (b: Uint8Array) =>
  Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export async function newDeviceKey() {
  const key = hex(crypto.getRandomValues(new Uint8Array(32)));
  const hash = hex(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)),
    ),
  );
  return { key, hash };
}
/** Returns the device key; only its hash is stored, so it cannot be shown again. */
export async function createDevice(name: string, location: string) {
  const { key, hash } = await newDeviceKey();
  changed(
    check(
      await getSupabase()
        .from("attendance_devices")
        .insert({ name, location: location || null, api_key_hash: hash })
        .select("id"),
    ),
  );
  return key;
}
export async function rotateDeviceKey(id: string) {
  const { key, hash } = await newDeviceKey();
  changed(
    check(
      await getSupabase()
        .from("attendance_devices")
        .update({ api_key_hash: hash })
        .eq("id", id)
        .select("id"),
    ),
  );
  return key;
}
export async function setDeviceActive(id: string, active: boolean) {
  changed(
    check(
      await getSupabase()
        .from("attendance_devices")
        .update({ is_active: active })
        .eq("id", id)
        .select("id"),
    ),
  );
}
export async function saveIdentity(i: Omit<Identity, "id">) {
  changed(
    check(
      await getSupabase().from("attendance_identities").insert(i).select("id"),
    ),
  );
}
export async function deleteIdentity(id: string) {
  changed(
    check(
      await getSupabase()
        .from("attendance_identities")
        .delete()
        .eq("id", id)
        .select("id"),
    ),
  );
}

export async function importPunches(
  events: { deviceUserId: string; at: string; direction?: string }[],
  deviceId: string | null,
): Promise<IngestResult> {
  const sb = getSupabase();
  const org = check(
    await sb.rpc("current_organization_id"),
  ) as unknown as string;
  return check(
    await sb.rpc("ingest_attendance_events", {
      p_org: org,
      p_device: deviceId,
      p_source: "csv",
      p_events: events,
    }),
  ) as unknown as IngestResult;
}

export async function requestCorrection(c: {
  employeeId: string;
  date: string;
  requestedIn?: string;
  requestedOut?: string;
  reason: string;
}) {
  changed(
    check(
      await getSupabase()
        .from("attendance_correction_requests")
        .insert({
          employee_id: c.employeeId,
          work_date: c.date,
          requested_in: c.requestedIn ?? null,
          requested_out: c.requestedOut ?? null,
          reason: c.reason,
        })
        .select("id"),
    ),
  );
}
export async function decideCorrection(
  id: string,
  approve: boolean,
  note?: string,
) {
  check(
    await getSupabase().rpc("decide_attendance_correction", {
      p_id: id,
      p_approve: approve,
      p_note: note || null,
    }),
  );
}
