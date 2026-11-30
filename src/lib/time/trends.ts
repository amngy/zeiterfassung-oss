// Weekly trend figures for one person (Auswertungen → Verlauf je Person).
// Pure: folds the day summaries of a year into ISO weeks.

import { ABSENCE_TREATMENT, isSicknessKind } from "./absence-kinds";
import { eachDayKey } from "./tz";
import type { DaySummary } from "./types";

export interface TrendWeek {
  /** ISO week number. */
  week: number;
  /** Monday and Sunday of the week, as day keys. */
  from: string;
  to: string;
}

/** Absence days in one week, grouped the way the tooltip names them. */
export interface AbsenceSplit {
  vacation: number;
  sick: number;
  other: number;
}

/**
 * One person's figures for one week. Every figure counts days up to today
 * only, so the running week is not dragged down by days still to come.
 */
export interface TrendPoint {
  /** Hours worked (Ist, after breaks). */
  workedH: number;
  /** Hours credited for paid absence (Urlaub, Krankheit, …). */
  absenceH: number;
  /** Contracted hours (Soll). */
  expectedH: number;
  /** Ist + Abwesenheit − Soll, summed from the person's start to the end of this week. */
  balanceCumH: number;
  /** Absence days this week. */
  absenceDays: AbsenceSplit;
  /** Absence days from the person's start to the end of this week. */
  absenceCumDays: number;
  /** The week runs past today: its weekly figures are incomplete. */
  partial: boolean;
}

const HOUR_MS = 3_600_000;
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The first day a person's trend counts: the overtime account start if one is
 * kept, otherwise the first recorded day — never before the employment start.
 * Soll before that day would only be the months before the app was in use.
 * Null when nothing has been recorded yet.
 */
export function trendStartKey(p: {
  employmentStartKey: string | null;
  overtimeAccountFromKey: string | null;
  firstEntryKey: string | null;
}): string | null {
  const base = p.overtimeAccountFromKey ?? p.firstEntryKey;
  if (!base) return null;
  return p.employmentStartKey && p.employmentStartKey > base ? p.employmentStartKey : base;
}

/**
 * Fold day summaries into weekly points, aligned with `weeks`; a week that
 * has not begun, or ends before `startKey` (where this person's figures start),
 * is null, and days before `startKey` count nothing. Absence days are counted the way the timesheet badges
 * them: a contracted day that still owes hours, or a working day an unpaid
 * absence took out of the Soll. Hours-based absences (a doctor's visit) are not
 * days and only show in the hours.
 */
export function weeklyTrendPoints(
  weeks: TrendWeek[],
  days: DaySummary[],
  todayKey: string,
  startKey: string,
): (TrendPoint | null)[] {
  const byDay = new Map(days.filter((d) => d.date >= startKey).map((d) => [d.date, d]));
  let balanceCum = 0;
  let absenceCum = 0;
  return weeks.map((w): TrendPoint | null => {
    if (w.from > todayKey || w.to < startKey) return null;
    let worked = 0;
    let absence = 0;
    let expected = 0;
    let balance = 0;
    const split: AbsenceSplit = { vacation: 0, sick: 0, other: 0 };
    for (const key of eachDayKey(w.from, w.to)) {
      if (key > todayKey) break;
      const d = byDay.get(key);
      if (!d) continue;
      worked += d.workedMs;
      absence += d.absenceMs;
      expected += d.expectedMs;
      balance += d.balanceMs;
      const a = d.absence;
      if (a && a.fraction > 0) {
        const dropsSoll = ABSENCE_TREATMENT[a.kind] === "NO_SOLL";
        if (d.expectedMs > 0 || (dropsSoll && d.isWorkingDay)) {
          const group = a.kind === "VACATION" ? "vacation" : isSicknessKind(a.kind) ? "sick" : "other";
          split[group] += a.fraction;
        }
      }
    }
    balanceCum += balance;
    absenceCum += split.vacation + split.sick + split.other;
    return {
      workedH: r2(worked / HOUR_MS),
      absenceH: r2(absence / HOUR_MS),
      expectedH: r2(expected / HOUR_MS),
      balanceCumH: r2(balanceCum / HOUR_MS),
      absenceDays: split,
      absenceCumDays: absenceCum,
      partial: w.to >= todayKey,
    };
  });
}
