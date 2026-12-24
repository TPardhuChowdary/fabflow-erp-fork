// Device-independent attendance: punches in, one day record per employee out.
// All dates and shift times are India time. A night shift belongs to the date it
// starts on.
import { todayIST } from "./businessDate";

export interface Shift {
  id: string;
  name: string;
  startTime: string; // "HH:MM"
  endTime: string; // earlier than startTime = crosses midnight
  graceMinutes: number;
  breakMinutes: number;
  weeklyOff: number[]; // 0 = Sunday
  isDefault?: boolean;
}

export interface Punch {
  employeeId: string;
  at: string; // ISO timestamp
  direction: "in" | "out";
  /** the device did not say which way: first punch is in, last is out */
  directionUnknown?: boolean;
}

export interface Correction {
  employeeId: string;
  date: string;
  requestedIn?: string;
  requestedOut?: string;
}

export interface DayRecord {
  employeeId: string;
  date: string;
  status: "Present" | "Half Day" | "Absent" | "Weekly Off";
  firstIn?: string;
  lastOut?: string;
  lateMinutes: number;
  earlyMinutes: number;
  overtimeMinutes: number;
  workedMinutes: number;
  missingOut?: boolean;
  corrected?: boolean;
}

export const DEFAULT_SHIFT: Shift = {
  id: "",
  name: "General (09:00-18:00)",
  startTime: "09:00",
  endTime: "18:00",
  graceMinutes: 10,
  breakMinutes: 60,
  weeklyOff: [0],
};

const HOUR = 3_600_000;
const ist = (date: string, time: string) =>
  Date.parse(`${date}T${time.slice(0, 5)}:00+05:30`);
export const addDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);

export function shiftWindow(date: string, s: Shift) {
  const start = ist(date, s.startTime);
  let end = ist(date, s.endTime);
  if (end <= start) end += 24 * HOUR;
  return { start, end };
}

export function dayRecord(
  employeeId: string,
  date: string,
  shift: Shift,
  punches: Punch[],
  correction?: Correction,
  now = Date.now(),
): DayRecord | undefined {
  const { start, end } = shiftWindow(date, shift);
  // punches from 4 h before the shift to 8 h after it belong to this date
  const mine = punches
    .filter((p) => p.employeeId === employeeId)
    .map((p) => ({ ...p, t: Date.parse(p.at) }))
    .filter((p) => p.t >= start - 4 * HOUR && p.t <= end + 8 * HOUR)
    .sort((a, b) => a.t - b.t);
  const explicitOut = mine.some(
    (p) => p.direction === "out" && !p.directionUnknown,
  );
  let firstIn: number | undefined;
  let lastOut: number | undefined;
  if (explicitOut) {
    firstIn = mine.find((p) => p.direction === "in" || p.directionUnknown)?.t;
    lastOut = mine
      .filter((p) => p.direction === "out" || p.directionUnknown)
      .at(-1)?.t;
  } else {
    firstIn = mine[0]?.t;
    if (mine.length > 1 && mine[mine.length - 1].t - mine[0].t > 5 * 60_000)
      lastOut = mine[mine.length - 1].t;
  }
  if (correction?.requestedIn) firstIn = Date.parse(correction.requestedIn);
  if (correction?.requestedOut) lastOut = Date.parse(correction.requestedOut);

  const base = {
    employeeId,
    date,
    lateMinutes: 0,
    earlyMinutes: 0,
    overtimeMinutes: 0,
    workedMinutes: 0,
    corrected: correction ? true : undefined,
  };
  const off = shift.weeklyOff.includes(
    new Date(`${date}T00:00:00Z`).getUTCDay(),
  );
  if (firstIn === undefined && lastOut === undefined) {
    if (off) return { ...base, status: "Weekly Off" };
    // absent only once the shift is over: never for the future
    return now > end ? { ...base, status: "Absent" } : undefined;
  }
  const minutes = (ms: number) => Math.max(0, Math.round(ms / 60_000));
  const inAt = firstIn;
  const outAt = lastOut;
  const worked =
    inAt !== undefined && outAt !== undefined
      ? Math.max(0, minutes(outAt - inAt) - shift.breakMinutes)
      : 0;
  const full = minutes(end - start) - shift.breakMinutes;
  const late =
    !off && inAt !== undefined && minutes(inAt - start) > shift.graceMinutes;
  return {
    ...base,
    status:
      inAt !== undefined && outAt !== undefined && worked < full / 2 && !off
        ? "Half Day"
        : "Present",
    firstIn: inAt === undefined ? undefined : new Date(inAt).toISOString(),
    lastOut: outAt === undefined ? undefined : new Date(outAt).toISOString(),
    lateMinutes: late && inAt !== undefined ? minutes(inAt - start) : 0,
    earlyMinutes: !off && outAt !== undefined ? minutes(end - outAt) : 0,
    // on a weekly off the whole time is overtime
    overtimeMinutes: off
      ? worked
      : outAt !== undefined
        ? minutes(outAt - end)
        : 0,
    workedMinutes: worked,
    missingOut: outAt === undefined && now > end ? true : undefined,
  };
}

export function attendanceRange(input: {
  employees: { id: string; joiningDate?: string }[];
  from: string;
  to: string;
  punches: Punch[];
  corrections: Correction[];
  shiftFor: (employeeId: string) => Shift;
  now?: number;
}): DayRecord[] {
  const out: DayRecord[] = [];
  const last = input.to < todayIST() ? input.to : todayIST();
  for (let d = input.from; d <= last; d = addDays(d, 1))
    for (const e of input.employees) {
      if (e.joiningDate && d < e.joiningDate) continue;
      const r = dayRecord(
        e.id,
        d,
        input.shiftFor(e.id),
        input.punches,
        input.corrections.find((c) => c.employeeId === e.id && c.date === d),
        input.now,
      );
      if (r) out.push(r);
    }
  const active = new Set(
    out.filter((r) => r.firstIn || r.lastOut || r.corrected).map((r) => r.date),
  );
  return out.filter((r) => active.has(r.date) || r.status === "Weekly Off");
}

export function monthlySummary(records: DayRecord[]) {
  const by = new Map<string, ReturnType<typeof empty>>();
  function empty(employeeId: string) {
    return {
      employeeId,
      present: 0,
      halfDay: 0,
      absent: 0,
      weeklyOff: 0,
      lateDays: 0,
      lateMinutes: 0,
      earlyDays: 0,
      overtimeMinutes: 0,
      missingOut: 0,
      payableDays: 0,
    };
  }
  for (const r of records) {
    const s = by.get(r.employeeId) ?? empty(r.employeeId);
    if (r.status === "Present") s.present++;
    else if (r.status === "Half Day") s.halfDay++;
    else if (r.status === "Absent") s.absent++;
    else s.weeklyOff++;
    if (r.lateMinutes) s.lateDays++;
    if (r.earlyMinutes) s.earlyDays++;
    s.lateMinutes += r.lateMinutes;
    s.overtimeMinutes += r.overtimeMinutes;
    if (r.missingOut) s.missingOut++;
    s.payableDays = s.present + s.halfDay / 2;
    by.set(r.employeeId, s);
  }
  return [...by.values()];
}

/** "2026-12-01,17,in" rows → ingest events. Times without an offset are IST. */
export function parsePunchCsv(text: string): {
  events: { deviceUserId: string; at: string; direction?: string }[];
  bad: number;
} {
  const rows = text.split(/\r?\n/).filter((l) => l.trim());
  const split = (l: string) =>
    l.split(/[,;\t]/).map((c) => c.trim().replace(/^"|"$/g, ""));
  const head = split(rows[0] ?? "").map((h) =>
    h.toLowerCase().replace(/[^a-z]/g, ""),
  );
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const user = col(
    "deviceuserid",
    "userid",
    "employeecode",
    "empcode",
    "enrollid",
    "id",
  );
  const when = col("datetime", "timestamp", "punchtime");
  const date = col("date");
  const time = col("time");
  const dir = col("direction", "inout", "type", "status");
  if (user < 0 || (when < 0 && (date < 0 || time < 0)))
    throw new Error(
      "The file needs a user ID column and either a DateTime column or Date and Time columns.",
    );
  const events: { deviceUserId: string; at: string; direction?: string }[] = [];
  let bad = 0;
  for (const line of rows.slice(1)) {
    const c = split(line);
    const raw = when >= 0 ? c[when] : `${c[date]} ${c[time]}`;
    const m = raw?.match(
      /^(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2})[/-](\d{1,2})[/-](\d{4}))[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AaPp])\.?[Mm]\.?)?$/,
    );
    // 12-hour exports: 12 AM is 00, 12 PM is 12
    const half = m?.[10]?.toLowerCase();
    const hour = half
      ? (Number(m?.[7]) % 12) + (half === "p" ? 12 : 0)
      : Number(m?.[7]);
    if (!c[user] || !m || hour > 23 || (half && Number(m[7]) > 12)) {
      bad++;
      continue;
    }
    // dd-mm-yyyy is the Indian device convention
    const [y, mo, d] = m[1] ? [m[1], m[2], m[3]] : [m[6], m[5], m[4]];
    const pad = (x: string | undefined) => (x ?? "0").padStart(2, "0");
    const dv = dir >= 0 ? c[dir]?.toLowerCase() : undefined;
    events.push({
      deviceUserId: c[user],
      at: `${y}-${pad(mo)}-${pad(d)}T${pad(String(hour))}:${m[8]}:${pad(m[9])}+05:30`,
      direction:
        dv?.startsWith("o") || dv === "1"
          ? "out"
          : dv?.startsWith("i") || dv === "0"
            ? "in"
            : undefined,
    });
  }
  return { events, bad };
}
