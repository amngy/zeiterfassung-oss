// Database side of the payroll export (#20): reads the people, their timesheet
// of the month (the same calculation the monthly CSV/PDF print), closings,
// pending requests and overtime bookings, and hands the printed figures to the
// pure builder.

import { prisma } from "@/lib/db";
import { getAppSettings, type AppSettings } from "@/lib/settings";
import { getTimesheet } from "@/lib/timesheet";
import { holidayMapForRange, resolveRegion } from "@/lib/holidays";
import {
  berlinDayKey,
  expectedHoursForDate,
  formatClock,
  monthRangeOf,
  type HolidayEffect,
  type ScheduleInput,
} from "@/lib/time";
import { displayHours } from "../report";
import { buildPayrollMonth, isEmployedInRange, type PayrollEmployeeInput } from "./build";
import type { PayrollMonth } from "./model";
import { getPayrollTarget } from "./registry";

/** An expected, user-facing problem (turned into a message). */
export class PayrollExportError extends Error {}

const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;
const HOUR_MS = 3_600_000;

/** Is this "YYYY-MM"? */
export function isMonthKey(value: string): boolean {
  return MONTH_KEY.test(value);
}

const dateKey = (d: Date) => d.toISOString().slice(0, 10);
const monthDate = (monthKey: string) => new Date(`${monthKey}-01T00:00:00Z`);

/** "TT.MM.JJJJ HH:MM" in Berlin time. */
function stamp(asOf: Date): string {
  const [y, m, d] = berlinDayKey(asOf).split("-");
  return `${d}.${m}.${y} ${formatClock(asOf)}`;
}

async function loadEmployeeInputs(
  monthKey: string,
  settings: AppSettings,
  asOf: Date,
): Promise<PayrollEmployeeInput[]> {
  const { from, to } = monthRangeOf(`${monthKey}-01`);
  const anchor = `${monthKey}-01`;

  // Everybody who could be included; the builder applies the same employment
  // rule again, so this only keeps the expensive timesheets to the needed few.
  const users = (
    await prisma.user.findMany({
      where: { excludeFromPayrollExport: false, anonymizedAt: null },
      select: {
        id: true, name: true, active: true, personnelNumber: true, paidHourly: true, bundesland: true,
        employmentStart: true, employmentEnd: true,
        schedules: { orderBy: { effectiveFrom: "asc" } },
      },
    })
  ).filter((u) =>
    isEmployedInRange(u.employmentStart ? dateKey(u.employmentStart) : null, u.employmentEnd ? dateKey(u.employmentEnd) : null, from, to),
  );
  const ids = users.map((u) => u.id);

  const [closings, pending, bookings] = await Promise.all([
    prisma.monthClosing.findMany({ where: { userId: { in: ids }, month: monthDate(monthKey) }, select: { userId: true } }),
    prisma.absence.findMany({
      where: {
        userId: { in: ids },
        status: "PENDING",
        startDate: { lte: new Date(`${to}T00:00:00.000Z`) },
        endDate: { gte: new Date(`${from}T00:00:00.000Z`) },
      },
      select: { userId: true, type: true, startDate: true, endDate: true },
    }),
    prisma.overtimeBooking.findMany({
      where: {
        userId: { in: ids },
        kind: "PAYOUT",
        day: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T00:00:00.000Z`) },
      },
      select: { userId: true, kind: true, day: true, minutes: true },
    }),
  ]);
  const closed = new Set(closings.map((c) => c.userId));

  const holidayCache = new Map<string, Map<string, HolidayEffect>>();
  async function holidaysFor(region: string): Promise<Map<string, HolidayEffect>> {
    let map = holidayCache.get(region);
    if (!map) {
      map = await holidayMapForRange(region, from, to);
      holidayCache.set(region, map);
    }
    return map;
  }

  const inputs: PayrollEmployeeInput[] = [];
  for (const u of users) {
    const schedules: ScheduleInput[] = u.schedules.map((s) => ({
      effectiveFrom: s.effectiveFrom,
      hours: { mon: s.hoursMon, tue: s.hoursTue, wed: s.hoursWed, thu: s.hoursThu, fri: s.hoursFri, sat: s.hoursSat, sun: s.hoursSun },
    }));
    const holidays = await holidaysFor(resolveRegion(u.bundesland, settings));
    const timesheet = await getTimesheet(u.id, "month", anchor, asOf);
    inputs.push({
      userId: u.id,
      name: u.name,
      personnelNumber: u.personnelNumber,
      paidHourly: u.paidHourly,
      excludeFromPayrollExport: false,
      active: u.active,
      employmentStart: u.employmentStart ? dateKey(u.employmentStart) : null,
      employmentEnd: u.employmentEnd ? dateKey(u.employmentEnd) : null,
      closed: closed.has(u.id),
      pendingAbsences: pending
        .filter((p) => p.userId === u.id)
        .map((p) => ({ kind: p.type, fromKey: dateKey(p.startDate), toKey: dateKey(p.endDate) })),
      days: timesheet.period.days.map((d) => ({
        dayKey: d.date,
        workedHours: displayHours(d.workedMs),
        creditedHours: displayHours(d.absenceMs),
        sollHours: displayHours(expectedHoursForDate(schedules, d.date, holidays) * HOUR_MS),
        absence: d.absence,
        hasOpenAnomaly: d.hasOpenAnomaly,
      })),
      overtimeBookings: bookings
        .filter((b) => b.userId === u.id)
        .map((b) => ({ kind: b.kind, dayKey: dateKey(b.day), minutes: b.minutes })),
    });
  }
  return inputs;
}

/** The payroll month with its blocking problems (also for a month that cannot be exported yet). */
export async function loadPayrollMonth(monthKey: string, asOf: Date = new Date()): Promise<PayrollMonth> {
  if (!isMonthKey(monthKey)) throw new PayrollExportError("Ungültiger Monat.");
  const settings = await getAppSettings();
  return buildPayrollMonth({
    monthKey,
    companyName: settings.companyName,
    generatedAt: stamp(asOf),
    todayKey: berlinDayKey(asOf),
    settings: settings.payrollExport,
    target: getPayrollTarget(settings.payrollExport.target),
    employees: await loadEmployeeInputs(monthKey, settings, asOf),
  });
}

export interface LastPayrollExport {
  at: Date;
  /** Name of the admin; null when the account has been anonymised or removed. */
  byName: string | null;
  target: string | null;
  employees: number | null;
  sha256: string | null;
}

export interface PayrollPreview {
  month: PayrollMonth;
  /** The chosen target's id and name; null when none is set up. */
  target: { id: string; label: string } | null;
  /** The most recent export of this month, if any. */
  lastExport: LastPayrollExport | null;
  /** A closing of this month was made after that export, so the file may be out of date. */
  closedSinceExport: boolean;
}

/** What the preview page shows for one month. */
export async function loadPayrollPreview(monthKey: string, asOf: Date = new Date()): Promise<PayrollPreview> {
  const [month, settings] = await Promise.all([loadPayrollMonth(monthKey, asOf), getAppSettings()]);
  const target = getPayrollTarget(settings.payrollExport.target);

  const last = await prisma.auditLog.findFirst({
    where: { action: "payroll.export", targetType: "PayrollExport", targetId: monthKey },
    orderBy: { createdAt: "desc" },
  });
  let lastExport: LastPayrollExport | null = null;
  let closedSinceExport = false;
  if (last) {
    const by = last.actorUserId
      ? await prisma.user.findUnique({ where: { id: last.actorUserId }, select: { name: true } })
      : null;
    const v = (last.newValue ?? {}) as Record<string, unknown>;
    lastExport = {
      at: last.createdAt,
      byName: by?.name ?? null,
      target: typeof v.target === "string" ? v.target : null,
      employees: typeof v.employees === "number" ? v.employees : null,
      sha256: typeof v.sha256 === "string" ? v.sha256 : null,
    };
    closedSinceExport =
      (await prisma.monthClosing.count({ where: { month: monthDate(monthKey), closedAt: { gt: last.createdAt } } })) > 0;
  }
  return { month, target: target ? { id: target.id, label: target.label } : null, lastExport, closedSinceExport };
}
