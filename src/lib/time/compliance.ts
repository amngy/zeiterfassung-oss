// ArbZG (Arbeitszeitgesetz) compliance checks — pure functions over the day/
// period summaries. Thresholds come from the configurable, date-effective rule
// profile (NOT hard-coded). Findings are hints: nothing is ever blocked, because
// §16(2) ArbZG wants the time that was actually worked on record.

import type { CalcOptions, DaySummary, EntryInput, HolidayEffect, PeriodSummary } from "./types";
import { weekdayOfKey, weekRangeOf } from "./tz";
import { buildShifts, MIN_COUNTABLE_BREAK_MINUTES, type Shift } from "./shifts";
import { requiredBreakMinutes } from "./breaks";

// `requiredBreakMinutes` moved to ./breaks so the Pausenautomatik and these
// checks can never disagree about what §4 asks for. Re-exported here because it
// has always been part of this module's surface.
export { requiredBreakMinutes };

const HOUR_MS = 3_600_000;
const MIN_MS = 60_000;

/**
 * The slice of the settings RuleProfile the checks need. Declared here (not
 * imported from @/lib/settings) to keep this module free of any DB/app coupling;
 * the settings RuleProfile is structurally assignable to it.
 */
export interface ArbZgRules {
  maxHoursPerDay: number;
  /**
   * A hard weekly maximum, checked per calendar week. Only the JArbSchG profile
   * has one (§8: 40 h); the ArbZG knows no per-week cap, only the six-month
   * average behind the 10 h day. Null/undefined → not checked.
   */
  maxHoursPerWeek?: number | null;
  break1AfterHours: number;
  break1Minutes: number;
  break2AfterHours: number;
  break2Minutes: number;
  minRestHours: number;
}

/**
 * The rules for one day, or a resolver keyed by Berlin day. The profile in force
 * is a property of the DAY: rule changes are date-effective, and a person who
 * turns 18 is judged by JArbSchG before their birthday and by the ArbZG after.
 */
export type RulesSource = ArbZgRules | ((dayKey: string) => ArbZgRules);

function resolveRules(source: RulesSource): (dayKey: string) => ArbZgRules {
  return typeof source === "function" ? source : () => source;
}

export type ViolationCode =
  | "MAX_DAILY_HOURS"
  | "MAX_WEEKLY_HOURS"
  | "BREAK_INSUFFICIENT"
  /** §4: enough total break time, but not in blocks of ≥ 15 minutes. */
  | "BREAK_FRAGMENTED"
  /** No (or too little) break recorded — the Pausenautomatik booked one. */
  | "BREAK_AUTO_APPLIED"
  /** A break was started and never ended; it was counted at its fixed length. */
  | "BREAK_UNFINISHED"
  | "REST_INSUFFICIENT"
  | "SUNDAY_WORK"
  | "HOLIDAY_WORK";

export interface Violation {
  code: ViolationCode;
  /** Berlin day key the violation pertains to. */
  date: string;
  /** German, human-readable explanation. */
  message: string;
}

function fmtH(ms: number): string {
  return (ms / HOUR_MS).toFixed(2).replace(/\.?0+$/, "").replace(".", ",");
}

/**
 * Hints for the two things the Pausenautomatik did to a record.
 *
 * Neither is a breach of the ArbZG — the break has been booked and §4 is
 * satisfied. What is incomplete is the RECORD, and §16(2) wants the actual
 * times in it, so both hints say how to put the real break on file — or to say
 * there was none.
 */
function autoBreakNotices(
  date: string,
  autoBreakMs: number,
  unfinishedBreakMs: number,
): Violation[] {
  const out: Violation[] = [];
  if (unfinishedBreakMs > 0) {
    out.push({
      code: "BREAK_UNFINISHED",
      date,
      message: `Eine Pause wurde begonnen, aber nie beendet. Sie wurde mit ${Math.round(
        unfinishedBreakMs / MIN_MS,
      )} min angesetzt. Bitte die tatsächliche Pause über „Pause angeben“ nachtragen.`,
    });
  }
  if (autoBreakMs > 0) {
    out.push({
      code: "BREAK_AUTO_APPLIED",
      date,
      message: `Keine ausreichende Pause erfasst — ${Math.round(
        autoBreakMs / MIN_MS,
      )} min wurden automatisch abgezogen (§4 ArbZG). Über „Pause angeben“ die tatsächliche Pause eintragen oder angeben, dass keine stattfand.`,
    });
  }
  return out;
}

/**
 * Per-day ArbZG checks: daily max hours, mandatory break sufficiency, and
 * work on a Sunday / public holiday (§9 ArbZG — generally work-free).
 * Rest-between-days and weekly-cap checks span days and live in checkPeriod.
 */
export function checkDay(
  day: DaySummary,
  rules: ArbZgRules,
  holidays?: Map<string, HolidayEffect>,
  /** When shifts are supplied, §3/§4 are assessed per shift instead (see checkShift). */
  shiftBased = false,
): Violation[] {
  const out: Violation[] = [];

  // Hoisted above the guard below: these two do not judge the day, they REPORT
  // what the calculation did to it. A day can carry an automatic break and an
  // unrelated open entry at once, and the deduction still has to be explained —
  // a figure the employee cannot account for is exactly what this must avoid.
  // (Both are 0 on a running day, so nothing is emitted there.)
  if (!shiftBased) {
    out.push(...autoBreakNotices(day.date, day.autoBreakMs, day.unfinishedBreakMs));
  }

  // Don't flag an in-progress day or one with an unresolved open entry — the
  // numbers aren't final yet.
  if (day.isRunning || day.hasOpenAnomaly) return out;

  if (!shiftBased && day.workedMs > 0) {
    const workedHours = day.workedMs / HOUR_MS;

    // Daily maximum (§3 ArbZG; §8 JArbSchG for minors).
    if (workedHours > rules.maxHoursPerDay) {
      out.push({
        code: "MAX_DAILY_HOURS",
        date: day.date,
        message: `Tagesarbeitszeit ${fmtH(day.workedMs)} h überschreitet das Maximum von ${rules.maxHoursPerDay} h.`,
      });
    }

    // Mandatory break (§4 ArbZG).
    const requiredMin = requiredBreakMinutes(workedHours, rules);
    if (requiredMin > 0 && day.breakMs < requiredMin * MIN_MS) {
      const actualMin = Math.round(day.breakMs / MIN_MS);
      out.push({
        code: "BREAK_INSUFFICIENT",
        date: day.date,
        message: `Pause von ${actualMin} min ist zu kurz — bei ${fmtH(day.workedMs)} h Arbeit sind mindestens ${requiredMin} min vorgeschrieben.`,
      });
    }
  }

  // Sunday work (§9 ArbZG). Public holidays are work-free too.
  if (day.presenceMs > 0 && weekdayOfKey(day.date) === "sun") {
    out.push({
      code: "SUNDAY_WORK",
      date: day.date,
      message: "Arbeit an einem Sonntag (grundsätzlich beschäftigungsfrei nach §9 ArbZG).",
    });
  }
  if (day.presenceMs > 0 && holidays?.get(day.date) === "FULL") {
    out.push({
      code: "HOLIDAY_WORK",
      date: day.date,
      message: "Arbeit an einem gesetzlichen Feiertag (grundsätzlich beschäftigungsfrei nach §9 ArbZG).",
    });
  }

  return out;
}

/** First WORK-segment start and last WORK-segment end of a day, as instants. */
function workBounds(day: DaySummary): { first: Date; last: Date; running: boolean } | null {
  const work = day.segments.filter((s) => s.type === "WORK");
  const first = work[0];
  // The LAST segment by END, not by start: with overlapping entries (nothing
  // validates overlap) the array order would otherwise understate the day's end
  // and suppress a genuine rest violation.
  let last = work[0];
  for (const s of work) if (!last || s.end.getTime() > last.end.getTime()) last = s;
  if (!first || !last) return null;
  return { first: first.start, last: last.end, running: last.running };
}

// ── Shift-based checks (§3, §4, §5) ──────────────────────────────────────────

/**
 * §3 and §4 for one reconstructed shift, attributed to the day it BEGINS on.
 *
 * This is what makes a night shift visible. A single 18:00→06:00 shift is 12 h
 * of working time under §3 regardless of the midnight boundary, and it needs the
 * 45-minute break §4 attaches to more than 9 hours — neither of which the old
 * day-clipped check could ever see.
 */
export function checkShift(shift: Shift, rules: ArbZgRules): Violation[] {
  const out: Violation[] = [];
  // Reported before the guard, for the same reason as in checkDay: a deduction
  // the calculation made must always be accounted for, even on a shift the rule
  // checks themselves skip.
  out.push(...autoBreakNotices(shift.dayKey, shift.autoBreakMs, shift.unfinishedBreakMs));
  if (shift.running || shift.anomaly || shift.workedMs <= 0) return out;

  const workedHours = shift.workedMs / HOUR_MS;

  if (workedHours > rules.maxHoursPerDay) {
    out.push({
      code: "MAX_DAILY_HOURS",
      date: shift.dayKey,
      message: `Schicht von ${fmtH(shift.workedMs)} h überschreitet die zulässige werktägliche Arbeitszeit von ${rules.maxHoursPerDay} h (§3 ArbZG).`,
    });
  }

  const requiredMin = requiredBreakMinutes(workedHours, rules);
  if (requiredMin > 0) {
    const countableMin = Math.round(shift.countableBreakMs / MIN_MS);
    const totalMin = Math.round(shift.breakMs / MIN_MS);
    if (countableMin < requiredMin) {
      // Distinguish "too little break" from "enough break, chopped too small":
      // §4(1) only accepts blocks of at least 15 minutes, so six 5-minute pauses
      // satisfy nothing even though they sum to 30.
      if (totalMin >= requiredMin) {
        out.push({
          code: "BREAK_FRAGMENTED",
          date: shift.dayKey,
          message: `Pausen von insgesamt ${totalMin} min liegen vor, davon zählen nur ${countableMin} min — anrechenbar sind nach §4 ArbZG nur Abschnitte von mindestens ${MIN_COUNTABLE_BREAK_MINUTES} min. Erforderlich sind ${requiredMin} min.`,
        });
      } else {
        out.push({
          code: "BREAK_INSUFFICIENT",
          date: shift.dayKey,
          message: shift.noBreak && countableMin === 0
            ? `Laut bestätigter Angabe keine Pause — bei ${fmtH(shift.workedMs)} h Arbeit sind mindestens ${requiredMin} min vorgeschrieben (§4 ArbZG).`
            : `Pause von ${countableMin} min ist zu kurz — bei ${fmtH(shift.workedMs)} h Arbeit sind mindestens ${requiredMin} min vorgeschrieben (§4 ArbZG).`,
        });
      }
    }
  }

  return out;
}

/**
 * §5 ArbZG rest between consecutive shifts.
 *
 * Measuring shift-to-shift rather than day-to-day fixes two blind spots at once:
 * a gap that sits INSIDE one calendar day (night shift ending 06:00, back at
 * 14:00 — 8 h rest) used to be invisible because only day boundaries were
 * compared, and a continuous cross-midnight shift used to be compared against
 * itself and skipped via a `gapMs > 0` guard.
 */
export function checkRestBetweenShifts(shifts: Shift[], rules: RulesSource): Violation[] {
  const rulesFor = resolveRules(rules);
  const out: Violation[] = [];
  const assessable = shifts.filter((s) => !s.anomaly && s.presenceMs > 0);
  for (let i = 1; i < assessable.length; i++) {
    const prev = assessable[i - 1]!;
    const cur = assessable[i]!;
    if (prev.running || cur.running) continue;
    const gapMs = cur.start.getTime() - prev.end.getTime();
    // The rest owed BEFORE a shift is judged by the profile of that shift's day
    // (a minor's 12 h under JArbSchG §13, not the adult 11 h).
    const minRest = rulesFor(cur.dayKey).minRestHours;
    if (gapMs >= 0 && gapMs < minRest * HOUR_MS) {
      out.push({
        code: "REST_INSUFFICIENT",
        date: cur.dayKey,
        message: `Ruhezeit von ${fmtH(gapMs)} h zwischen zwei Schichten unterschreitet die vorgeschriebenen ${minRest} h.`,
      });
    }
  }
  return out;
}

export interface CheckPeriodOptions {
  /**
   * Raw entries covering the period AND a margin either side. When supplied,
   * §3/§4/§5 are assessed on reconstructed shifts, which is the only way a
   * cross-midnight shift or an intra-day rest gap can be seen at all. Pass a
   * window starting ~1 day before `period.from` so a shift beginning the
   * previous evening is complete and the first rest gap is real.
   */
  entries?: EntryInput[];
  calcOpts?: CalcOptions;
}

/**
 * Period checks that span days:
 *  - REST_INSUFFICIENT: < minRestHours between the last punch of one day and the
 *    first punch of the next worked day (§5 ArbZG).
 *  - MAX_WEEKLY_HOURS: per calendar week, only for a profile with a weekly cap
 *    (JArbSchG §8).
 *
 * `rules` may be a resolver: the applicable profile is a property of the DAY.
 */
export function checkPeriod(
  period: PeriodSummary,
  rules: RulesSource,
  holidays?: Map<string, HolidayEffect>,
  opts?: CheckPeriodOptions,
): Violation[] {
  const out: Violation[] = [];
  const entries = opts?.entries;
  const calcOpts = opts?.calcOpts;
  const shiftBased = entries != null && calcOpts != null;

  // The applicable rule profile is a property of the DAY, not of "today": rule
  // changes are date-effective, and a person who turns 18 mid-period is judged
  // by JArbSchG before their birthday and by the ArbZG profile afterwards.
  const rulesFor = resolveRules(rules);

  for (const day of period.days) {
    out.push(...checkDay(day, rulesFor(day.date), holidays, shiftBased));
  }

  if (shiftBased) {
    const shifts = buildShifts(entries!, calcOpts!);
    // Only report shifts that BEGIN inside the visible period, so the margin
    // entries loaded for context don't produce violations the user can't see.
    const inRange = shifts.filter((s) => s.dayKey >= period.from && s.dayKey <= period.to);
    for (const s of inRange) out.push(...checkShift(s, rulesFor(s.dayKey)));
    // Rest is computed across ALL shifts (including the margin) so the first
    // day of the period is compared against the evening before it.
    for (const v of checkRestBetweenShifts(shifts, rulesFor)) {
      if (v.date >= period.from && v.date <= period.to) out.push(v);
    }
  } else {
    // Legacy day-based rest check — retained for callers that cannot supply raw
    // entries. It cannot see intra-day gaps or cross-midnight shifts.
    const worked = period.days
      .map((d) => ({ day: d, b: workBounds(d) }))
      .filter((x): x is { day: DaySummary; b: NonNullable<ReturnType<typeof workBounds>> } => x.b !== null);
    for (let i = 1; i < worked.length; i++) {
      const prev = worked[i - 1]!;
      const cur = worked[i]!;
      if (prev.b.running || cur.day.isRunning) continue;
      const gapMs = cur.b.first.getTime() - prev.b.last.getTime();
      const minRest = rulesFor(cur.day.date).minRestHours;
      if (gapMs > 0 && gapMs < minRest * HOUR_MS) {
        out.push({
          code: "REST_INSUFFICIENT",
          date: cur.day.date,
          message: `Ruhezeit von ${fmtH(gapMs)} h zum Vortag unterschreitet die vorgeschriebenen ${minRest} h.`,
        });
      }
    }
  }

  // Weekly cap (JArbSchG §8: 40 h) — evaluated per ISO week, so a month-scoped
  // period cannot falsely trip it. The in-progress (running) day is excluded so
  // the cap isn't tripped by a partial.
  const byWeek = new Map<string, { worked: number; lastDate: string }>();
  for (const d of period.days) {
    if (d.isRunning) continue;
    const wk = weekRangeOf(d.date).from;
    const acc = byWeek.get(wk) ?? { worked: 0, lastDate: d.date };
    acc.worked += d.workedMs;
    if (d.date > acc.lastDate) acc.lastDate = d.date;
    byWeek.set(wk, acc);
  }
  for (const { worked: wkWorked, lastDate } of byWeek.values()) {
    const cap = rulesFor(lastDate).maxHoursPerWeek;
    if (cap && cap > 0 && wkWorked > cap * HOUR_MS) {
      out.push({
        code: "MAX_WEEKLY_HOURS",
        date: lastDate,
        message: `Wochenarbeitszeit ${fmtH(wkWorked)} h überschreitet das Maximum von ${cap} h.`,
      });
    }
  }

  return out;
}
