// Builds the neutral payroll month (#20) from per-day figures. Pure: the loader
// (loader.ts) reads the database, runs the existing timesheet calculation and
// hands the printed figures in, so what is exported equals what the monthly CSV
// and PDF print, and nothing about time calculation is re-derived here.

import { ABSENCE_KINDS, ABSENCE_LABEL, ABSENCE_TREATMENT } from "@/lib/time/absence-kinds";
import { monthRangeOf } from "@/lib/time/tz";
import type { AbsenceEffect, AbsenceKind } from "@/lib/time/types";
import type { AbsenceDay, PayrollEmployee, PayrollMonth, PayrollProblem } from "./model";
import { hasPayrollContent } from "./model";
import type { PayrollExportSettings } from "./settings";
import type { PayrollTarget } from "./target";

/**
 * Kinds where every calendar day of the spell is reported, weekends and
 * holidays included (Lohn und Gehalt wants every day of a sickness; the unpaid
 * and suspended kinds bind the pay to calendar days).
 */
export const CALENDAR_DAY_KINDS: readonly AbsenceKind[] = [
  "SICK",
  "CHILD_SICK",
  "UNPAID_LEAVE",
  "PARENTAL_LEAVE",
  "MATERNITY_PROTECTION",
  "CARE_LEAVE",
];

/** One calendar day of one employee, in the hours the monthly report prints. */
export interface PayrollDayInput {
  dayKey: string;
  /** Printed Ist of the day. */
  workedHours: number;
  /** Printed hours credited because of the covering absence (DaySummary.absenceMs). */
  creditedHours: number;
  /** Printed Soll of the day before any absence (after the holiday effect). */
  sollHours: number;
  /** The approved absence covering the day (DaySummary.absence). */
  absence: AbsenceEffect | null;
  /** A forgotten clock-out: the day's time cannot be measured. */
  hasOpenAnomaly: boolean;
}

export interface PayrollEmployeeInput {
  userId: string;
  name: string;
  personnelNumber: string | null;
  paidHourly: boolean;
  excludeFromPayrollExport: boolean;
  /** An inactive account is included only when it has something to export. */
  active: boolean;
  /** Day keys, inclusive; null = no bound. */
  employmentStart: string | null;
  employmentEnd: string | null;
  /** The month is closed (Monatsabschluss) for this person. */
  closed: boolean;
  /** PENDING requests; any that overlaps the month blocks the export. */
  pendingAbsences: { kind: AbsenceKind; fromKey: string; toKey: string }[];
  /** Every calendar day of the month, in order. */
  days: PayrollDayInput[];
  /** The person's overtime bookings dated in the month (any kind; signed minutes). */
  overtimeBookings: { kind: string; dayKey: string; minutes: number }[];
}

export interface PayrollMonthInput {
  monthKey: string;
  companyName: string;
  /** Berlin time "TT.MM.JJJJ HH:MM". */
  generatedAt: string;
  /** Today's Berlin day key: a month that has not ended cannot be exported. */
  todayKey: string;
  settings: PayrollExportSettings;
  /** The chosen target; null = none set up. */
  target: PayrollTarget | null;
  employees: PayrollEmployeeInput[];
}

/** Round to two decimals, the precision all exports print. */
function round2(n: number): number {
  return Number((n + 1e-9).toFixed(2));
}

/** "2026-06-04" → "04.06.2026" */
function de(dayKey: string): string {
  const [y, m, d] = dayKey.split("-");
  return `${d}.${m}.${y}`;
}

/** Was the person employed on at least one day of [from, to]? */
export function isEmployedInRange(
  start: string | null,
  end: string | null,
  from: string,
  to: string,
): boolean {
  return (start === null || start <= to) && (end === null || end >= from);
}

/**
 * The hours an absence covers on a day. Where the timesheet credits the day
 * (paid kinds) that printed credit is used. Freizeitausgleich and the unpaid
 * kinds credit nothing, so for them it is the Soll the covered share of the day
 * would have had.
 */
function absenceHoursOf(day: PayrollDayInput, effect: AbsenceEffect): number {
  if (ABSENCE_TREATMENT[effect.kind] === "CREDIT") return day.creditedHours;
  if (effect.hoursMs && effect.hoursMs > 0) return Math.min(round2(effect.hoursMs / 3_600_000), day.sollHours);
  return round2(day.sollHours * effect.fraction);
}

function dayFractionOf(hours: number, sollHours: number): number {
  if (hours <= 0) return 0;
  if (sollHours <= 0) return 1;
  return Math.min(1, Math.max(0.01, round2(hours / sollHours)));
}

function buildEmployee(
  input: PayrollEmployeeInput,
  month: { monthKey: string; from: string; to: string },
  settings: PayrollExportSettings,
  target: PayrollTarget | null,
): PayrollEmployee {
  let worked = 0;
  const absenceDays: AbsenceDay[] = [];
  const anomalyDays: string[] = [];

  for (const day of input.days) {
    worked += day.workedHours;
    if (day.hasOpenAnomaly) anomalyDays.push(day.dayKey);
    const effect = day.absence;
    if (!effect) continue;
    const mode = settings.absences[effect.kind].mode;
    if (mode === "skip") continue;
    const hours = absenceHoursOf(day, effect);
    if (mode === "asWorked") {
      worked += hours;
      continue;
    }
    if (hours > 0) {
      absenceDays.push({
        dayKey: day.dayKey,
        kind: effect.kind,
        hours,
        dayFraction: dayFractionOf(hours, day.sollHours),
        workingDay: true,
      });
    } else if (CALENDAR_DAY_KINDS.includes(effect.kind)) {
      absenceDays.push({
        dayKey: day.dayKey,
        kind: effect.kind,
        hours: 0,
        dayFraction: 0,
        workingDay: day.sollHours > 0,
      });
    }
  }

  const absenceTotals = ABSENCE_KINDS.flatMap((kind) => {
    const days = absenceDays.filter((d) => d.kind === kind);
    if (days.length === 0) return [];
    return [
      {
        kind,
        days: round2(days.reduce((sum, d) => sum + d.dayFraction, 0)),
        hours: round2(days.reduce((sum, d) => sum + d.hours, 0)),
      },
    ];
  });

  // PAYOUT bookings are stored negative (they reduce the balance); a reversal is
  // a counter booking of the same kind with the opposite sign, so summing nets it.
  const payoutMinutes = -input.overtimeBookings
    .filter((b) => b.kind === "PAYOUT" && b.dayKey >= month.from && b.dayKey <= month.to)
    .reduce((sum, b) => sum + b.minutes, 0);

  const problems: PayrollProblem[] = [];
  const notices: PayrollProblem[] = [];
  const add = (message: string) => problems.push({ message: `${input.name}: ${message}`, userId: input.userId });

  // Not a blocker: nobody could ever clear it. Nothing is exported for it.
  if (payoutMinutes < 0) {
    notices.push({
      message: `${input.name}: Eine Überstundenauszahlung aus einem früheren Monat wurde in diesem Monat storniert. Das wird nicht exportiert und muss in der Lohnabrechnung von Hand berücksichtigt werden.`,
      userId: input.userId,
    });
  }

  const employee: PayrollEmployee = {
    userId: input.userId,
    name: input.name,
    personnelNumber: input.personnelNumber,
    paidHourly: input.paidHourly,
    workedHours: round2(worked),
    overtimePayoutHours: payoutMinutes > 0 ? round2(payoutMinutes / 60) : 0,
    absenceDays,
    absenceTotals,
    problems,
    notices,
  };

  if (!input.closed) add("Der Monat ist noch nicht abgeschlossen.");
  const pending = input.pendingAbsences.filter((p) => p.fromKey <= month.to && p.toKey >= month.from);
  for (const p of pending) {
    add(`Ein Antrag (${ABSENCE_LABEL[p.kind]}, ${de(p.fromKey)} bis ${de(p.toKey)}) ist noch nicht entschieden.`);
  }
  if (anomalyDays.length > 0) {
    add(`Offener oder zu langer Eintrag am ${anomalyDays.map(de).join(", ")}. Bitte korrigieren.`);
  }

  if (target) {
    if (hasPayrollContent(employee)) {
      const pnr = target.personnelNumberProblem(input.personnelNumber, settings);
      if (pnr) add(input.personnelNumber === null ? "Es ist keine Personalnummer hinterlegt." : pnr);
    }
    if (target.requiresWageTypes) {
      if (employee.paidHourly && employee.workedHours > 0 && settings.wageTypes.worked === "") {
        add("Stundenlohn: Für Arbeitsstunden ist keine Lohnart hinterlegt.");
      }
      if (employee.overtimePayoutHours > 0 && settings.wageTypes.overtimePayout === "") {
        add("Es ist eine Überstundenauszahlung gebucht, aber keine Lohnart dafür hinterlegt.");
      }
    }
    if (target.absenceDayProblem) {
      for (const d of absenceDays) {
        const p = target.absenceDayProblem(d);
        if (p) add(`${ABSENCE_LABEL[d.kind]} am ${de(d.dayKey)}: ${p}`);
      }
    }
  }
  return employee;
}

/** Assemble the payroll month; see the module header and the spec for the rules. */
export function buildPayrollMonth(input: PayrollMonthInput): PayrollMonth {
  const { from, to } = monthRangeOf(`${input.monthKey}-01`);
  const { settings, target } = input;

  const employees = input.employees
    .filter((e) => !e.excludeFromPayrollExport && isEmployedInRange(e.employmentStart, e.employmentEnd, from, to))
    .sort((a, b) => a.name.localeCompare(b.name, "de") || a.userId.localeCompare(b.userId))
    .map((e) => ({ e, built: buildEmployee(e, { monthKey: input.monthKey, from, to }, settings, target) }))
    // A deactivated account only counts while it has something to export.
    .filter(({ e, built }) => e.active || hasPayrollContent(built))
    .map(({ built }) => built);

  const monthProblems: PayrollProblem[] = [];
  const add = (message: string) => monthProblems.push({ message, userId: null });

  if (!target) {
    add("Es ist kein Lohnexport eingerichtet (Lohnexport › Einstellungen).");
  } else {
    for (const m of target.requirements(settings)) add(m);
    // What actually occurs decides which mapping is needed: one message per kind.
    for (const kind of ABSENCE_KINDS) {
      if (settings.absences[kind].mode !== "export") continue;
      const who = employees.filter((e) => e.absenceTotals.some((t) => t.kind === kind));
      if (who.length === 0) continue;
      const missing = target.absenceMappingProblem(kind, settings);
      if (missing) add(`${ABSENCE_LABEL[kind]} kommt im Monat vor (${who.map((e) => e.name).join(", ")}): ${missing}`);
    }
  }
  if (input.monthKey >= input.todayKey.slice(0, 7)) {
    add("Der Monat ist noch nicht abgelaufen und kann noch nicht exportiert werden.");
  }

  return {
    monthKey: input.monthKey,
    companyName: input.companyName,
    generatedAt: input.generatedAt,
    employees,
    problems: [...monthProblems, ...employees.flatMap((e) => e.problems)],
    notices: employees.flatMap((e) => e.notices),
  };
}
