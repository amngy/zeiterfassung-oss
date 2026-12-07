// The time rules of the cron run (#84). Pure, so they are unit tested.

import { addDaysToKey, berlinDayKey, berlinDayRange } from "@/lib/time";

/** The Berlin hour (0 to 23) of an instant. */
export function berlinHour(at: Date): number {
  const hour = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", hourCycle: "h23" }).format(at);
  return Number(hour);
}

/** The digest is due once the configured Berlin hour has been reached today. */
export function digestDue(now: Date, digestHour: number): boolean {
  return berlinHour(now) >= digestHour;
}

/** Key of the day's digest: it goes out once per Berlin day. */
export function digestDayKey(now: Date): string {
  return berlinDayKey(now);
}

/**
 * Requests created before this instant have waited more than `days` working
 * days (Monday to Friday; public holidays are not subtracted, so the reminder
 * errs on the early side).
 */
export function overdueCutoff(now: Date, days: number): Date {
  let key = berlinDayKey(now);
  let left = days;
  while (left > 0) {
    key = addDaysToKey(key, -1);
    const dow = new Date(`${key}T00:00:00Z`).getUTCDay();
    if (dow !== 0 && dow !== 6) left -= 1;
  }
  return berlinDayRange(key).start;
}
