"use client";

import * as React from "react";
import { useActionState } from "react";
import { PencilLine, Check } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { submitCorrection, type CorrectionFormState } from "./correction-actions";

/** A work entry of the viewed day, with its break as it stands, for prefilling. */
export interface CorrectableEntry {
  id: string;
  startLocal: string; // "YYYY-MM-DDTHH:mm" Berlin wall-clock
  endLocal: string;
  label: string;
  /** The recorded break inside it, if exactly one; null when none was recorded. */
  breakStartLocal: string | null;
  breakEndLocal: string | null;
  /** It was already confirmed that this shift had no break. */
  noBreak: boolean;
}

/**
 * Correct or add a WORK time, and say what the break was.
 *
 * There is deliberately no "Art" choice: a break is never booked as an entry
 * of its own here. It is part of the work time — taken (from–to) or not taken.
 * Booking "the break" separately is how "I had no break" used to end up as a
 * six-hour break request that, once approved, wiped out the working day.
 */
export function CorrectionForm({
  dayKey,
  entries,
  initialEntryId,
}: {
  dayKey: string;
  entries: CorrectableEntry[];
  /** Open the form with this work entry selected (from the day's break hint). */
  initialEntryId?: string;
}) {
  const initial = entries.find((e) => e.id === initialEntryId);
  const [open, setOpen] = React.useState(!!initial);
  const [state, action, pending] = useActionState<CorrectionFormState, FormData>(submitCorrection, {});

  const [target, setTarget] = React.useState(initial?.id ?? "");
  const [start, setStart] = React.useState(initial?.startLocal ?? `${dayKey}T09:00`);
  const [end, setEnd] = React.useState(initial?.endLocal ?? `${dayKey}T17:00`);
  // Intentionally unanswered at first — the point is that somebody says so.
  const [hasBreak, setHasBreak] = React.useState<"" | "yes" | "no">("");
  const [breakStart, setBreakStart] = React.useState(initial?.breakStartLocal ?? `${dayKey}T12:30`);
  const [breakEnd, setBreakEnd] = React.useState(initial?.breakEndLocal ?? `${dayKey}T13:00`);

  function onPickTarget(id: string) {
    setTarget(id);
    const e = entries.find((x) => x.id === id);
    if (e) {
      setStart(e.startLocal);
      setEnd(e.endLocal);
      if (e.breakStartLocal && e.breakEndLocal) {
        setBreakStart(e.breakStartLocal);
        setBreakEnd(e.breakEndLocal);
      }
    }
    setHasBreak("");
  }

  return (
    <Card id="korrektur">
      <CardContent className="pt-5">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-2 text-left"
          aria-expanded={open}
        >
          <span className="flex items-center gap-2 text-base font-medium text-teal">
            <PencilLine className="h-4 w-4" />
            Arbeitszeit korrigieren oder nachtragen
          </span>
          <span className="text-sm text-muted">{open ? "schließen" : "öffnen"}</span>
        </button>

        {state.ok && (
          <p className="mt-3 flex items-center gap-2 rounded-lg bg-lime/15 px-3 py-2 text-sm font-medium text-lime-dark">
            <Check className="h-4 w-4" />
            {state.applied
              ? "Zeit geändert. Der bisherige Wert bleibt als ersetzte Version im Protokoll."
              : "Korrektur eingereicht. Bis die Verwaltung entschieden hat, bleibt die erfasste Zeit, wie sie ist."}
          </p>
        )}

        {open && (
          <form action={action} className="mt-4 space-y-4">
            <Field label="Arbeitszeit" htmlFor="timeEntryId">
              <Select id="timeEntryId" name="timeEntryId" value={target} onChange={(e) => onPickTarget(e.target.value)}>
                <option value="">Vergessene Arbeitszeit nachtragen</option>
                {entries.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.label} korrigieren
                  </option>
                ))}
              </Select>
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Beginn" htmlFor="start" required>
                <Input id="start" name="start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
              </Field>
              <Field label="Ende" htmlFor="end" required>
                <Input id="end" name="end" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
              </Field>
            </div>

            <fieldset className="space-y-3 rounded-xl bg-surface p-4">
              <legend className="sr-only">Pause</legend>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <span className="text-sm font-medium text-ink">
                  Pause in dieser Zeit? <span className="text-danger">*</span>
                </span>
                <div className="flex items-center gap-4">
                  {(
                    [
                      ["yes", "Ja, von – bis"],
                      ["no", "Nein, keine Pause"],
                    ] as const
                  ).map(([value, label]) => (
                    <label key={value} className="inline-flex items-center gap-1.5 text-sm text-ink">
                      <input
                        type="radio"
                        name="hasBreak"
                        value={value}
                        checked={hasBreak === value}
                        onChange={() => setHasBreak(value)}
                        required
                        className="h-4 w-4 border-black/20 text-teal"
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </div>

              {hasBreak === "yes" && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Pause von" htmlFor="breakStart" required>
                    <Input
                      id="breakStart"
                      name="breakStart"
                      type="datetime-local"
                      value={breakStart}
                      onChange={(e) => setBreakStart(e.target.value)}
                      required
                    />
                  </Field>
                  <Field label="Pause bis" htmlFor="breakEnd" required>
                    <Input
                      id="breakEnd"
                      name="breakEnd"
                      type="datetime-local"
                      value={breakEnd}
                      onChange={(e) => setBreakEnd(e.target.value)}
                      required
                    />
                  </Field>
                </div>
              )}

              <p className="text-xs text-muted">
                {hasBreak === "no"
                  ? "Es wird keine Pause abgezogen. Über 6 Stunden Arbeit ohne Pause erhält der Tag einen Arbeitszeit-Hinweis (§4 ArbZG)."
                  : "Diese Angabe ersetzt die für diese Arbeitszeit erfassten oder automatisch angesetzten Pausen."}
              </p>
            </fieldset>

            <Field label="Grund" htmlFor="reason" required>
              <Textarea
                id="reason"
                name="reason"
                required
                placeholder="z. B. Ausstempeln vergessen, tatsächliches Ende war 17:00"
              />
            </Field>

            {state.error && (
              <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm font-medium text-danger">{state.error}</p>
            )}

            <div className="flex justify-end">
              <Button type="submit" disabled={pending}>
                Korrektur einreichen
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
