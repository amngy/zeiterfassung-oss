// Configurable Lohnarten-CSV: one row per employee and wage type, for payroll
// programs that import a plain table (preset "Lexware lohn+gehalt").
//
// Unverified (kept for the README): Lexware publishes only the field list
// (Jahr, Monat, Personalnummer, Lohnartennummer, Wert, optional Stundensatz;
// semicolon; decimal comma). Header line and encoding are assumptions.

import { ABSENCE_KINDS } from "@/lib/time/absence-kinds";
import { field } from "../../csv-field";
import { encodeText, joinLines } from "../encoding";
import type { PayrollEmployee, PayrollMonth } from "../model";
import { hasPayrollContent } from "../model";
import { effectiveCsv, type CsvColumn, type PayrollExportSettings } from "../settings";
import { PayrollRenderError, checked, decimalComma, fileStem, type PayrollTarget } from "../target";
import { LENIENT_PROFILE, personnelNumberProblem, validatePayrollSettings } from "../validate";

const ALNUM_WAGE_TYPE = /^[A-Za-z0-9]{1,10}$/;
const PNR = /^[A-Za-z0-9]{1,20}$/;
const COMPANY = /^[A-Za-z0-9]{0,20}$/;

const HEADER: Record<CsvColumn, string> = {
  personnelNumber: "Personalnummer",
  year: "Jahr",
  month: "Monat",
  monthStart: "Monatsbeginn",
  monthEnd: "Monatsende",
  wageType: "Lohnart",
  value: "Wert",
  companyNumber: "Firmennummer",
  empty: "",
};

const CONTENT_TYPE: Record<string, string> = {
  "windows-1252": "text/csv; charset=windows-1252",
  "utf-8": "text/csv; charset=utf-8",
  "utf-8-bom": "text/csv; charset=utf-8",
};

interface Line {
  employee: PayrollEmployee;
  wageType: string;
  value: number;
}

function linesOf(month: PayrollMonth, settings: PayrollExportSettings): Line[] {
  const out: Line[] = [];
  for (const e of month.employees.filter(hasPayrollContent)) {
    if (e.paidHourly && e.workedHours > 0) {
      out.push({ employee: e, wageType: settings.wageTypes.worked, value: e.workedHours });
    }
    if (e.overtimePayoutHours > 0) {
      out.push({ employee: e, wageType: settings.wageTypes.overtimePayout, value: e.overtimePayoutHours });
    }
    for (const kind of ABSENCE_KINDS) {
      const total = e.absenceTotals.find((t) => t.kind === kind);
      if (!total) continue;
      const cfg = settings.absences[kind];
      const value = cfg.unit === "days" ? total.days : total.hours;
      if (value <= 0) continue;
      out.push({ employee: e, wageType: cfg.wageType, value });
    }
  }
  return out;
}

export const lohnartenCsv: PayrollTarget = {
  id: "csv",
  label: "Lohnarten-CSV (konfigurierbar)",
  description:
    "Eine CSV-Datei mit einer Zeile je Mitarbeiter:in und Lohnart. Spalten, Trennzeichen und Kodierung sind einstellbar; die Voreinstellung „Lexware lohn+gehalt“ legt sie fest.",
  notes: [
    "Von Lexware ist nur die Feldliste veröffentlicht; ob eine Kopfzeile erwartet wird und welche Kodierung gilt, ist nicht belegt.",
  ],
  fields: {
    datevAccount: false,
    lodasRemoveExisting: false,
    csvFormat: true,
    absenceWageType: true,
    absenceUnit: true,
    lugKey: false,
    lodasKey: false,
    wageTypes: true,
    wageTypeFormat: "alnum",
  },
  carriesAbsenceDays: false,
  requiresWageTypes: true,
  validation: { ...LENIENT_PROFILE, wageTypes: "alnum" },
  requirements: (settings) => validatePayrollSettings(settings, { ...LENIENT_PROFILE, wageTypes: "alnum" }),
  personnelNumberProblem: (pnr) =>
    pnr === null ? "Es ist keine Personalnummer hinterlegt." : personnelNumberProblem(pnr),
  absenceMappingProblem: (kind, settings) =>
    settings.absences[kind].wageType === "" ? "Die Lohnart fehlt in den Einstellungen." : null,

  render(month, settings) {
    const problems = validatePayrollSettings(settings, { ...LENIENT_PROFILE, wageTypes: "alnum" });
    if (problems.length > 0) throw new PayrollRenderError(problems.join(" "));
    const csv = effectiveCsv(settings.csv);
    const [year, mm] = month.monthKey.split("-") as [string, string];
    checked(month.monthKey, /^\d{4}-(0[1-9]|1[0-2])$/, "Der Monat");
    const lastDay = new Date(Date.UTC(Number(year), Number(mm), 0)).getUTCDate();

    const lines: string[] = [];
    if (csv.header) lines.push(csv.columns.map((c) => field(HEADER[c], csv.delimiter)).join(csv.delimiter));
    for (const l of linesOf(month, settings)) {
      const cells = csv.columns.map((c): string => {
        switch (c) {
          case "personnelNumber":
            if (l.employee.personnelNumber === null) throw new PayrollRenderError(`${l.employee.name}: Es ist keine Personalnummer hinterlegt.`);
            return checked(l.employee.personnelNumber, PNR, "Die Personalnummer");
          case "year":
            return year;
          case "month":
            return String(Number(mm));
          case "monthStart":
            return `01.${mm}.${year}`;
          case "monthEnd":
            return `${String(lastDay).padStart(2, "0")}.${mm}.${year}`;
          case "wageType":
            return checked(l.wageType, ALNUM_WAGE_TYPE, "Die Lohnart");
          case "value":
            return decimalComma(l.value);
          case "companyNumber":
            return checked(csv.companyNumber, COMPANY, "Die Firmennummer");
          case "empty":
            return "";
        }
      });
      lines.push(cells.map((c) => field(c, csv.delimiter)).join(csv.delimiter));
    }
    return {
      filename: `${fileStem(month, "csv")}.csv`,
      contentType: CONTENT_TYPE[csv.encoding]!,
      bytes: encodeText(joinLines(lines), csv.encoding),
    };
  },
};
