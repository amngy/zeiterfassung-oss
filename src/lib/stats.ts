// Statistics aggregation for the admin dashboard. Every figure comes from
// getPeriodReport — the same calculation each employee sees on their own
// timesheet and the payroll exports use (Pausenautomatik, exemptions,
// date-effective rules, shift-based checks) — so the numbers cannot diverge.

import { prisma } from "@/lib/db";
import { getPeriodReport, getPeriodSummary } from "@/lib/timesheet";
import { berlinDayKey, eachDayKey, isoWeeksOfYear, type ViolationCode } from "@/lib/time";
import { trendStartKey, weeklyTrendPoints, type TrendPoint, type TrendWeek } from "@/lib/time/trends";

export interface EmployeeStat {
  userId: string;
  name: string;
  workedMs: number;
  presenceMs: number;
  breakMs: number;
  /** Contracted hours across the whole range (Soll). */
  expectedMs: number;
  /** Paid time credited for approved absences in the range. */
  absenceMs: number;
  /** Running balance as of today (worked + absence − expected, to-date only). */
  balanceMs: number;
  /** Average worked time per day that has any recorded work. */
  avgDailyWorkedMs: number;
  /** Days in the range with recorded work. */
  daysWithWork: number;
  violations: number;
  byCode: Partial<Record<ViolationCode, number>>;
  hasOpenAnomaly: boolean;
}

export interface StatsResult {
  range: { from: string; to: string };
  employees: EmployeeStat[];
  totals: {
    workedMs: number;
    expectedMs: number;
    absenceMs: number;
    balanceMs: number;
    breakMs: number;
    violations: number;
    openAnomalies: number;
    headcount: number;
  };
  /** Worked hours summed across all employees, for every day of the range. */
  perDay: { dayKey: string; workedHours: number }[];
}

const HOUR_MS = 3_600_000;

/** Active people whose time is recorded and rated (the statistics population). */
export async function statsPeople(): Promise<{ id: string; name: string }[]> {
  return prisma.user.findMany({
    where: { active: true, exemptFromTimeRecording: false },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
}

/**
 * Worked/expected/overtime/break figures and rule findings for every active,
 * recorded employee over [fromKey, toKey], plus totals and a per-day series.
 */
export async function getStatistics(
  fromKey: string,
  toKey: string,
  asOf: Date,
): Promise<StatsResult> {
  const users = await statsPeople();
  const perDayWorked = new Map<string, number>(eachDayKey(fromKey, toKey).map((d) => [d, 0]));
  const employees: EmployeeStat[] = [];

  for (const u of users) {
    const { period, violations } = await getPeriodReport(u.id, fromKey, toKey, asOf);
    const byCode: Partial<Record<ViolationCode, number>> = {};
    for (const v of violations) byCode[v.code] = (byCode[v.code] ?? 0) + 1;

    let daysWithWork = 0;
    for (const d of period.days) {
      if (d.workedMs > 0) {
        daysWithWork += 1;
        perDayWorked.set(d.date, (perDayWorked.get(d.date) ?? 0) + d.workedMs);
      }
    }

    employees.push({
      userId: u.id,
      name: u.name,
      workedMs: period.workedMs,
      presenceMs: period.presenceMs,
      breakMs: period.breakMs,
      expectedMs: period.expectedMs,
      absenceMs: period.absenceMs,
      balanceMs: period.balanceMs,
      avgDailyWorkedMs: daysWithWork > 0 ? period.workedMs / daysWithWork : 0,
      daysWithWork,
      violations: violations.length,
      byCode,
      hasOpenAnomaly: period.hasOpenAnomaly,
    });
  }

  const totals = employees.reduce(
    (acc, e) => {
      acc.workedMs += e.workedMs;
      acc.expectedMs += e.expectedMs;
      acc.absenceMs += e.absenceMs;
      acc.balanceMs += e.balanceMs;
      acc.breakMs += e.breakMs;
      acc.violations += e.violations;
      if (e.hasOpenAnomaly) acc.openAnomalies += 1;
      return acc;
    },
    { workedMs: 0, expectedMs: 0, absenceMs: 0, balanceMs: 0, breakMs: 0, violations: 0, openAnomalies: 0 },
  );

  // Every day of the range, so a weekend is a visible dip and not a line drawn
  // straight across it.
  const perDay = [...perDayWorked.entries()].map(([dayKey, ms]) => ({
    dayKey,
    workedHours: Math.round((ms / HOUR_MS) * 100) / 100,
  }));

  return {
    range: { from: fromKey, to: toKey },
    employees,
    totals: { ...totals, headcount: employees.length },
    perDay,
  };
}

// ── Weekly trends per person (Auswertungen → Verlauf je Person) ──────────────

export { MAX_TREND_PEOPLE } from "@/lib/stats-shared";
export type { AbsenceSplit, TrendPoint, TrendWeek } from "@/lib/time/trends";

export interface TrendSeries {
  userId: string;
  name: string;
  /** Aligned with `weeks`; null for weeks that have not begun or lie before the person's start. */
  points: (TrendPoint | null)[];
}

/**
 * Week-by-week figures for the given people over the ISO weeks of `year`,
 * rated exactly like their own timesheets (getPeriodSummary), each counted
 * from that person's start (trendStartKey).
 */
export async function getWeeklyTrends(
  people: { id: string; name: string }[],
  year: number,
  asOf: Date,
): Promise<{ weeks: TrendWeek[]; series: TrendSeries[] }> {
  const weeks = isoWeeksOfYear(year);
  const todayKey = berlinDayKey(asOf);
  const fromKey = weeks[0]!.from;
  const toKey = weeks[weeks.length - 1]!.to;
  const series = await Promise.all(
    people.map(async (p): Promise<TrendSeries> => {
      const [user, first] = await Promise.all([
        prisma.user.findUnique({ where: { id: p.id }, select: { employmentStart: true, overtimeAccountFrom: true } }),
        prisma.timeEntry.findFirst({
          where: { userId: p.id, status: "ACTIVE" },
          orderBy: { start: "asc" },
          select: { start: true },
        }),
      ]);
      // @db.Date columns arrive as UTC midnight; entries are instants (Berlin day).
      const startKey = trendStartKey({
        employmentStartKey: user?.employmentStart ? user.employmentStart.toISOString().slice(0, 10) : null,
        overtimeAccountFromKey: user?.overtimeAccountFrom ? user.overtimeAccountFrom.toISOString().slice(0, 10) : null,
        firstEntryKey: first ? berlinDayKey(first.start) : null,
      });
      if (!startKey) return { userId: p.id, name: p.name, points: weeks.map(() => null) };
      const period = await getPeriodSummary(p.id, fromKey, toKey, asOf);
      return { userId: p.id, name: p.name, points: weeklyTrendPoints(weeks, period.days, todayKey, startKey) };
    }),
  );
  return { weeks, series };
}
