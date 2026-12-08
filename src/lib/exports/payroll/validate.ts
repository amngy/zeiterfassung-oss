// Validation of the payroll export settings and of the values that end up in
// an export file. One pure function serves the settings action AND runs again
// before a file is rendered: a value is rejected with a message, never cleaned
// up silently. Every character that can reach a file is checked against an
// allow-list here, because the files are delimiter-separated and a stray `;`,
// quote or line break would shift fields in the payroll program.

import { ABSENCE_KINDS, ABSENCE_LABEL } from "@/lib/time/absence-kinds";
import {
  ABSENCE_EXPORT_MODES,
  CSV_COLUMNS,
  CSV_DELIMITERS,
  CSV_MAX_COLUMNS,
  CSV_REQUIRED_COLUMNS,
  PAYROLL_ENCODINGS,
  effectiveCsv,
  type PayrollExportSettings,
} from "./settings";

/** Which rules apply, decided by the target (so nothing here switches on target ids). */
export interface ValidationProfile {
  /** "digits": Lohnart 1 to 9999 (DATEV). "alnum": up to 10 letters or digits. */
  wageTypes: "digits" | "alnum";
  /** Berater- and Mandantennummer are required. */
  datevAccount: boolean;
}

/** Profile for "no target chosen yet": only the shape of what has been typed is checked. */
export const LENIENT_PROFILE: ValidationProfile = { wageTypes: "alnum", datevAccount: false };

const DIGITS_WAGE_TYPE = /^[1-9][0-9]{0,3}$/;
const ALNUM_WAGE_TYPE = /^[A-Za-z0-9]{1,10}$/;
const ABSENCE_KEY = /^[A-Za-z0-9]{1,2}$/;
const BERATER = /^[0-9]{4,7}$/;
const MANDANT = /^[0-9]{1,5}$/;
const COMPANY_NUMBER = /^[A-Za-z0-9]{0,20}$/;

/** The Personalnummer as stored: 1 to 20 letters or digits, nothing else. */
export const PERSONNEL_NUMBER = /^[A-Za-z0-9]{1,20}$/;
/** DATEV's numeric Personalnummer: 1 to 99999, no leading zero. */
export const DATEV_PERSONNEL_NUMBER = /^[1-9][0-9]{0,4}$/;

export const PERSONNEL_NUMBER_MESSAGE = "Die Personalnummer darf nur aus 1 bis 20 Buchstaben (A–Z) und Ziffern bestehen.";

/** Reason a Personalnummer cannot be stored, or null. Input is checked as given, not trimmed. */
export function personnelNumberProblem(value: string): string | null {
  return PERSONNEL_NUMBER.test(value) ? null : PERSONNEL_NUMBER_MESSAGE;
}

/** Reason a Personalnummer cannot go into a DATEV file, or null. */
export function datevPersonnelNumberProblem(value: string, companyNumbers: boolean): string | null {
  if (companyNumbers) {
    return PERSONNEL_NUMBER.test(value) ? null : PERSONNEL_NUMBER_MESSAGE;
  }
  return DATEV_PERSONNEL_NUMBER.test(value)
    ? null
    : "DATEV erwartet eine Personalnummer von 1 bis 99999 ohne führende Null (oder in den Einstellungen die betriebliche Personalnummer verwenden).";
}

function wageTypeProblem(label: string, value: string, profile: ValidationProfile): string | null {
  if (value === "") return null;
  if (profile.wageTypes === "digits") {
    return DIGITS_WAGE_TYPE.test(value)
      ? null
      : `${label}: Die Lohnart muss eine Zahl von 1 bis 9999 sein (nur Ziffern, ohne führende Null).`;
  }
  return ALNUM_WAGE_TYPE.test(value)
    ? null
    : `${label}: Die Lohnart darf nur aus 1 bis 10 Buchstaben (A–Z) und Ziffern bestehen.`;
}

/**
 * All reasons the settings cannot be used as they are, in German, empty when
 * they are fine. Values must already have the right types (see
 * parsePayrollSettingsInput); this checks what they may contain.
 */
export function validatePayrollSettings(s: PayrollExportSettings, profile: ValidationProfile): string[] {
  const out: string[] = [];
  const push = (m: string | null) => {
    if (m) out.push(m);
  };

  // DATEV account
  if (s.datev.beraterNr === "") {
    if (profile.datevAccount) out.push("Die Beraternummer fehlt.");
  } else if (!BERATER.test(s.datev.beraterNr)) {
    out.push("Die Beraternummer muss aus 4 bis 7 Ziffern bestehen.");
  }
  if (s.datev.mandantenNr === "") {
    if (profile.datevAccount) out.push("Die Mandantennummer fehlt.");
  } else if (!MANDANT.test(s.datev.mandantenNr)) {
    out.push("Die Mandantennummer muss aus 1 bis 5 Ziffern bestehen.");
  }

  // Lohnarten
  push(wageTypeProblem("Arbeitsstunden", s.wageTypes.worked, profile));
  push(wageTypeProblem("Überstundenauszahlung", s.wageTypes.overtimePayout, profile));

  // Abwesenheitsarten
  for (const kind of ABSENCE_KINDS) {
    const a = s.absences[kind];
    const label = ABSENCE_LABEL[kind];
    if (!(ABSENCE_EXPORT_MODES as readonly string[]).includes(a.mode)) out.push(`${label}: Ungültige Behandlung.`);
    if (a.unit !== "hours" && a.unit !== "days") out.push(`${label}: Ungültige Einheit.`);
    push(wageTypeProblem(label, a.wageType, profile));
    if (a.lugKey !== "" && !ABSENCE_KEY.test(a.lugKey)) {
      out.push(`${label}: Der Ausfallschlüssel (Lohn und Gehalt) darf nur aus 1 bis 2 Buchstaben (A–Z) und Ziffern bestehen.`);
    }
    if (a.lodasKey !== "" && !ABSENCE_KEY.test(a.lodasKey)) {
      out.push(`${label}: Der Schlüssel (LODAS) darf nur aus 1 bis 2 Buchstaben (A–Z) und Ziffern bestehen.`);
    }
  }

  // Lohnarten-CSV
  const csv = effectiveCsv(s.csv);
  if (!COMPANY_NUMBER.test(csv.companyNumber)) {
    out.push("Die Firmennummer darf nur aus bis zu 20 Buchstaben (A–Z) und Ziffern bestehen.");
  }
  if (!(CSV_DELIMITERS as readonly string[]).includes(csv.delimiter)) out.push("Ungültiges Trennzeichen.");
  if (!(PAYROLL_ENCODINGS as readonly string[]).includes(csv.encoding)) out.push("Ungültige Zeichenkodierung.");
  if (csv.columns.length > CSV_MAX_COLUMNS) out.push(`Höchstens ${CSV_MAX_COLUMNS} Spalten sind möglich.`);
  if (csv.columns.some((c) => !(CSV_COLUMNS as readonly string[]).includes(c))) out.push("Ungültige Spalte.");
  if (CSV_REQUIRED_COLUMNS.some((c) => !csv.columns.includes(c))) {
    out.push("Die Spalten Personalnummer, Lohnart und Wert müssen enthalten sein.");
  }
  return out;
}
