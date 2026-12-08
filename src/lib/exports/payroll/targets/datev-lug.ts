// DATEV Lohn und Gehalt import of time-management data ("Zeitwirtschaftsdaten",
// ASCII, 11 fields per row, each terminated by `;`) and its INI layout file.
//
// Unverified (kept for the README): DATEV's specification does not state the
// file encoding; ANSI (Windows-1252) is assumed.

import { ABSENCE_LABEL } from "@/lib/time/absence-kinds";
import { encodeText, joinLines } from "../encoding";
import { hasPayrollContent, type PayrollEmployee } from "../model";
import type { PayrollExportSettings } from "../settings";
import { PayrollRenderError, checked, decimalComma, fileStem, monthSlash, type PayrollFile, type PayrollTarget } from "../target";
import { validatePayrollSettings } from "../validate";
import { DATEV_PROFILE, assertDatevSettings, datevPersonnelNumber, keyForFile, pnrForFile, wageTypeForFile } from "./datev-common";

/** Fixed layout description DATEV's import reads; offered as a download of its own. */
export const LUG_INI_FILENAME = "Zeiterfassung_LuG.ini";
const LUG_INI_LINES = [
  "; INI-Datei mit Formatbeschreibungen zum Einlesen von Zeitwirtschaftsdaten",
  "[Allgemein]",
  "",
  "Feldanzahl = 11",
  "Feldtrennzeichen = Strichpunkt",
  "Satztrennzeichen = Enter/Return",
  "Anderes Trennzeichen =",
  "Zahlenkomma = ,",
  "Datumstrennzeichen = /",
  "",
  "[Feldinhalt]",
  "",
  "Feld1 = Personalnummer",
  "Feld2 = Kalendertag",
  "Feld3 = Ausfallschlüssel",
  "Feld4 = Lohnartennummer",
  "Feld5 = Stundenanzahl",
  "Feld6 = Tagesanzahl",
  "Feld7 = Wert",
  "Feld8 = Abweichender Faktor",
  "Feld9 = Abweichende Lohnveränderung",
  "Feld10 = Kostenstellennummer",
  "Feld11 = Kostenträger",
];

const FIELDS = 11;

/** Fields, each terminated by `;`, padded with empty fields to 11. */
function row(...fields: string[]): string {
  return fields.concat(Array(FIELDS - fields.length).fill("")).map((f) => `${f};`).join("");
}

function rows(e: PayrollEmployee, settings: PayrollExportSettings): string[] {
  const pnr = pnrForFile(e, settings);
  const out: string[] = [];
  for (const d of e.absenceDays) {
    const cfg = settings.absences[d.kind];
    const key = keyForFile(cfg.lugKey, `Der Ausfallschlüssel (${ABSENCE_LABEL[d.kind]})`);
    const day = String(Number(d.dayKey.slice(8)));
    if (d.hours <= 0) {
      // A calendar day of a spell that carries no hours: number, day and key only.
      out.push(row(pnr, day, key));
      continue;
    }
    if (d.hours > 24) throw new PayrollRenderError(`${e.name}: Mehr als 24 Stunden an einem Tag.`);
    const wage = cfg.wageType === "" ? "" : wageTypeForFile(cfg.wageType, ABSENCE_LABEL[d.kind]);
    out.push(row(pnr, day, key, wage, decimalComma(d.hours), decimalComma(d.dayFraction)));
  }
  if (e.paidHourly && e.workedHours > 0) {
    out.push(row(pnr, "", "", wageTypeForFile(settings.wageTypes.worked, "Arbeitsstunden"), "", "", decimalComma(e.workedHours)));
  }
  if (e.overtimePayoutHours > 0) {
    out.push(
      row(pnr, "", "", wageTypeForFile(settings.wageTypes.overtimePayout, "Überstundenauszahlung"), "", "", decimalComma(e.overtimePayoutHours)),
    );
  }
  return out;
}

export const datevLug: PayrollTarget = {
  id: "datev-lug",
  label: "DATEV Lohn und Gehalt",
  description:
    "Eine ASCII-Datei (.txt) mit Ausfalltagen und Monatswerten für den Import von Zeitwirtschaftsdaten in DATEV Lohn und Gehalt; die zugehörige INI-Datei wird separat angeboten.",
  notes: [
    "Die Zeichenkodierung nennt die DATEV-Spezifikation nicht; es wird Windows-1252 (ANSI) angenommen.",
    "Die Ausfallschlüssel sind mit DATEVs veröffentlichter Tabelle (Dok.-Nr. 9222265) vorbelegt und sollten mit der Steuerberatung abgestimmt werden.",
  ],
  fields: {
    datevAccount: true,
    lodasRemoveExisting: false,
    csvFormat: false,
    absenceWageType: true,
    absenceUnit: false,
    lugKey: true,
    lodasKey: false,
    wageTypes: true,
    wageTypeFormat: "digits",
  },
  carriesAbsenceDays: true,
  requiresWageTypes: true,
  validation: DATEV_PROFILE,
  requirements: (settings) => validatePayrollSettings(settings, DATEV_PROFILE),
  personnelNumberProblem: datevPersonnelNumber,
  absenceMappingProblem: (kind, settings) =>
    settings.absences[kind].lugKey === "" ? "Der Ausfallschlüssel fehlt in den Einstellungen." : null,
  // Urlaub takes only whole and half days; an hourly share or a part-worked day
  // would be written as something DATEV refuses.
  absenceDayProblem: (day) =>
    day.kind === "VACATION" && day.hours > 0 && day.dayFraction !== 1 && day.dayFraction !== 0.5
      ? "DATEV nimmt Urlaub nur als ganzen oder halben Tag; dieser Tag ergibt einen anderen Anteil. Bitte die Zeiten oder den Urlaub korrigieren."
      : null,

  render(month, settings) {
    assertDatevSettings(settings);
    const header = [
      checked(settings.datev.beraterNr, /^[0-9]{4,7}$/, "Die Beraternummer"),
      checked(settings.datev.mandantenNr, /^[0-9]{1,5}$/, "Die Mandantennummer"),
      monthSlash(month.monthKey),
    ].join(";");
    const lines = [settings.datev.companyPersonnelNumbers ? `${header};x` : header];
    for (const e of month.employees.filter(hasPayrollContent)) lines.push(...rows(e, settings));
    return {
      filename: `${fileStem(month, "datev-lug")}.txt`,
      contentType: "text/plain; charset=windows-1252",
      bytes: encodeText(joinLines(lines), "windows-1252"),
    };
  },

  extraFiles(): PayrollFile[] {
    return [
      {
        filename: LUG_INI_FILENAME,
        contentType: "text/plain; charset=windows-1252",
        bytes: encodeText(joinLines(LUG_INI_LINES), "windows-1252"),
      },
    ];
  },
};
