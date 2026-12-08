// The neutral payroll month (#20): everything a payroll program may want to
// know about one company and one month, independent of any program. The
// builder (build.ts) makes it once; each target renders it into a file.

import type { AbsenceKind } from "@/lib/time/types";

/** One calendar day of an absence, as the payroll programs want it. */
export interface AbsenceDay {
  dayKey: string;
  kind: AbsenceKind;
  /** Printed (credited or covered) hours of the day; 0 on a non-working calendar day. */
  hours: number;
  /**
   * Share of the day's Soll the absence covers, two decimals: 1 or 0.5 for whole
   * and half days, anything between for hourly absences and part-worked sick
   * days. 0 on a non-working calendar day. (The spec had 0 | 0.5 | 1; hourly
   * absences need the values in between.)
   */
  dayFraction: number;
  /** The day has a Soll (a contracted day that is no holiday). */
  workingDay: boolean;
}

/** A reason the export must not be produced, in German. */
export interface PayrollProblem {
  message: string;
  /** The employee it is about; null for the month or the settings. */
  userId: string | null;
}

export interface PayrollEmployee {
  userId: string;
  name: string;
  personnelNumber: string | null;
  paidHourly: boolean;
  /** Printed hours incl. the hours of "asWorked" absences. Exported only if paidHourly. */
  workedHours: number;
  /** Net PAYOUT bookings of the month as a positive number of hours. */
  overtimePayoutHours: number;
  /** Kinds in "export" mode, one entry per calendar day (see the builder). */
  absenceDays: AbsenceDay[];
  /** Per kind: days = sum of the day fractions on working days, hours = sum of the hours. */
  absenceTotals: { kind: AbsenceKind; days: number; hours: number }[];
  /** Blocking problems of this employee. */
  problems: PayrollProblem[];
  /** Hints that do not block the export (something is not exported and needs manual handling). */
  notices: PayrollProblem[];
}

export interface PayrollMonth {
  /** "YYYY-MM" */
  monthKey: string;
  companyName: string;
  /** Berlin time "TT.MM.JJJJ HH:MM" the model was built; goes into notes in the file. */
  generatedAt: string;
  employees: PayrollEmployee[];
  /** Every blocking problem: month-level ones and all of the employees'. */
  problems: PayrollProblem[];
  /** Non-blocking notices: month-level ones and all of the employees'. */
  notices: PayrollProblem[];
}

/** True when something of the employee would be written to a file (hourly work, payout, absences). */
export function hasPayrollContent(e: PayrollEmployee): boolean {
  return (e.paidHourly && e.workedHours > 0) || e.overtimePayoutHours > 0 || e.absenceTotals.length > 0;
}
