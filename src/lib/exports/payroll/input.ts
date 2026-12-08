// Reading the settings from what an admin form sends (#20). Structure and types
// are checked with zod; what the values may contain is validate.ts, so there is
// exactly one definition of "allowed". Surrounding blanks of typed values are
// trimmed (as everywhere in the forms); nothing else is changed.

import { z } from "zod";
import { ABSENCE_KINDS } from "@/lib/time/absence-kinds";
import {
  ABSENCE_EXPORT_MODES,
  CSV_COLUMNS,
  CSV_DELIMITERS,
  CSV_PRESET_LEXWARE,
  PAYROLL_ENCODINGS,
  PAYROLL_TARGET_IDS,
  type PayrollExportSettings,
} from "./settings";
import { payrollSettingsProblems } from "./registry";

const text = z.string().trim().max(100);

const absence = z.object({
  mode: z.enum(ABSENCE_EXPORT_MODES as [string, ...string[]]),
  wageType: text,
  unit: z.enum(["hours", "days"]),
  lugKey: text,
  lodasKey: text,
});

const schema = z.object({
  target: z.enum(["none", ...PAYROLL_TARGET_IDS] as [string, ...string[]]),
  datev: z.object({
    beraterNr: text,
    mandantenNr: text,
    companyPersonnelNumbers: z.boolean(),
    lodasRemoveExisting: z.boolean(),
  }),
  csv: z.object({
    preset: z.enum(["lexware", "custom"]),
    columns: z.array(z.enum(CSV_COLUMNS as unknown as [string, ...string[]])).max(100),
    delimiter: z.enum(CSV_DELIMITERS as unknown as [string, ...string[]]),
    header: z.boolean(),
    encoding: z.enum(PAYROLL_ENCODINGS as unknown as [string, ...string[]]),
    companyNumber: text,
  }),
  wageTypes: z.object({ worked: text, overtimePayout: text }),
  absences: z.object(Object.fromEntries(ABSENCE_KINDS.map((k) => [k, absence]))),
});

export type PayrollSettingsParse =
  | { ok: true; settings: PayrollExportSettings }
  | { ok: false; errors: string[] };

/**
 * Turn what a form posted (already JSON-parsed) into settings, or say what is
 * wrong, in German. The choosable preset overrides the csv fields it fixes.
 */
export function parsePayrollSettingsInput(raw: unknown): PayrollSettingsParse {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { ok: false, errors: ["Die Einstellungen sind unvollständig oder haben ein ungültiges Format."] };
  const settings = parsed.data as unknown as PayrollExportSettings;
  if (settings.csv.preset === "lexware") {
    settings.csv = { ...settings.csv, ...CSV_PRESET_LEXWARE, columns: [...CSV_PRESET_LEXWARE.columns] };
  }
  const problems = payrollSettingsProblems(settings);
  return problems.length > 0 ? { ok: false, errors: problems } : { ok: true, settings };
}
