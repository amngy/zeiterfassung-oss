// Settings of the payroll export (#20): types, defaults and reading a stored
// value back. Pure, so src/lib/settings.ts can build on it without a cycle.
// Validation lives in validate.ts.

import { ABSENCE_KINDS } from "@/lib/time/absence-kinds";
import type { AbsenceKind } from "@/lib/time/types";

export const PAYROLL_TARGET_IDS = ["datev-lodas", "datev-lug", "csv", "overview"] as const;
export type PayrollFileTargetId = (typeof PAYROLL_TARGET_IDS)[number];

export function isPayrollTargetId(value: string): value is PayrollFileTargetId {
  return (PAYROLL_TARGET_IDS as readonly string[]).includes(value);
}
/** "none" = payroll export not set up (the default). */
export type PayrollTargetId = "none" | PayrollFileTargetId;

/** What an absence kind does in the export. */
export type AbsenceExportMode = "export" | "asWorked" | "skip";
export const ABSENCE_EXPORT_MODES: readonly AbsenceExportMode[] = ["export", "asWorked", "skip"];

export const CSV_COLUMNS = [
  "personnelNumber",
  "year",
  "month",
  "monthStart",
  "monthEnd",
  "wageType",
  "value",
  "companyNumber",
  "empty",
] as const;
export type CsvColumn = (typeof CSV_COLUMNS)[number];

/** Columns a Lohnarten-CSV cannot do without. */
export const CSV_REQUIRED_COLUMNS: readonly CsvColumn[] = ["personnelNumber", "wageType", "value"];
export const CSV_MAX_COLUMNS = 20;

export const CSV_DELIMITERS = [";", ",", "\t"] as const;
export type CsvDelimiter = (typeof CSV_DELIMITERS)[number];

export const PAYROLL_ENCODINGS = ["windows-1252", "utf-8", "utf-8-bom"] as const;
export type PayrollEncoding = (typeof PAYROLL_ENCODINGS)[number];

export interface AbsenceExportSettings {
  mode: AbsenceExportMode;
  /** Lohnart; "" = none. */
  wageType: string;
  /** What the csv target writes as the value of the kind's row. */
  unit: "hours" | "days";
  /** DATEV Lohn und Gehalt: Ausfallschlüssel. */
  lugKey: string;
  /** DATEV LODAS: value of as_kal. */
  lodasKey: string;
}

export interface CsvExportSettings {
  /** "lexware" fixes columns, delimiter, header and encoding (see CSV_PRESET_LEXWARE). */
  preset: "lexware" | "custom";
  columns: CsvColumn[];
  delimiter: CsvDelimiter;
  header: boolean;
  encoding: PayrollEncoding;
  companyNumber: string;
}

export interface PayrollExportSettings {
  target: PayrollTargetId;
  datev: {
    /** Beraternummer, 4 to 7 digits. */
    beraterNr: string;
    /** Mandantennummer, 1 to 5 digits. */
    mandantenNr: string;
    /** The Personalnummer is the betriebliche one (letters and digits allowed). */
    companyPersonnelNumbers: boolean;
    /** LODAS: write [Entfernen] so an earlier import of the month is replaced. */
    lodasRemoveExisting: boolean;
  };
  csv: CsvExportSettings;
  wageTypes: {
    /** Lohnart for the worked hours of employees paid by the hour. */
    worked: string;
    /** Lohnart for the month's overtime payout. */
    overtimePayout: string;
  };
  absences: Record<AbsenceKind, AbsenceExportSettings>;
}

/** What the "Lexware lohn+gehalt" preset fixes. Only the field list is published by Lexware. */
export const CSV_PRESET_LEXWARE: Pick<CsvExportSettings, "columns" | "delimiter" | "header" | "encoding"> = {
  columns: ["year", "month", "personnelNumber", "wageType", "value"],
  delimiter: ";",
  header: false,
  encoding: "windows-1252",
};

/**
 * DATEV's published Ausfallschlüssel for Lohn und Gehalt (Dok.-Nr. 9222265).
 * Education leave and civic duty have no key in that table; LODAS keys are not
 * defaulted at all (the list could not be verified, the tax advisor supplies it).
 */
const DEFAULT_LUG_KEY: Partial<Record<AbsenceKind, string>> = {
  VACATION: "U",
  SICK: "K",
  CHILD_SICK: "PK",
  SPECIAL_LEAVE: "SU",
  UNPAID_LEAVE: "UU",
  PARENTAL_LEAVE: "EZ",
  MATERNITY_PROTECTION: "MS",
  CARE_LEAVE: "PZ",
};

/** Training and business trips are working time, time off in lieu is no payroll event. */
const DEFAULT_MODE: Partial<Record<AbsenceKind, AbsenceExportMode>> = {
  TRAINING: "asWorked",
  BUSINESS_TRIP: "asWorked",
  TIME_OFF_IN_LIEU: "skip",
};

function defaultAbsences(): Record<AbsenceKind, AbsenceExportSettings> {
  const out = {} as Record<AbsenceKind, AbsenceExportSettings>;
  for (const kind of ABSENCE_KINDS) {
    out[kind] = {
      mode: DEFAULT_MODE[kind] ?? "export",
      wageType: "",
      unit: "hours",
      lugKey: DEFAULT_LUG_KEY[kind] ?? "",
      lodasKey: "",
    };
  }
  return out;
}

export const DEFAULT_PAYROLL_EXPORT: PayrollExportSettings = {
  target: "none",
  datev: { beraterNr: "", mandantenNr: "", companyPersonnelNumbers: false, lodasRemoveExisting: false },
  csv: { preset: "lexware", ...CSV_PRESET_LEXWARE, columns: [...CSV_PRESET_LEXWARE.columns], companyNumber: "" },
  wageTypes: { worked: "", overtimePayout: "" },
  absences: defaultAbsences(),
};

/** A fresh copy of the defaults (settings objects are never shared). */
export function defaultPayrollExport(): PayrollExportSettings {
  return structuredClone(DEFAULT_PAYROLL_EXPORT);
}

/** The csv settings as the target uses them: a preset overrides the editable fields. */
export function effectiveCsv(csv: CsvExportSettings): CsvExportSettings {
  return csv.preset === "lexware"
    ? { ...csv, ...CSV_PRESET_LEXWARE, columns: [...CSV_PRESET_LEXWARE.columns] }
    : csv;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}
const str = (value: unknown, fallback: string): string => (typeof value === "string" ? value : fallback);
const bool = (value: unknown, fallback: boolean): boolean => (typeof value === "boolean" ? value : fallback);

/**
 * A stored value laid over the defaults, field by field. Anything that has the
 * wrong type falls back to its default, and keys that no longer exist are
 * dropped, so an old or hand-edited row can never break the settings page. This
 * only fixes the SHAPE: whether the values are acceptable is validate.ts, which
 * runs again before every export.
 */
export function normalizePayrollExport(value: unknown): PayrollExportSettings {
  const d = defaultPayrollExport();
  if (!isObj(value)) return d;
  const datev = isObj(value.datev) ? value.datev : {};
  const csv = isObj(value.csv) ? value.csv : {};
  const wage = isObj(value.wageTypes) ? value.wageTypes : {};
  const abs = isObj(value.absences) ? value.absences : {};

  const columns = Array.isArray(csv.columns)
    ? csv.columns.filter((c): c is CsvColumn => (CSV_COLUMNS as readonly string[]).includes(c as string))
    : d.csv.columns;

  const out: PayrollExportSettings = {
    target: pick(value.target, ["none", ...PAYROLL_TARGET_IDS] as const, d.target),
    datev: {
      beraterNr: str(datev.beraterNr, d.datev.beraterNr),
      mandantenNr: str(datev.mandantenNr, d.datev.mandantenNr),
      companyPersonnelNumbers: bool(datev.companyPersonnelNumbers, d.datev.companyPersonnelNumbers),
      lodasRemoveExisting: bool(datev.lodasRemoveExisting, d.datev.lodasRemoveExisting),
    },
    csv: {
      preset: pick(csv.preset, ["lexware", "custom"] as const, d.csv.preset),
      columns,
      delimiter: pick(csv.delimiter, CSV_DELIMITERS, d.csv.delimiter),
      header: bool(csv.header, d.csv.header),
      encoding: pick(csv.encoding, PAYROLL_ENCODINGS, d.csv.encoding),
      companyNumber: str(csv.companyNumber, d.csv.companyNumber),
    },
    wageTypes: {
      worked: str(wage.worked, d.wageTypes.worked),
      overtimePayout: str(wage.overtimePayout, d.wageTypes.overtimePayout),
    },
    absences: d.absences,
  };
  for (const kind of ABSENCE_KINDS) {
    const stored = abs[kind];
    if (!isObj(stored)) continue;
    const base = d.absences[kind];
    out.absences[kind] = {
      mode: pick(stored.mode, ABSENCE_EXPORT_MODES, base.mode),
      wageType: str(stored.wageType, base.wageType),
      unit: pick(stored.unit, ["hours", "days"] as const, base.unit),
      lugKey: str(stored.lugKey, base.lugKey),
      lodasKey: str(stored.lodasKey, base.lodasKey),
    };
  }
  return out;
}
