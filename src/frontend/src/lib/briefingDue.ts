// Is the daily briefing still to be announced to this person?
import { todayIST } from "./businessDate";

export function briefingDue(
  now: Date,
  settings: { briefingTime: string; workDays: number[] },
  readDay: string | null,
): boolean {
  const day = todayIST(now);
  const time = now.toLocaleTimeString("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
  });
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay() || 7; // Monday = 1
  return (
    readDay !== day &&
    settings.workDays.includes(weekday) &&
    time >= settings.briefingTime
  );
}
