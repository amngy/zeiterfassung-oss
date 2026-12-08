// Monatsübersicht: one row per employee, for entering the figures by hand. The
// only target that carries free text (names), so every cell goes through
// field() with its spreadsheet formula guard.

import { ABSENCE_KINDS, ABSENCE_LABEL } from "@/lib/time/absence-kinds";
import { field } from "../../csv-field";
import { encodeText, joinLines } from "../encoding";
import { LENIENT_PROFILE, validatePayrollSettings } from "../validate";
import { decimalComma, fileStem, type PayrollTarget } from "../target";

export const overview: PayrollTarget = {
  id: "overview",
  label: "Monatsübersicht",
  description: "Eine Tabelle (CSV, UTF-8) mit einer Zeile je Mitarbeiter:in zum Abtippen oder Prüfen; kein Import in ein Lohnprogramm.",
  notes: [],
  fields: {
    datevAccount: false,
    lodasRemoveExisting: false,
    csvFormat: false,
    absenceWageType: false,
    absenceUnit: false,
    lugKey: false,
    lodasKey: false,
    wageTypes: false,
    wageTypeFormat: "alnum",
  },
  carriesAbsenceDays: false,
  requiresWageTypes: false,
  validation: LENIENT_PROFILE,
  requirements: (settings) => validatePayrollSettings(settings, LENIENT_PROFILE),
  personnelNumberProblem: () => null,
  absenceMappingProblem: () => null,

  render(month) {
    // Kinds that occur for anybody, in the fixed order of the kinds.
    const kinds = ABSENCE_KINDS.filter((k) => month.employees.some((e) => e.absenceTotals.some((t) => t.kind === k)));
    const head = [
      "Personalnummer",
      "Name",
      "Arbeitsstunden",
      "Überstunden-Auszahlung (Std)",
      ...kinds.flatMap((k) => [`${ABSENCE_LABEL[k]} (Tage)`, `${ABSENCE_LABEL[k]} (Std)`]),
    ];
    const lines = [head.map((c) => field(c)).join(";")];
    for (const e of month.employees) {
      const cells = [
        e.personnelNumber ?? "",
        e.name,
        decimalComma(e.workedHours),
        decimalComma(e.overtimePayoutHours),
        ...kinds.flatMap((k) => {
          const t = e.absenceTotals.find((x) => x.kind === k);
          return t ? [decimalComma(t.days), decimalComma(t.hours)] : ["", ""];
        }),
      ];
      lines.push(cells.map((c) => field(c)).join(";"));
    }
    return {
      filename: `${fileStem(month, "overview")}.csv`,
      contentType: "text/csv; charset=utf-8",
      bytes: encodeText(joinLines(lines), "utf-8-bom"),
    };
  },
};
