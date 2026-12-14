// Server-side data layer for time tracking: reads TimeEntry/WorkSchedule rows
// from the database and feeds them to the PURE calc module in @/lib/time.
//
// Keep the impure (Prisma) code here and the maths in @/lib/time, the boundary
// is what lets the calculation logic be unit-tested without a database.

import { prisma } from "@/lib/db";
import { getAppSettings, getAutoBreakExemptions, getRatingVersions, ratingOn } from "@/lib/settings";
import { absenceEffectsForRange } from "@/lib/absences";
import { holidayMapForRange, resolveRegion } from "@/lib/holidays";
import {
  berlinDayKey,
  berlinDayRange,
  checkDay,
  checkPeriod,
  liveStatus,
  monthRangeOf,
  parseDayKey,
  summarizeDay,
  summarizePeriod,
  versionOn,
  weekRangeOf,
  type AbsenceEffect,
  type ArbZgRules,
  type AutoBreakPolicy,
  type DaySummary,
  type EntryInput,
  type HolidayEffect,
  type LiveStatus,
  type PeriodSummary,
  type ScheduleInput,
  type Violation,
} from "@/lib/time";

export type TimesheetView = "day" | "week" | "month";

const DAY_MS = 86_400_000;
function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * DAY_MS);
}

/**
 * The employee's 18th birthday as a Berlin day key. birthDate is a @db.Date
 * (UTC midnight), so its UTC parts are the calendar date, and the transition to
 * adulthood happens at the start of the 18th birthday in Berlin local time.
 */
function eighteenthBirthdayKey(birthDate: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${birthDate.getUTCFullYear() + 18}-${p(birthDate.getUTCMonth() + 1)}-${p(
    birthDate.getUTCDate(),
  )}`;
}

export interface RuleContext {
  /**
   * The rules in force on a day. Two things decide it per DAY: the rule profile
   * is date-effective (a change applies from its date, the past keeps its
   * rules), and a person who turns 18 is judged by JArbSchG before the birthday.
   */
  rulesFor: (dayKey: string) => ArbZgRules;
  /** Pausenautomatik per day: the policy, the §4 tiers and the exemption in force. */
  autoBreak: (dayKey: string) => AutoBreakPolicy;
  holidays: Map<string, HolidayEffect>;
  /** Approved absences in the range, credited against their Soll. */
  absences: Map<string, AbsenceEffect>;
}

/** Memoise a per-day resolver, it is asked once per day and per shift. */
function perDay<T>(fn: (dayKey: string) => T): (dayKey: string) => T {
  const cache = new Map<string, T>();
  return (dayKey) => {
    let v = cache.get(dayKey);
    if (v === undefined) {
      v = fn(dayKey);
      cache.set(dayKey, v);
    }
    return v;
  };
}

/**
 * Everything the calc layer needs to rate one person's time over [from, to]:
 * the date-effective rules and break policy, the person's own exemption from
 * the automatic break (also date-effective), holidays of their region and their
 * approved absences.
 */
export async function loadRuleContext(userId: string, fromKey: string, toKey: string): Promise<RuleContext> {
  const [settings, versions, exemptions, user, absences] = await Promise.all([
    getAppSettings(),
    getRatingVersions(),
    getAutoBreakExemptions(userId),
    prisma.user.findUnique({
      where: { id: userId },
      select: { birthDate: true, bundesland: true },
    }),
    absenceEffectsForRange(userId, fromKey, toKey),
  ]);
  const region = resolveRegion(user?.bundesland, settings);
  const minorUntilKey = user?.birthDate ? eighteenthBirthdayKey(user.birthDate) : undefined;

  const rulesFor = perDay((dayKey: string): ArbZgRules => {
    const r = ratingOn(versions, dayKey);
    return minorUntilKey && dayKey < minorUntilKey ? r.minorRuleProfile : r.ruleProfile;
  });
  const autoBreak = perDay((dayKey: string): AutoBreakPolicy => {
    const { breakPolicy } = ratingOn(versions, dayKey);
    return {
      enabled: breakPolicy.enabled,
      fixedMinutes: breakPolicy.fixedMinutes,
      unfinishedBreakMinutes: breakPolicy.unfinishedBreakMinutes,
      deductMissingBreak: !(versionOn(exemptions, dayKey) ?? false),
      rules: rulesFor(dayKey),
    };
  });

  return {
    rulesFor,
    autoBreak,
    holidays: await holidayMapForRange(region, fromKey, toKey),
    absences,
  };
}

/** Load all effective-dated schedules for a user (oldest first). */
async function loadSchedules(userId: string): Promise<ScheduleInput[]> {
  const rows = await prisma.workSchedule.findMany({
    where: { userId },
    orderBy: { effectiveFrom: "asc" },
  });
  return rows.map((r) => ({
    effectiveFrom: r.effectiveFrom,
    hours: {
      mon: r.hoursMon, tue: r.hoursTue, wed: r.hoursWed, thu: r.hoursThu,
      fri: r.hoursFri, sat: r.hoursSat, sun: r.hoursSun,
    },
  }));
}

/**
 * ACTIVE entries overlapping [startInstant, endInstant). Includes still-open
 * entries (end === null) regardless of age so forgotten clock-outs surface, and
 * entries that start before the window but reach into it (cross-midnight).
 */
async function loadEntries(
  userId: string,
  startInstant: Date,
  endInstant: Date,
): Promise<EntryInput[]> {
  const rows = await prisma.timeEntry.findMany({
    where: {
      userId,
      status: "ACTIVE",
      start: { lt: endInstant },
      OR: [{ end: null }, { end: { gt: startInstant } }],
    },
    orderBy: { start: "asc" },
    select: { id: true, type: true, start: true, end: true, noBreak: true },
  });
  return rows;
}

/** All currently-open ACTIVE entries (any age), for the live status. */
async function loadOpenEntries(userId: string): Promise<EntryInput[]> {
  const rows = await prisma.timeEntry.findMany({
    where: { userId, status: "ACTIVE", end: null },
    orderBy: { start: "asc" },
    select: { id: true, type: true, start: true, end: true, noBreak: true },
  });
  return rows;
}

export interface TodayView {
  todayKey: string;
  live: LiveStatus;
  day: DaySummary;
  violations: Violation[];
}

/** Live clock status + today's running summary for the dashboard / today card. */
export async function getTodayView(userId: string, asOf: Date): Promise<TodayView> {
  const todayKey = berlinDayKey(asOf);
  const { start, end } = berlinDayRange(todayKey);

  const [schedules, dayEntries, openEntries, ctx] = await Promise.all([
    loadSchedules(userId),
    loadEntries(userId, start, end),
    loadOpenEntries(userId),
    loadRuleContext(userId, todayKey, todayKey),
  ]);

  // Merge open entries that started before today into the day set (deduped),
  // so the live status sees them even though they predate today's window.
  const byId = new Map<string, EntryInput>();
  for (const e of [...dayEntries, ...openEntries]) if (e.id) byId.set(e.id, e);
  const entries = [...byId.values()];

  const day = summarizeDay(todayKey, entries, schedules, {
    asOf,
    holidays: ctx.holidays,
    autoBreak: ctx.autoBreak,
    absences: ctx.absences,
  });

  return {
    todayKey,
    live: liveStatus(openEntries, asOf),
    day,
    violations: checkDay(day, ctx.rulesFor(todayKey), ctx.holidays),
  };
}

/** Count of ArbZG violations in the user's current month (dashboard badge). */
export async function getMonthViolationCount(
  userId: string,
  asOf: Date,
): Promise<number> {
  const { from, to } = monthRangeOf(berlinDayKey(asOf));
  const { start } = berlinDayRange(from);
  const { end } = berlinDayRange(to);
  const [schedules, entries, ctx] = await Promise.all([
    loadSchedules(userId),
    loadEntries(userId, start, end),
    loadRuleContext(userId, from, to),
  ]);
  const period = summarizePeriod(from, to, entries, schedules, {
    asOf,
    holidays: ctx.holidays,
    autoBreak: ctx.autoBreak,
    absences: ctx.absences,
  });
  // Shift-based: load a day of margin so a shift that began the previous
  // evening is complete and the first rest gap is measured against something.
  const marginEntries = await loadEntries(userId, addDays(start, -1), end);
  return checkPeriod(period, ctx.rulesFor, ctx.holidays, {
    entries: marginEntries,
    calcOpts: {
      asOf,
      holidays: ctx.holidays,
      autoBreak: ctx.autoBreak,
      absences: ctx.absences,
    },
  }).length;
}

export interface TimesheetResult {
  view: TimesheetView;
  /** Day key the period is anchored on (within the period). */
  anchorKey: string;
  range: { from: string; to: string };
  period: PeriodSummary;
  /** ArbZG violations across the period (warnings unless the profile blocks). */
  violations: Violation[];
  /** Anchor keys for navigating to the previous/next period. */
  prevAnchor: string;
  nextAnchor: string;
}

function rangeFor(view: TimesheetView, anchorKey: string): { from: string; to: string } {
  if (view === "day") return { from: anchorKey, to: anchorKey };
  if (view === "week") return weekRangeOf(anchorKey);
  return monthRangeOf(anchorKey);
}

function shiftAnchor(view: TimesheetView, anchorKey: string, dir: -1 | 1): string {
  const [y, m, d] = parseDayKey(anchorKey);
  if (view === "day") {
    const t = new Date(Date.UTC(y, m - 1, d + dir));
    return iso(t);
  }
  if (view === "week") {
    const t = new Date(Date.UTC(y, m - 1, d + 7 * dir));
    return iso(t);
  }
  // month: keep the day-of-month at 1 to stay inside the target month.
  const t = new Date(Date.UTC(y, m - 1 + dir, 1));
  return iso(t);
}

function iso(t: Date): string {
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(
    t.getUTCDate(),
  ).padStart(2, "0")}`;
}

/** Day-by-day summary over [fromKey, toKey]; no violation checks, no navigation. */
export async function getPeriodSummary(
  userId: string,
  fromKey: string,
  toKey: string,
  asOf: Date,
): Promise<PeriodSummary> {
  const [schedules, entries, ctx] = await Promise.all([
    loadSchedules(userId),
    loadEntries(userId, berlinDayRange(fromKey).start, berlinDayRange(toKey).end),
    loadRuleContext(userId, fromKey, toKey),
  ]);
  return summarizePeriod(fromKey, toKey, entries, schedules, {
    asOf,
    holidays: ctx.holidays,
    autoBreak: ctx.autoBreak,
    absences: ctx.absences,
  });
}

/** A timesheet for the chosen view/anchor, with prev/next navigation anchors. */
export async function getTimesheet(
  userId: string,
  view: TimesheetView,
  anchorKey: string,
  asOf: Date,
): Promise<TimesheetResult> {
  const range = rangeFor(view, anchorKey);
  const { start } = berlinDayRange(range.from);
  const { end } = berlinDayRange(range.to);

  const [schedules, entries, marginEntries, ctx] = await Promise.all([
    loadSchedules(userId),
    loadEntries(userId, start, end),
    // One day earlier, so a shift starting the previous evening is whole and
    // the period's first rest gap is measured against a real predecessor.
    loadEntries(userId, addDays(start, -1), end),
    loadRuleContext(userId, range.from, range.to),
  ]);

  const period = summarizePeriod(range.from, range.to, entries, schedules, {
    asOf,
    holidays: ctx.holidays,
    autoBreak: ctx.autoBreak,
    absences: ctx.absences,
  });

  return {
    view,
    anchorKey,
    range,
    period,
    violations: checkPeriod(period, ctx.rulesFor, ctx.holidays, {
      entries: marginEntries,
      calcOpts: {
        asOf,
        holidays: ctx.holidays,
        autoBreak: ctx.autoBreak,
        absences: ctx.absences,
      },
    }),
    prevAnchor: shiftAnchor(view, anchorKey, -1),
    nextAnchor: shiftAnchor(view, anchorKey, 1),
  };
}

/**
 * A period and its ArbZG findings, rated exactly like the person's own
 * timesheet, for the statistics, so the admin's figures can never differ from
 * what the employee and the exports show.
 */
export async function getPeriodReport(
  userId: string,
  fromKey: string,
  toKey: string,
  asOf: Date,
): Promise<{ period: PeriodSummary; violations: Violation[] }> {
  const { start } = berlinDayRange(fromKey);
  const { end } = berlinDayRange(toKey);
  const [schedules, entries, marginEntries, ctx] = await Promise.all([
    loadSchedules(userId),
    loadEntries(userId, start, end),
    loadEntries(userId, addDays(start, -1), end),
    loadRuleContext(userId, fromKey, toKey),
  ]);
  const calcOpts = { asOf, holidays: ctx.holidays, autoBreak: ctx.autoBreak, absences: ctx.absences };
  const period = summarizePeriod(fromKey, toKey, entries, schedules, calcOpts);
  return {
    period,
    violations: checkPeriod(period, ctx.rulesFor, ctx.holidays, { entries: marginEntries, calcOpts }),
  };
}
