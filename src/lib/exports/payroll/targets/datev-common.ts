// What the two DATEV targets (LODAS, Lohn und Gehalt) have in common.

import type { PayrollEmployee } from "../model";
import type { PayrollExportSettings } from "../settings";
import { PayrollRenderError, checked } from "../target";
import { datevPersonnelNumberProblem, validatePayrollSettings, type ValidationProfile } from "../validate";

export const DATEV_PROFILE: ValidationProfile = { wageTypes: "digits", datevAccount: true };

export const DATEV_WAGE_TYPE = /^[1-9][0-9]{0,3}$/;
export const DATEV_KEY = /^[A-Za-z0-9]{1,2}$/;

export function datevPersonnelNumber(pnr: string | null, settings: PayrollExportSettings): string | null {
  if (pnr === null) return "Es ist keine Personalnummer hinterlegt.";
  return datevPersonnelNumberProblem(pnr, settings.datev.companyPersonnelNumbers);
}

/** The Personalnummer for a file, checked once more at render time. */
export function pnrForFile(e: PayrollEmployee, settings: PayrollExportSettings): string {
  const problem = datevPersonnelNumber(e.personnelNumber, settings);
  if (problem || e.personnelNumber === null) throw new PayrollRenderError(`${e.name}: ${problem}`);
  return e.personnelNumber;
}

/** Stop rendering unless the settings are valid for DATEV. */
export function assertDatevSettings(settings: PayrollExportSettings): void {
  const problems = validatePayrollSettings(settings, DATEV_PROFILE);
  if (problems.length > 0) throw new PayrollRenderError(problems.join(" "));
}

export function wageTypeForFile(value: string, what: string): string {
  return checked(value, DATEV_WAGE_TYPE, `Die Lohnart (${what})`);
}

export function keyForFile(value: string, what: string): string {
  return checked(value, DATEV_KEY, what);
}
