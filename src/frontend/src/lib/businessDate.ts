// FabFlow business dates follow India Standard Time, whatever the device or
// server clock says: `new Date().toISOString().slice(0, 10)` is the UTC date,
// which is still "yesterday" between 00:00 and 05:30 IST.

const IST = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function parts(now: Date) {
  const p = Object.fromEntries(
    IST.formatToParts(now).map((x) => [x.type, x.value]),
  );
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    time: `${p.hour}:${p.minute}`,
  };
}

/** Today's business date as YYYY-MM-DD (IST). For new-record defaults only —
 *  never apply it to a stored date or timestamp. */
export const todayIST = (now: Date = new Date()): string => parts(now).date;

/** Current IST date-time as YYYY-MM-DDTHH:mm, for <input type="datetime-local">. */
export const nowIST = (now: Date = new Date()): string => {
  const { date, time } = parts(now);
  return `${date}T${time}`;
};

const IST_STAMP = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

/** A stored timestamp shown in IST, e.g. "21 Dec 2026, 02:05 pm IST". Display only. */
export const formatIST = (ts: string | number | Date): string =>
  `${IST_STAMP.format(new Date(ts))} IST`;
