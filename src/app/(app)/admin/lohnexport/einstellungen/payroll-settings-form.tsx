"use client";

import * as React from "react";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { InfoHint } from "@/components/ui/info-hint";
import { Input, Select } from "@/components/ui/input";
import type { PayrollTargetFields } from "@/lib/exports/payroll/target";
import {
  ABSENCE_EXPORT_MODES,
  CSV_COLUMNS,
  CSV_DELIMITERS,
  CSV_MAX_COLUMNS,
  CSV_PRESET_LEXWARE,
  PAYROLL_ENCODINGS,
  type AbsenceExportMode,
  type CsvColumn,
  type CsvExportSettings,
  type PayrollExportSettings,
  type PayrollFileTargetId,
  type PayrollTargetId,
} from "@/lib/exports/payroll/settings";
import { ABSENCE_KINDS, ABSENCE_LABEL } from "@/lib/time/absence-kinds";
import type { AbsenceKind } from "@/lib/time/types";
import { Banner } from "../../einstellungen/settings-forms";
import { savePayrollExportAction, type SettingsState } from "../../einstellungen/actions";

/** What the settings screen needs of a target: plain data, functions cannot cross to the client. */
export interface PayrollTargetView {
  id: PayrollFileTargetId;
  label: string;
  description: string;
  notes: string[];
  fields: PayrollTargetFields;
}

const COLUMN_LABEL: Record<CsvColumn, string> = {
  personnelNumber: "Personalnummer",
  year: "Jahr",
  month: "Monat",
  monthStart: "Monatsbeginn",
  monthEnd: "Monatsende",
  wageType: "Lohnart",
  value: "Wert",
  companyNumber: "Firmennummer",
  empty: "Leere Spalte",
};
const MODE_LABEL: Record<AbsenceExportMode, string> = {
  export: "Exportieren",
  asWorked: "Als gearbeitet behandeln",
  skip: "Nicht exportieren",
};
const DELIMITER_LABEL: Record<(typeof CSV_DELIMITERS)[number], string> = {
  ";": "Semikolon",
  ",": "Komma",
  "\t": "Tabulator",
};
const ENCODING_LABEL: Record<(typeof PAYROLL_ENCODINGS)[number], string> = {
  "windows-1252": "Windows-1252 (ANSI)",
  "utf-8": "UTF-8",
  "utf-8-bom": "UTF-8 mit BOM",
};

const WAGE_TYPE_HINT: Record<PayrollTargetFields["wageTypeFormat"], string> = {
  digits: "Zahl von 1 bis 9999",
  alnum: "1 bis 10 Buchstaben oder Ziffern",
};

const LODAS_REMOVE_INFO = `Vorsicht: Beim Import löscht LODAS die bereits übernommenen Bewegungsdaten dieses Monats für alle Personen der Datei und liest die neuen ein. Der Abschnitt ist noch nicht mit einem echten Import geprüft.`;

const PRESET_LABEL: Record<CsvExportSettings["preset"], string> = {
  lexware: "Lexware lohn+gehalt",
  custom: "Eigene Spalten",
};

const TARGET_NONE_HINT = "Solange kein Lohnprogramm gewählt ist, gibt es keinen Export.";

export function PayrollSettingsForm({
  settings,
  targets,
}: {
  settings: PayrollExportSettings;
  targets: PayrollTargetView[];
}) {
  const [state, action, pending] = useActionState<SettingsState, FormData>(savePayrollExportAction, {});
  const [s, setS] = React.useState<PayrollExportSettings>(settings);
  const [addColumn, setAddColumn] = React.useState<CsvColumn>("empty");

  const target = targets.find((t) => t.id === s.target) ?? null;
  const f = target?.fields;

  const patch = (p: Partial<PayrollExportSettings>) => setS((prev) => ({ ...prev, ...p }));
  const setDatev = (p: Partial<PayrollExportSettings["datev"]>) =>
    setS((prev) => ({ ...prev, datev: { ...prev.datev, ...p } }));
  const setCsv = (p: Partial<CsvExportSettings>) => setS((prev) => ({ ...prev, csv: { ...prev.csv, ...p } }));
  const setWage = (p: Partial<PayrollExportSettings["wageTypes"]>) =>
    setS((prev) => ({ ...prev, wageTypes: { ...prev.wageTypes, ...p } }));
  const setAbsence = (kind: AbsenceKind, p: Partial<PayrollExportSettings["absences"][AbsenceKind]>) =>
    setS((prev) => ({ ...prev, absences: { ...prev.absences, [kind]: { ...prev.absences[kind], ...p } } }));

  const moveColumn = (index: number, by: -1 | 1) => {
    const columns = [...s.csv.columns];
    const other = index + by;
    [columns[index], columns[other]] = [columns[other]!, columns[index]!];
    setCsv({ columns });
  };

  // Not `<form action>`: React 19 resets an action form after every submit, which
  // would snap the controlled selects back to their first option on screen.
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    React.startTransition(() => action(data));
  };

  return (
    <form onSubmit={onSubmit} className="space-y-6">
      <input type="hidden" name="payload" value={JSON.stringify(s)} />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Lohnprogramm</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Field label="Ziel des Exports" htmlFor="pe-target" required>
            <Select
              id="pe-target"
              value={s.target}
              onChange={(e) => patch({ target: e.target.value as PayrollTargetId })}
            >
              <option value="none">Kein Lohnexport</option>
              {targets.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </Select>
          </Field>
          {target ? (
            <div className="space-y-2 rounded-xl bg-surface p-4 text-sm">
              <p className="text-ink">{target.description}</p>
              {target.notes.length > 0 && (
                <div className="text-xs text-muted">
                  <p className="font-medium text-ink">Noch nicht mit einem echten Import geprüft:</p>
                  <ul className="list-disc space-y-0.5 pl-5">
                    {target.notes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-muted">{TARGET_NONE_HINT}</p>
          )}
        </CardContent>
      </Card>

      {f?.datevAccount && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">DATEV-Konto</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Beraternummer" htmlFor="pe-berater" required hint="4 bis 7 Ziffern">
                <Input
                  id="pe-berater"
                  inputMode="numeric"
                  maxLength={7}
                  value={s.datev.beraterNr}
                  onChange={(e) => setDatev({ beraterNr: e.target.value })}
                />
              </Field>
              <Field label="Mandantennummer" htmlFor="pe-mandant" required hint="1 bis 5 Ziffern">
                <Input
                  id="pe-mandant"
                  inputMode="numeric"
                  maxLength={5}
                  value={s.datev.mandantenNr}
                  onChange={(e) => setDatev({ mandantenNr: e.target.value })}
                />
              </Field>
            </div>
            <div className="flex items-center gap-1.5">
              <label className="flex items-center gap-2.5 text-sm">
                <input
                  type="checkbox"
                  checked={s.datev.companyPersonnelNumbers}
                  onChange={(e) => setDatev({ companyPersonnelNumbers: e.target.checked })}
                  className="h-4 w-4 rounded-sm border-black/20 accent-lime"
                />
                <span className="text-ink">Betriebliche Personalnummer (Buchstaben und Ziffern)</span>
              </label>
              <InfoHint>{`Aus: DATEV-Personalnummer, 1 bis 99999 ohne führende Null. An: die Personalnummer aus den Mitarbeitenden, mit Buchstaben. Im Lohnprogramm muss dieselbe Nummer geführt sein.`}</InfoHint>
            </div>
          </CardContent>
        </Card>
      )}

      {f?.lodasRemoveExisting && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">LODAS</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center gap-1.5">
              <label className="flex items-center gap-2.5 text-sm">
                <input
                  type="checkbox"
                  checked={s.datev.lodasRemoveExisting}
                  onChange={(e) => setDatev({ lodasRemoveExisting: e.target.checked })}
                  className="h-4 w-4 rounded-sm border-black/20 accent-lime"
                />
                <span className="text-ink">[Entfernen] mit in die Datei schreiben</span>
              </label>
              <InfoHint>{LODAS_REMOVE_INFO}</InfoHint>
            </div>
          </CardContent>
        </Card>
      )}

      {f?.csvFormat && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Format der CSV-Datei</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <Field label="Vorlage" htmlFor="pe-preset" required>
              <Select
                id="pe-preset"
                value={s.csv.preset}
                onChange={(e) => setCsv({ preset: e.target.value as CsvExportSettings["preset"] })}
              >
                {(Object.keys(PRESET_LABEL) as CsvExportSettings["preset"][]).map((p) => (
                  <option key={p} value={p}>
                    {PRESET_LABEL[p]}
                  </option>
                ))}
              </Select>
            </Field>

            {s.csv.preset === "lexware" ? (
              <p className="rounded-xl bg-surface p-4 text-xs text-muted">
                Festgelegt durch die Vorlage: Spalten {CSV_PRESET_LEXWARE.columns.map((c) => COLUMN_LABEL[c]).join(", ")},
                Trennzeichen {DELIMITER_LABEL[CSV_PRESET_LEXWARE.delimiter]}, ohne Kopfzeile,{" "}
                {ENCODING_LABEL[CSV_PRESET_LEXWARE.encoding]}.
              </p>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-3">
                  <Field label="Trennzeichen" htmlFor="pe-delim" required>
                    <Select
                      id="pe-delim"
                      value={s.csv.delimiter}
                      onChange={(e) => setCsv({ delimiter: e.target.value as CsvExportSettings["delimiter"] })}
                    >
                      {CSV_DELIMITERS.map((d) => (
                        <option key={d} value={d}>
                          {DELIMITER_LABEL[d]}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Zeichenkodierung" htmlFor="pe-enc" required>
                    <Select
                      id="pe-enc"
                      value={s.csv.encoding}
                      onChange={(e) => setCsv({ encoding: e.target.value as CsvExportSettings["encoding"] })}
                    >
                      {PAYROLL_ENCODINGS.map((enc) => (
                        <option key={enc} value={enc}>
                          {ENCODING_LABEL[enc]}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <div className="flex items-end pb-2">
                    <label className="flex items-center gap-2.5 text-sm">
                      <input
                        type="checkbox"
                        checked={s.csv.header}
                        onChange={(e) => setCsv({ header: e.target.checked })}
                        className="h-4 w-4 rounded-sm border-black/20 accent-lime"
                      />
                      <span className="text-ink">Kopfzeile mit Spaltennamen</span>
                    </label>
                  </div>
                </div>
                <div className="space-y-2">
                  <p className="text-sm font-medium text-ink">Spalten, in dieser Reihenfolge</p>
                  <ul className="space-y-2">
                    {s.csv.columns.map((c, i) => (
                      <li key={`${i}-${c}`} className="flex flex-wrap items-center gap-2">
                        <Select
                          aria-label={`Spalte ${i + 1}`}
                          className="max-w-xs"
                          value={c}
                          onChange={(e) =>
                            setCsv({
                              columns: s.csv.columns.map((x, j) => (j === i ? (e.target.value as CsvColumn) : x)),
                            })
                          }
                        >
                          {CSV_COLUMNS.map((col) => (
                            <option key={col} value={col}>
                              {COLUMN_LABEL[col]}
                            </option>
                          ))}
                        </Select>
                        <button
                          type="button"
                          disabled={i === 0}
                          onClick={() => moveColumn(i, -1)}
                          className="rounded-lg px-2 py-1 text-sm text-teal hover:bg-surface disabled:opacity-40"
                        >
                          nach oben
                        </button>
                        <button
                          type="button"
                          disabled={i === s.csv.columns.length - 1}
                          onClick={() => moveColumn(i, 1)}
                          className="rounded-lg px-2 py-1 text-sm text-teal hover:bg-surface disabled:opacity-40"
                        >
                          nach unten
                        </button>
                        <button
                          type="button"
                          onClick={() => setCsv({ columns: s.csv.columns.filter((_, j) => j !== i) })}
                          className="rounded-lg px-2 py-1 text-sm text-danger hover:bg-surface"
                        >
                          entfernen
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Select
                      aria-label="Spalte hinzufügen"
                      className="max-w-xs"
                      value={addColumn}
                      onChange={(e) => setAddColumn(e.target.value as CsvColumn)}
                    >
                      {CSV_COLUMNS.map((col) => (
                        <option key={col} value={col}>
                          {COLUMN_LABEL[col]}
                        </option>
                      ))}
                    </Select>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={s.csv.columns.length >= CSV_MAX_COLUMNS}
                      onClick={() => setCsv({ columns: [...s.csv.columns, addColumn] })}
                    >
                      Spalte hinzufügen
                    </Button>
                  </div>
                  <p className="text-xs text-muted">
                    Höchstens {CSV_MAX_COLUMNS} Spalten. Personalnummer, Lohnart und Wert müssen enthalten sein.
                  </p>
                </div>
              </>
            )}

            <Field
              label="Firmennummer"
              htmlFor="pe-company"
              hint="optional, bis 20 Zeichen"
              info={`Wird in die Spalte „Firmennummer“ geschrieben, wenn diese Spalte in der Datei vorkommt.`}
              className="max-w-xs"
            >
              <Input
                id="pe-company"
                maxLength={20}
                value={s.csv.companyNumber}
                onChange={(e) => setCsv({ companyNumber: e.target.value })}
              />
            </Field>
          </CardContent>
        </Card>
      )}

      {f?.wageTypes && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Lohnarten</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Arbeitsstunden (Stundenlohn)"
              htmlFor="pe-wage-worked"
              hint={WAGE_TYPE_HINT[f.wageTypeFormat]}
              info={`Die Arbeitsstunden des Monats der Personen mit Stundenlohn. Ohne Lohnart wird für sie nicht exportiert.`}
            >
              <Input
                id="pe-wage-worked"
                maxLength={10}
                value={s.wageTypes.worked}
                onChange={(e) => setWage({ worked: e.target.value })}
              />
            </Field>
            <Field
              label="Überstunden-Auszahlung"
              htmlFor="pe-wage-ot"
              hint={WAGE_TYPE_HINT[f.wageTypeFormat]}
              info={`Die im Monat ausgezahlten Überstunden aus dem Arbeitszeitkonto, für alle Personen.`}
            >
              <Input
                id="pe-wage-ot"
                maxLength={10}
                value={s.wageTypes.overtimePayout}
                onChange={(e) => setWage({ overtimePayout: e.target.value })}
              />
            </Field>
          </CardContent>
        </Card>
      )}

      {target && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Abwesenheiten</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-y border-black/[0.06] text-left text-xs uppercase tracking-wide text-muted">
                    <th className="px-3 py-2 font-medium">Art</th>
                    <th className="px-3 py-2 font-medium">Behandlung</th>
                    {f?.absenceWageType && <th className="px-3 py-2 font-medium">Lohnart</th>}
                    {f?.absenceUnit && <th className="px-3 py-2 font-medium">Einheit</th>}
                    {f?.lugKey && <th className="px-3 py-2 font-medium">Ausfallschlüssel</th>}
                    {f?.lodasKey && <th className="px-3 py-2 font-medium">LODAS-Schlüssel</th>}
                  </tr>
                </thead>
                <tbody>
                  {ABSENCE_KINDS.map((kind) => {
                    const a = s.absences[kind];
                    return (
                      <tr key={kind} className="border-b border-black/[0.06] last:border-0">
                        <td className="px-3 py-2 text-ink">{ABSENCE_LABEL[kind]}</td>
                        <td className="px-3 py-2">
                          <Select
                            aria-label={`Behandlung: ${ABSENCE_LABEL[kind]}`}
                            value={a.mode}
                            onChange={(e) => setAbsence(kind, { mode: e.target.value as AbsenceExportMode })}
                          >
                            {ABSENCE_EXPORT_MODES.map((m) => (
                              <option key={m} value={m}>
                                {MODE_LABEL[m]}
                              </option>
                            ))}
                          </Select>
                        </td>
                        {f?.absenceWageType && (
                          <td className="px-3 py-2">
                            <Input
                              aria-label={`Lohnart: ${ABSENCE_LABEL[kind]}`}
                              maxLength={10}
                              className="w-28"
                              value={a.wageType}
                              onChange={(e) => setAbsence(kind, { wageType: e.target.value })}
                            />
                          </td>
                        )}
                        {f?.absenceUnit && (
                          <td className="px-3 py-2">
                            <Select
                              aria-label={`Einheit: ${ABSENCE_LABEL[kind]}`}
                              value={a.unit}
                              onChange={(e) => setAbsence(kind, { unit: e.target.value as "hours" | "days" })}
                            >
                              <option value="hours">Stunden</option>
                              <option value="days">Tage</option>
                            </Select>
                          </td>
                        )}
                        {f?.lugKey && (
                          <td className="px-3 py-2">
                            <Input
                              aria-label={`Ausfallschlüssel: ${ABSENCE_LABEL[kind]}`}
                              maxLength={2}
                              className="w-20"
                              value={a.lugKey}
                              onChange={(e) => setAbsence(kind, { lugKey: e.target.value })}
                            />
                          </td>
                        )}
                        {f?.lodasKey && (
                          <td className="px-3 py-2">
                            <Input
                              aria-label={`LODAS-Schlüssel: ${ABSENCE_LABEL[kind]}`}
                              maxLength={2}
                              className="w-20"
                              value={a.lodasKey}
                              onChange={(e) => setAbsence(kind, { lodasKey: e.target.value })}
                            />
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {state.errors && state.errors.length > 0 ? (
        <div className="space-y-1 rounded-lg bg-danger/10 px-3 py-2 text-sm font-medium text-danger">
          <p>Die Einstellungen wurden nicht gespeichert:</p>
          <ul className="list-disc pl-5">
            {state.errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      ) : (
        <Banner state={state} />
      )}
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          Speichern
        </Button>
      </div>
    </form>
  );
}
