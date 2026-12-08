// Helpers for the payroll export tests: settings, days and employees in the
// shapes the builder and the targets take.

import { eachDayKey, monthRangeOf, weekdayOfKey } from "@/lib/time/tz";
import type { AbsenceEffect, AbsenceKind } from "@/lib/time/types";
import type { PayrollDayInput, PayrollEmployeeInput } from "./build";
import type { AbsenceDay, PayrollEmployee, PayrollMonth } from "./model";
import { defaultPayrollExport, type PayrollExportSettings } from "./settings";

/** Settings of a company on DATEV LODAS with Lohnarten for everything the tests use. */
export function settingsFor(
  target: PayrollExportSettings["target"],
  patch: (s: PayrollExportSettings) => void = () => {},
): PayrollExportSettings {
  const s = defaultPayrollExport();
  s.target = target;
  s.datev.beraterNr = "123456";
  s.datev.mandantenNr = "12345";
  s.wageTypes.worked = target === "csv" ? "L100" : "441";
  s.wageTypes.overtimePayout = target === "csv" ? "L200" : "442";
  const wage = target === "csv" ? ["L1", "L2", "L3", "L4", "L5", "L6", "L7", "L8", "L9", "L10"] : ["440", "441", "443", "444", "445", "446", "447", "448", "449", "450"];
  let i = 0;
  for (const kind of Object.keys(s.absences) as AbsenceKind[]) {
    s.absences[kind].wageType = wage[i++ % wage.length]!;
    s.absences[kind].lodasKey = String((i % 9) + 1);
  }
  patch(s);
  return s;
}

const HOURS = { mon: 8, tue: 8, wed: 8, thu: 8, fri: 8, sat: 0, sun: 0 } as const;

/** Every day of the month with a Soll by weekday; `patch` changes single days. */
export function monthDays(
  monthKey: string,
  patch: Record<string, Partial<PayrollDayInput>> = {},
  soll: Record<string, number> = HOURS,
): PayrollDayInput[] {
  const { from, to } = monthRangeOf(`${monthKey}-01`);
  return eachDayKey(from, to).map((dayKey) => ({
    dayKey,
    workedHours: 0,
    creditedHours: 0,
    sollHours: soll[weekdayOfKey(dayKey)] ?? 0,
    absence: null,
    hasOpenAnomaly: false,
    ...patch[dayKey],
  }));
}

/** A day covered by an absence; credited = the Soll share by default. */
export function absent(
  kind: AbsenceKind,
  extra: Partial<AbsenceEffect> = {},
  credited?: number,
): Partial<PayrollDayInput> {
  return { absence: { kind, fraction: 1, ...extra }, ...(credited !== undefined ? { creditedHours: credited } : {}) };
}

export function employeeInput(patch: Partial<PayrollEmployeeInput> = {}): PayrollEmployeeInput {
  return {
    userId: "u1",
    name: "Anna Becker",
    personnelNumber: "1001",
    paidHourly: false,
    excludeFromPayrollExport: false,
    active: true,
    employmentStart: null,
    employmentEnd: null,
    closed: true,
    pendingAbsences: [],
    days: monthDays("2026-01"),
    overtimeBookings: [],
    ...patch,
  };
}

export function absenceDay(patch: Partial<AbsenceDay> = {}): AbsenceDay {
  return { dayKey: "2026-01-02", kind: "VACATION", hours: 8, dayFraction: 1, workingDay: true, ...patch };
}

export function employee(patch: Partial<PayrollEmployee> = {}): PayrollEmployee {
  return {
    userId: "u1",
    name: "Anna Becker",
    personnelNumber: "1001",
    paidHourly: false,
    workedHours: 0,
    overtimePayoutHours: 0,
    absenceDays: [],
    absenceTotals: [],
    problems: [],
    notices: [],
    ...patch,
  };
}

export function payrollMonth(employees: PayrollEmployee[], monthKey = "2026-01"): PayrollMonth {
  return { monthKey, companyName: "Muster GmbH", generatedAt: "05.02.2026 09:30", employees, problems: [], notices: [] };
}

/** Bytes of a Windows-1252 or UTF-8 file as text. */
export function decode(bytes: Uint8Array, encoding: "windows-1252" | "utf-8" = "windows-1252"): string {
  return new TextDecoder(encoding, { ignoreBOM: false }).decode(bytes);
}
