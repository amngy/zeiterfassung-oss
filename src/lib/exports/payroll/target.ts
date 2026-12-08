// What a payroll program has to provide (#20). Adding a program means adding one
// module that implements PayrollTarget, tests for it, and one line in
// registry.ts. No other code switches on target ids: what differs per program is
// answered by the target itself.

import type { AbsenceKind } from "@/lib/time/types";
import type { AbsenceDay, PayrollMonth } from "./model";
import type { PayrollFileTargetId, PayrollExportSettings } from "./settings";
import type { ValidationProfile } from "./validate";

export interface PayrollFile {
  filename: string;
  contentType: string;
  bytes: Uint8Array;
}

/** Thrown by a target's render when it is given something it must not write. */
export class PayrollRenderError extends Error {}

/** Which parts of the settings a target uses, for the settings screen. */
export interface PayrollTargetFields {
  /** Berater- and Mandantennummer, betriebliche Personalnummer. */
  datevAccount: boolean;
  /** "[Entfernen]" option of LODAS. */
  lodasRemoveExisting: boolean;
  /** Preset, columns, delimiter, header, encoding, Firmennummer. */
  csvFormat: boolean;
  /** Lohnart per absence kind. */
  absenceWageType: boolean;
  /** Hours or days as the value of an absence row. */
  absenceUnit: boolean;
  /** Ausfallschlüssel of Lohn und Gehalt. */
  lugKey: boolean;
  /** as_kal value of LODAS. */
  lodasKey: boolean;
  /** Lohnart of worked hours and overtime payout. */
  wageTypes: boolean;
  /** "digits": Lohnart 1 to 9999. "alnum": up to 10 letters or digits. */
  wageTypeFormat: "digits" | "alnum";
}

export interface PayrollTarget {
  id: PayrollFileTargetId;
  /** German name shown in the UI. */
  label: string;
  /** One German sentence about what the file is. */
  description: string;
  /** Points of the format that were not verified against a real import (German). */
  notes: string[];
  fields: PayrollTargetFields;
  /** The file names a calendar day of an absence (both DATEV programs need every day of a sickness). */
  carriesAbsenceDays: boolean;
  /** The rules the settings are checked with for this target. */
  validation: ValidationProfile;
  /** German problems with the settings for this target (empty = usable). */
  requirements(settings: PayrollExportSettings): string[];
  /** Why this Personalnummer (null: none) cannot go into the file, or null. */
  personnelNumberProblem(personnelNumber: string | null, settings: PayrollExportSettings): string | null;
  /** What is missing for an absence kind that occurs in the month, or null. */
  absenceMappingProblem(kind: AbsenceKind, settings: PayrollExportSettings): string | null;
  /** Why this day of an absence cannot be written, or null. */
  absenceDayProblem?(day: AbsenceDay): string | null;
  /** The file needs a Lohnart for worked hours and the overtime payout. */
  requiresWageTypes: boolean;
  /** Pure: the same month and settings always give the same bytes. */
  render(month: PayrollMonth, settings: PayrollExportSettings): PayrollFile;
  /** Static files offered separately (e.g. the INI of Lohn und Gehalt). */
  extraFiles?(settings: PayrollExportSettings): PayrollFile[];
}

// ── helpers shared by the targets ────────────────────────────────────────────

/** Decimal hours or days with a German decimal comma and two decimals: 7.5 → "7,50". */
export function decimalComma(value: number): string {
  if (!Number.isFinite(value) || value < 0) throw new PayrollRenderError(`Ungültiger Wert: ${value}`);
  return value.toFixed(2).replace(".", ",");
}

/** Write `value` only if it matches `pattern`; otherwise refuse the whole file. */
export function checked(value: string, pattern: RegExp, what: string): string {
  if (!pattern.test(value)) throw new PayrollRenderError(`${what} enthält nicht erlaubte Zeichen und wird nicht exportiert.`);
  return value;
}

/** "YYYY-MM" → "MM/JJJJ". */
export function monthSlash(monthKey: string): string {
  checked(monthKey, /^\d{4}-(0[1-9]|1[0-2])$/, "Der Monat");
  return `${monthKey.slice(5)}/${monthKey.slice(0, 4)}`;
}

/** Ordinary name part of an export file name. */
export function fileStem(month: PayrollMonth, targetId: string): string {
  return `Lohnexport_${month.companyName}_${month.monthKey}_${targetId}`;
}
