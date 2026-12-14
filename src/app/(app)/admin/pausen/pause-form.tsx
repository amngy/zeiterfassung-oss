"use client";

import * as React from "react";
import { useActionState } from "react";
import { AlertTriangle, Check, Coffee } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { formatClock, formatMonth } from "@/lib/time";
import type { NoBreakPreview, NoBreakRow } from "@/lib/bulk-no-break";
import { applyNoBreakAction, previewNoBreakAction, type NoBreakState } from "./actions";

export interface EmployeeOption {
  id: string;
  name: string;
  active: boolean;
}

function dmy(dayKey: string): string {
  const [y, m, d] = dayKey.split("-");
  return `${d}.${m}.${y}`;
}

const minutes = (ms: number) => Math.round(ms / 60_000);
const hours = (ms: number) => (ms / 3_600_000).toFixed(2).replace(".", ",");
const rowKey = (r: NoBreakRow) => r.entryIds[0]!;

export function PauseForm({
  employees,
  defaultFrom,
  defaultTo,
}: {
  employees: EmployeeOption[];
  defaultFrom: string;
  defaultTo: string;
}) {
  const [state, previewAction, pending] = useActionState<NoBreakState, FormData>(previewNoBreakAction, {});
  // Counts every preview request, so the preview panel starts from the new
  // defaults (preselection) instead of keeping the previous ticks.
  const [runs, setRuns] = React.useState(0);

  // onSubmit + transition instead of <form action>: React 19 resets the form
  // after an action, which would put the person and dates back to their defaults.
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setRuns((n) => n + 1);
    React.startTransition(() => previewAction(data));
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            <span className="inline-flex items-center gap-2">
              <Coffee className="h-4 w-4 text-teal" />
              Pausenabzug für einen Zeitraum bestätigen
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Mitarbeiter:in" htmlFor="p-user" required>
                <Select id="p-user" name="userId" required>
                  {employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                      {e.active ? "" : " (inaktiv)"}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Von" htmlFor="p-from" required>
                <Input id="p-from" name="fromKey" type="date" defaultValue={defaultFrom} required />
              </Field>
              <Field
                label="Bis"
                htmlFor="p-to"
                required
                info="Einschließlich. Der heutige Tag und die Zukunft sind ausgenommen, höchstens 12 Monate."
              >
                <Input id="p-to" name="toKey" type="date" defaultValue={defaultTo} required />
              </Field>
            </div>

            <fieldset className="space-y-2 rounded-xl bg-surface p-4">
              <legend className="sr-only">Welche Zeiten</legend>
              <label className="flex items-start gap-2 text-sm text-ink">
                <input
                  type="radio"
                  name="filter"
                  value="admin"
                  defaultChecked
                  className="mt-0.5 h-4 w-4 border-black/20 text-teal"
                />
                <span>Nur von der Verwaltung erfasste Zeiten</span>
              </label>
              <label className="flex items-start gap-2 text-sm text-ink">
                <input
                  type="radio"
                  name="filter"
                  value="all"
                  className="mt-0.5 h-4 w-4 border-black/20 text-teal"
                />
                <span>Alle Zeiten (auch selbst gestempelte)</span>
              </label>
            </fieldset>

            {state.error && !state.preview && (
              <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm font-medium text-danger">{state.error}</p>
            )}

            <div className="flex items-center justify-end gap-2">
              <span className="text-sm text-muted">Es wird zunächst nur eine Vorschau berechnet, noch nichts gespeichert.</span>
              <Button type="submit" disabled={pending}>
                Vorschau
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {state.preview && <PreviewPanel key={runs} preview={state.preview} />}
    </div>
  );
}

function PreviewPanel({ preview }: { preview: NoBreakPreview }) {
  const [applyState, applyAction, applying] = useActionState<NoBreakState, FormData>(applyNoBreakAction, {});
  const [ticked, setTicked] = React.useState<Set<string>>(
    () => new Set(preview.rows.filter((r) => r.preselected).map(rowKey)),
  );

  const chosen = preview.rows.filter((r) => ticked.has(rowKey(r)));
  const over6 = chosen.filter((r) => r.over6h).length;
  const chosenMinutes = minutes(chosen.reduce((s, r) => s + r.autoBreakMs, 0));

  const toggle = (key: string, on: boolean) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    React.startTransition(() => applyAction(data));
  };

  // After a successful run the table is out of date; show the result only.
  if (applyState.ok) {
    return (
      <p className="flex items-center gap-2 rounded-lg bg-lime/15 px-3 py-2 text-sm font-medium text-lime-dark">
        <Check className="h-4 w-4" />
        {applyState.message}
      </p>
    );
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">
            Vorschau: {preview.userName}, {dmy(preview.fromKey)} bis {dmy(preview.toKey)}
          </CardTitle>
          <div className="flex items-center gap-2">
            <Badge tone={preview.rows.length > 0 ? "lime" : "neutral"}>{preview.rows.length} Schicht(en) mit Pausenabzug</Badge>
            <Badge tone="neutral">{preview.skipped.length} übersprungen</Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {preview.exportedMonths.map((m) => (
          <p key={m} className="flex items-start gap-2 rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Für {formatMonth(`${m}-01`)} wurde bereits ein Lohnexport erstellt. Die Stunden ändern sich; die
              Lohnabrechnung braucht eine Korrektur.
            </span>
          </p>
        ))}

        {preview.rows.length === 0 && (
          <p className="py-4 text-center text-sm text-muted">
            In diesem Zeitraum gibt es keine Schicht, von der Minuten abgezogen wurden.
          </p>
        )}

        {preview.rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-black/10 text-left text-xs text-muted">
                  <th className="py-2 pr-3 font-medium" />
                  <th className="py-2 pr-3 font-medium">Tag</th>
                  <th className="py-2 pr-3 font-medium">Beginn–Ende</th>
                  <th className="py-2 pr-3 text-right font-medium">Pause erfasst</th>
                  <th className="py-2 pr-3 text-right font-medium">Abgezogen (Min.)</th>
                  <th className="py-2 pr-3 font-medium">Herkunft</th>
                  <th className="py-2 pr-3 text-right font-medium">Stunden vorher → nachher</th>
                  <th className="py-2 font-medium">§4 ArbZG</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => {
                  const key = rowKey(r);
                  return (
                    <tr key={key} className="border-b border-black/5 align-top">
                      <td className="py-1.5 pr-3">
                        <input
                          type="checkbox"
                          checked={ticked.has(key)}
                          onChange={(e) => toggle(key, e.target.checked)}
                          aria-label={`Schicht vom ${dmy(r.dayKey)} auswählen`}
                          className="h-4 w-4 rounded-sm border-black/20 text-teal"
                        />
                      </td>
                      <td className="py-1.5 pr-3 whitespace-nowrap">{dmy(r.dayKey)}</td>
                      <td className="py-1.5 pr-3 font-mono tabular-nums whitespace-nowrap">
                        {formatClock(r.start)}–{formatClock(r.end)}
                      </td>
                      <td className="py-1.5 pr-3 text-right font-mono tabular-nums">
                        {r.shortBreakRecorded ? (
                          <>
                            {minutes(r.recordedBreakMs)} Min.
                            <span className="block font-sans text-xs text-danger">Pause erfasst</span>
                          </>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                      <td className="py-1.5 pr-3 text-right font-mono tabular-nums">{minutes(r.autoBreakMs)}</td>
                      <td className="py-1.5 pr-3 text-muted">{r.origin}</td>
                      <td className="py-1.5 pr-3 text-right font-mono tabular-nums whitespace-nowrap">
                        {hours(r.workedMsBefore)} → {hours(r.workedMsAfter)}
                      </td>
                      <td className="py-1.5">
                        {r.over9h ? (
                          <Badge tone="warning">&gt; 9 Std.</Badge>
                        ) : r.over6h ? (
                          <Badge tone="warning">&gt; 6 Std.</Badge>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {preview.skipped.length > 0 && (
          <details className="rounded-xl bg-surface px-4 py-3">
            <summary className="cursor-pointer text-sm font-medium text-ink">
              {preview.skipped.length} übersprungene Schichten anzeigen
            </summary>
            <ul className="mt-2 grid gap-1 text-sm text-muted sm:grid-cols-2">
              {preview.skipped.map((s) => (
                <li key={`${s.dayKey}-${s.start.toISOString()}`}>
                  <span className="font-mono tabular-nums">{dmy(s.dayKey)}</span> {s.reason}
                </li>
              ))}
            </ul>
          </details>
        )}

        {preview.rows.length > 0 && (
          <form onSubmit={onSubmit} className="space-y-4 border-t border-black/10 pt-4">
            <input type="hidden" name="userId" value={preview.userId} />
            <input type="hidden" name="fromKey" value={preview.fromKey} />
            <input type="hidden" name="toKey" value={preview.toKey} />
            <input type="hidden" name="filter" value={preview.filter} />
            {chosen.flatMap((r) => r.entryIds).map((id) => (
              <input key={id} type="hidden" name="entryId" value={id} />
            ))}

            <p className="text-sm text-ink">
              {chosen.length} von {preview.rows.length} Schichten gewählt, {chosenMinutes} Min. Pausenabzug entfallen.
            </p>
            {over6 > 0 && (
              <p className="flex items-start gap-2 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-800">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {over6} {over6 === 1 ? "Schicht" : "Schichten"} über 6 Std. werden danach als Verstoß gegen §4 ArbZG
                  angezeigt.
                </span>
              </p>
            )}

            <Field
              label="Grund"
              htmlFor="p-reason"
              required
              info="Pflichtangabe. Wird an jedem geänderten Eintrag und im Änderungsprotokoll dauerhaft gespeichert."
            >
              <Textarea
                id="p-reason"
                name="reason"
                required
                minLength={3}
                maxLength={500}
                placeholder="z. B. Nachtrag laut Nachweis: an diesen Tagen wurde durchgearbeitet"
              />
            </Field>

            <label className="flex items-start gap-2 text-sm text-ink">
              <input
                type="checkbox"
                name="confirm"
                required
                className="mt-0.5 h-4 w-4 rounded-sm border-black/20 text-teal"
              />
              <span>Ich bestätige, dass an den gewählten Tagen keine Pause gemacht wurde.</span>
            </label>

            {applyState.error && (
              <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm font-medium text-danger">{applyState.error}</p>
            )}

            <div className="flex items-center justify-end">
              <Button type="submit" disabled={applying || chosen.length === 0}>
                Keine Pause bestätigen
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
