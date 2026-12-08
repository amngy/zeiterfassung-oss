// DATEV LODAS import file (ASCII, one Mandant and one month).
//
// Unverified (kept for the README): the values of as_kal are not known (the
// tax advisor supplies them, there is no default); the scope of [Entfernen] is
// believed to be "Satzart;Personalnummer;Monat" but was never test-imported;
// the field name pnr_betriebliche#psd for the tables 20/21 is inferred from
// DATEV's sample for other tables.

import { ABSENCE_LABEL } from "@/lib/time/absence-kinds";
import { weekdayOfKey } from "@/lib/time/tz";
import { encodeText, joinLines } from "../encoding";
import { hasPayrollContent, type PayrollEmployee } from "../model";
import type { PayrollExportSettings } from "../settings";
import {
  PayrollRenderError,
  checked,
  decimalComma,
  fileStem,
  monthSlash,
  type PayrollTarget,
} from "../target";
import { validatePayrollSettings } from "../validate";
import { DATEV_PROFILE, assertDatevSettings, datevPersonnelNumber, keyForFile, pnrForFile, wageTypeForFile } from "./datev-common";

const WEEKDAY_DE = { mon: "Mo", tue: "Di", wed: "Mi", thu: "Do", fri: "Fr", sat: "Sa", sun: "So" } as const;

/** ISO 8601 calendar week of a day key. */
export function isoWeek(dayKey: string): number {
  const [y, m, d] = dayKey.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  // The week belongs to the year of its Thursday.
  date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7));
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  return Math.ceil(((date.getTime() - yearStart) / 86_400_000 + 1) / 7);
}

const two = (n: number) => String(n).padStart(2, "0");

/**
 * Free text for the [Hinweisdaten] line: letters, digits and a few separators
 * only. Everything else becomes a space, so no `;`, quote, bracket or line
 * break can reach a section header or another field.
 */
export function safeNote(text: string): string {
  return text.replace(/[^A-Za-z0-9ÄÖÜäöüß.,:()/-]+/g, " ").replace(/\s+/g, " ").trim();
}

function pnrField(pnr: string, settings: PayrollExportSettings): string {
  return settings.datev.companyPersonnelNumbers ? `'${pnr}'` : pnr;
}

function bearbeitungsRows(e: PayrollEmployee, settings: PayrollExportSettings, period: string, pnr: string): string[] {
  const rows: string[] = [];
  for (const d of e.absenceDays) {
    // Non-working calendar days are not written for LODAS.
    if (d.hours <= 0) continue;
    const cfg = settings.absences[d.kind];
    const day = Number(d.dayKey.slice(8));
    const key = keyForFile(cfg.lodasKey, `Der LODAS-Schlüssel (${ABSENCE_LABEL[d.kind]})`);
    const wage = wageTypeForFile(cfg.wageType, ABSENCE_LABEL[d.kind]);
    if (d.hours > 24) throw new PayrollRenderError(`${e.name}: Mehr als 24 Stunden an einem Tag.`);
    rows.push(
      `20;${pnr};${period};${two(day)};${two(isoWeek(d.dayKey))};'${WEEKDAY_DE[weekdayOfKey(d.dayKey)]}';${decimalComma(d.hours)};${key};${wage};`,
    );
  }
  if (e.paidHourly && e.workedHours > 0) {
    rows.push(`21;${pnr};${period};${decimalComma(e.workedHours)};1;${wageTypeForFile(settings.wageTypes.worked, "Arbeitsstunden")};`);
  }
  if (e.overtimePayoutHours > 0) {
    rows.push(
      `21;${pnr};${period};${decimalComma(e.overtimePayoutHours)};1;${wageTypeForFile(settings.wageTypes.overtimePayout, "Überstundenauszahlung")};`,
    );
  }
  return rows;
}

export const datevLodas: PayrollTarget = {
  id: "datev-lodas",
  label: "DATEV LODAS",
  description: "Eine ASCII-Datei (.txt) mit Abwesenheitstagen und Monatswerten zum Import in DATEV LODAS.",
  notes: [
    "Die Schlüssel für as_kal (Ausfallschlüssel in LODAS) sind nicht vorbelegt; die Steuerberatung nennt sie.",
    "Der Abschnitt [Entfernen] wurde noch nicht mit einem echten Import getestet.",
    "Das Feld für die betriebliche Personalnummer (pnr_betriebliche#psd) ist aus DATEV-Beispielen anderer Tabellen abgeleitet.",
  ],
  fields: {
    datevAccount: true,
    lodasRemoveExisting: true,
    csvFormat: false,
    absenceWageType: true,
    absenceUnit: false,
    lugKey: false,
    lodasKey: true,
    wageTypes: true,
    wageTypeFormat: "digits",
  },
  carriesAbsenceDays: true,
  requiresWageTypes: true,
  validation: DATEV_PROFILE,
  requirements: (settings) => validatePayrollSettings(settings, DATEV_PROFILE),
  personnelNumberProblem: datevPersonnelNumber,
  absenceMappingProblem(kind, settings) {
    const cfg = settings.absences[kind];
    const missing = [cfg.lodasKey === "" ? "der LODAS-Schlüssel" : null, cfg.wageType === "" ? "die Lohnart" : null].filter(
      Boolean,
    );
    return missing.length ? `${missing.join(" und ")} fehl${missing.length > 1 ? "en" : "t"} in den Einstellungen.` : null;
  },

  render(month, settings) {
    assertDatevSettings(settings);
    const period = `01/${monthSlash(month.monthKey)}`;
    const lines: string[] = [
      "[Allgemein]",
      "Ziel=LODAS",
      "Version_SST=1.0",
      `BeraterNr=${checked(settings.datev.beraterNr, /^[0-9]{4,7}$/, "Die Beraternummer")}`,
      `MandantenNr=${checked(settings.datev.mandantenNr, /^[0-9]{1,5}$/, "Die Mandantennummer")}`,
      "Datumsformat=TT/MM/JJJJ",
      "Stringbegrenzer='",
    ];
    const company = settings.datev.companyPersonnelNumbers;
    if (company) lines.push("BetrieblichePNrVerwenden=Ja");
    const pnrName = company ? "pnr_betriebliche#psd" : "pnr#bwd";
    lines.push(
      "",
      "[Satzbeschreibung]",
      `20;u_lod_bwd_buchung_kalendarium;${pnrName};abrechnung_zeitraum#bwd;kalendertag#bwd;kalenderwoche#bwd;wochentag#kal;stunden_pro_tag#bwd;as_kal#bwd;la_eigene#bwd;`,
      `21;u_lod_bwd_buchung_standard;${pnrName};abrechnung_zeitraum#bwd;bs_wert_butab#bwd;bs_nr#bwd;la_eigene#bwd;`,
    );

    const perEmployee = month.employees
      .filter(hasPayrollContent)
      .map((e) => ({ e, pnr: pnrField(pnrForFile(e, settings), settings) }))
      .map(({ e, pnr }) => ({ pnr, rows: bearbeitungsRows(e, settings, period, pnr) }))
      .filter((x) => x.rows.length > 0);

    // Everybody with a usable Personalnummer, not only those with rows now: an
    // employee whose rows vanished in a corrected export must lose the old ones.
    if (settings.datev.lodasRemoveExisting) {
      const removable = month.employees
        .filter((e) => e.personnelNumber !== null && datevPersonnelNumber(e.personnelNumber, settings) === null)
        .map((e) => pnrField(e.personnelNumber!, settings));
      if (removable.length > 0) {
        lines.push("", "[Entfernen]");
        for (const pnr of removable) lines.push(`20;${pnr};${period};`, `21;${pnr};${period};`);
      }
    }
    lines.push("", "[Bewegungsdaten]");
    for (const { rows } of perEmployee) lines.push(...rows);

    const note = safeNote(
      `${month.companyName} - Abrechnungsmonat ${monthSlash(month.monthKey)} - erzeugt von Zeiterfassung am ${month.generatedAt}`,
    );
    lines.push("", "[Hinweisdaten]", note);

    return {
      filename: `${fileStem(month, "datev-lodas")}.txt`,
      contentType: "text/plain; charset=windows-1252",
      bytes: encodeText(joinLines(lines), "windows-1252"),
    };
  },
};
