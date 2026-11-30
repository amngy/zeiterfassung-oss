// The single source of truth for "how many hours is this person expected to
// work on this date". It also subtracts public/gifted holidays —
// the SAME function drives both overtime/undertime AND vacation-day counting,
// so the two can never diverge (a hard requirement of the spec).

import type { HolidayEffect, ScheduleInput, WeekdayHours } from "./types";
import { berlinDayKey, weekdayOfKey } from "./tz";

/**
 * Pick the schedule in effect on `dayKey`: the one with the greatest
 * effectiveFrom that is still ≤ the day. Returns null if none applies yet.
 *
 * `fallbackToEarliest` (opt-in) instead returns the earliest schedule on record
 * for a day that predates every schedule row, treating it as the employee's
 * baseline pattern. Only leave counting opts in (see {@link expectedHoursForDate}
 * and vacationDayFraction) — the overtime calc keeps the default so it never
 * invents expected hours for dates before the first schedule row.
 */
export function scheduleForDay(
  schedules: ScheduleInput[],
  dayKey: string,
  fallbackToEarliest = false,
): ScheduleInput | null {
  let best: ScheduleInput | null = null;
  let bestKey = "";
  let earliest: ScheduleInput | null = null;
  let earliestKey = "";
  for (const s of schedules) {
    // effectiveFrom is a pure date stored at UTC midnight; read it as such.
    const key = berlinDayKey(s.effectiveFrom, "UTC");
    if (key <= dayKey && key >= bestKey) {
      best = s;
      bestKey = key;
    }
    if (!earliest || key < earliestKey) {
      earliest = s;
      earliestKey = key;
    }
  }
  if (!best && fallbackToEarliest) return earliest;
  return best;
}

/** Contracted hours for a weekday from a WeekdayHours record. */
export function weekdayHours(hours: WeekdayHours, dayKey: string): number {
  return hours[weekdayOfKey(dayKey)];
}

/**
 * Expected working hours for an employee on a date.
 *  - No schedule yet → 0.
 *  - Otherwise the contracted hours for that weekday …
 *  - … reduced by any holiday: FULL → 0, HALF → half the contracted hours.
 *
 * A holiday only ever *reduces* expected hours; it never adds. A holiday on a
 * non-working day (contracted 0) stays 0 — i.e. it is neutral, exactly as the
 * spec requires for employees who never work that weekday.
 *
 * `fallbackToEarliest` is forwarded to {@link scheduleForDay}; leave counting
 * passes it so an absence recorded before the first schedule row is still valued
 * on the baseline pattern instead of silently costing 0.
 */
export function expectedHoursForDate(
  schedules: ScheduleInput[],
  dayKey: string,
  holidays?: Map<string, HolidayEffect>,
  fallbackToEarliest = false,
): number {
  const schedule = scheduleForDay(schedules, dayKey, fallbackToEarliest);
  if (!schedule) return 0;
  const base = weekdayHours(schedule.hours, dayKey);
  if (base <= 0) return 0;

  const effect = holidays?.get(dayKey);
  if (effect === "FULL") return 0;
  if (effect === "HALF") return base / 2;
  return base;
}

/** Sum of contracted hours across the week (weekly target). */
export function weeklyTargetHours(hours: WeekdayHours): number {
  return (
    hours.mon + hours.tue + hours.wed + hours.thu + hours.fri + hours.sat + hours.sun
  );
}

/** Number of distinct weekdays with contracted hours > 0 (for vacation pro-rating). */
export function workingDaysPerWeek(hours: WeekdayHours): number {
  return (["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const).filter(
    (d) => hours[d] > 0,
  ).length;
}

/**
 * The working days per week a person had over a calendar year, averaged day by
 * day across the schedule periods of that year.
 *
 * Leave is earned in days of the working week in force WHILE it is earned. A
 * change of working days during the year therefore only counts from its date
 * (BAG 10.02.2015, 9 AZR 53/14): 30 days on a 5-day week until 30 June and a
 * 4-day week from 1 July earn 15 + 12 = 27 days, which is 30 × 4.5 / 5. Taking
 * the schedule of 1 January for the whole year, as before, gave 30 (or 24).
 *
 * Days before the first schedule are valued on the earliest one, the same
 * fallback the day counting uses. No schedule at all → 0.
 */
export function averageWorkingDaysPerWeek(schedules: ScheduleInput[], year: number): number {
  if (schedules.length === 0) return 0;
  let sum = 0;
  let days = 0;
  for (let t = Date.UTC(year, 0, 1); t < Date.UTC(year + 1, 0, 1); t += 86_400_000) {
    const d = new Date(t);
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
    const s = scheduleForDay(schedules, key, true);
    sum += s ? workingDaysPerWeek(s.hours) : 0;
    days += 1;
  }
  return sum / days;
}
