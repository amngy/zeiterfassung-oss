"use client";

import * as React from "react";
import { useActionState } from "react";
import { CalendarPlus, Thermometer, Check } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { InfoHint } from "@/components/ui/info-hint";
import { Input, Select, Textarea } from "@/components/ui/input";
import {
  ABSENCE_EFFECT_TEXT,
  ABSENCE_KIND_HINT,
  ABSENCE_LABEL,
  ABSENCE_TREATMENT,
  HOURLY_KINDS,
  REQUESTABLE_KINDS,
} from "@/lib/time/absence-kinds";
import type { AbsenceKind } from "@/lib/time/types";
import type { SubstituteMode } from "@/lib/substitute-rules";
import { SubstituteOptions, type SubstituteOptionView } from "@/components/substitute-change-form";
import {
  recordSickDay,
  submitVacationRequest,
  type AbsenceFormState,
} from "./actions";

function Checkbox({
  name,
  label,
  hint,
  info,
}: {
  name: string;
  label: string;
  hint?: string;
  info?: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-black/10 bg-white px-3 py-2.5 text-sm">
      <label className="flex flex-1 items-start gap-2.5">
        <input
          type="checkbox"
          name={name}
          className="mt-0.5 h-4 w-4 rounded-sm border-black/20 text-lime accent-lime"
        />
        <span>
          <span className="font-medium text-ink">{label}</span>
          {hint && <span className="block text-xs text-muted">{hint}</span>}
        </span>
      </label>
      {info && <InfoHint>{info}</InfoHint>}
    </div>
  );
}

function Banner({ state }: { state: AbsenceFormState }) {
  if (state.ok) {
    return (
      <p className="flex items-start gap-2 rounded-lg bg-lime/15 px-3 py-2 text-sm font-medium text-lime-dark">
        <Check className="mt-0.5 h-4 w-4 shrink-0" />
        {state.message}
      </p>
    );
  }
  if (state.error) {
    return (
      <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm font-medium text-danger">
        {state.error}
      </p>
    );
  }
  return null;
}

/**
 * "E-Mails während der Abwesenheit an die Vertretung weiterleiten" (#93). Shown
 * only with a substitute and a mail provider that can forward. On by default.
 */
function ForwardCheckbox({ id }: { id: string }) {
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-black/10 bg-white px-3 py-2.5 text-sm">
      <label htmlFor={id} className="flex flex-1 items-start gap-2.5">
        <input
          id={id}
          type="checkbox"
          name="forwardMail"
          defaultChecked
          className="mt-0.5 h-4 w-4 rounded-sm border-black/20 accent-lime"
        />
        <span>
          <span className="font-medium text-ink">E-Mails während der Abwesenheit an die Vertretung weiterleiten</span>
          <span className="block text-xs text-muted">Die Vertretung sieht dann alle neuen E-Mails.</span>
        </span>
      </label>
    </div>
  );
}

export function VacationRequestForm({
  todayKey,
  maxKey,
  substitutes,
  defaultSubstituteId,
  modes,
  forwardingOffered,
}: {
  todayKey: string;
  maxKey: string;
  substitutes: SubstituteOptionView[];
  defaultSubstituteId: string | null;
  /** The substitute mode for VACATION and for every other kind. */
  modes: { vacation: SubstituteMode; other: SubstituteMode };
  /** A mail provider can forward and the policy allows it (#93). */
  forwardingOffered: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const [type, setType] = React.useState<AbsenceKind>("VACATION");
  const [startDate, setStartDate] = React.useState(todayKey);
  const [endDate, setEndDate] = React.useState(todayKey);
  const [substitute, setSubstitute] = React.useState(defaultSubstituteId ?? "");
  const retro = startDate < todayKey;
  // Only leave is limited in advance (until the end of next year).
  const max = type === "VACATION" ? maxKey : undefined;
  const hourly = HOURLY_KINDS.includes(type) && startDate === endDate;
  // The requirement follows the selected kind: only VACATION can be required.
  const substituteMode = type === "VACATION" ? modes.vacation : modes.other;
  const substituteRequired = substituteMode === "required";
  const [state, action, pending] = useActionState<AbsenceFormState, FormData>(
    submitVacationRequest,
    {},
  );

  return (
    <Card>
      <CardContent className="pt-5">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-2 text-left"
          aria-expanded={open}
        >
          <span className="flex items-center gap-2 text-base font-medium text-teal">
            <CalendarPlus className="h-4 w-4" />
            Urlaub &amp; Abwesenheit beantragen
          </span>
          <span className="text-sm text-muted">{open ? "schließen" : "öffnen"}</span>
        </button>

        {state.ok && <div className="mt-3"><Banner state={state} /></div>}

        {open && (
          <form action={action} className="mt-4 space-y-4">
            <Field
              label="Art"
              htmlFor="v-type"
              hint={`${ABSENCE_KIND_HINT[type] ? `${ABSENCE_KIND_HINT[type]} ` : ""}${ABSENCE_EFFECT_TEXT[ABSENCE_TREATMENT[type]]}`}
            >
              <Select
                id="v-type"
                name="type"
                value={type}
                onChange={(e) => setType(e.target.value as AbsenceKind)}
              >
                {REQUESTABLE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {ABSENCE_LABEL[k]}
                  </option>
                ))}
              </Select>
            </Field>
            {substituteMode !== "off" && (
              <Field
                label="Vertretung"
                htmlFor="v-substitute"
                required={substituteRequired}
                hint={substituteRequired ? "Pflichtfeld" : "optional"}
                info="Die Vertretung wird nur mit den Daten des Zeitraums benachrichtigt, nie mit der Art der Abwesenheit."
              >
                <Select
                  id="v-substitute"
                  name="substituteUserId"
                  value={substitute}
                  onChange={(e) => setSubstitute(e.target.value)}
                  required={substituteRequired}
                >
                  <SubstituteOptions required={substituteRequired} substitutes={substitutes} />
                </Select>
              </Field>
            )}
            {forwardingOffered && substitute !== "" && <ForwardCheckbox id="v-forward" />}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Von" htmlFor="v-start" required hint="Wochenenden und Feiertage zählen nicht">
                <Input
                  id="v-start"
                  name="startDate"
                  type="date"
                  value={startDate}
                  max={max}
                  onChange={(e) => {
                    setStartDate(e.target.value);
                    if (endDate < e.target.value) setEndDate(e.target.value);
                  }}
                  required
                />
              </Field>
              <Field label="Bis" htmlFor="v-end" required>
                <Input id="v-end" name="endDate" type="date" value={endDate} max={max} onChange={(e) => setEndDate(e.target.value)} required />
              </Field>
            </div>
            {hourly && (
              <Field
                label="Nur stundenweise"
                htmlFor="v-hours"
                hint="optional, z. B. 2,5 für einen Arzttermin; leer = ganzer/halber Tag"
                className="max-w-xs"
              >
                <Input id="v-hours" name="hours" inputMode="decimal" placeholder="Stunden" />
              </Field>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Checkbox name="halfDayStart" label="Erster Tag halbtags" hint="z. B. nachmittags frei" />
              <Checkbox name="halfDayEnd" label="Letzter Tag halbtags" />
            </div>
            {retro && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Der Zeitraum liegt in der Vergangenheit. Bitte unten begründen, warum der Urlaub
                nachträglich beantragt wird.
              </p>
            )}
            <Field
              label={retro ? "Begründung" : "Anmerkung"}
              htmlFor="v-note"
              hint={retro ? undefined : "optional"}
              required={retro}
            >
              <Textarea
                id="v-note"
                name="note"
                required={retro}
                placeholder={retro ? "z. B. Antrag vergessen, mit Frau X abgesprochen" : "z. B. Familienurlaub"}
              />
            </Field>
            {!state.ok && <Banner state={state} />}
            <div className="flex items-center justify-end gap-1.5">
              <Button type="submit" disabled={pending}>
                Antrag einreichen
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

export function SickRecordForm({
  todayKey,
  substitutes,
  defaultSubstituteId,
  substituteMode,
  forwardingOffered,
}: {
  todayKey: string;
  substitutes: SubstituteOptionView[];
  defaultSubstituteId: string | null;
  substituteMode: SubstituteMode;
  /** A mail provider can forward and the policy allows it (#93). */
  forwardingOffered: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const [substitute, setSubstitute] = React.useState(defaultSubstituteId ?? "");
  const [state, action, pending] = useActionState<AbsenceFormState, FormData>(
    recordSickDay,
    {},
  );

  return (
    <Card>
      <CardContent className="pt-5">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-2 text-left"
          aria-expanded={open}
        >
          <span className="flex items-center gap-2 text-base font-medium text-teal">
            <Thermometer className="h-4 w-4" />
            Krankheit melden
          </span>
          <span className="text-sm text-muted">{open ? "schließen" : "öffnen"}</span>
        </button>

        {state.ok && <div className="mt-3"><Banner state={state} /></div>}

        {open && (
          <form action={action} className="mt-4 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Von" htmlFor="s-start" required>
                <Input id="s-start" name="startDate" type="date" defaultValue={todayKey} required />
              </Field>
              <Field
                label="Bis"
                htmlFor="s-end"
                required
              >
                <Input id="s-end" name="endDate" type="date" defaultValue={todayKey} required />
              </Field>
            </div>
            <p className="text-sm text-muted">
              Ab dem 4. Krankheitstag ist eine ärztliche Bescheinigung nötig. Bei gesetzlich
              Versicherten ruft die Verwaltung die eAU ab. Krankheitstage im genehmigten Urlaub
              werden dann gutgeschrieben.
            </p>
            {substituteMode !== "off" && (
              <Field label="Vertretung" htmlFor="s-substitute" hint="optional">
                {/* Always posted: an empty choice means nobody. */}
                <Select
                  id="s-substitute"
                  name="substituteUserId"
                  value={substitute}
                  onChange={(e) => setSubstitute(e.target.value)}
                >
                  <SubstituteOptions required={false} substitutes={substitutes} />
                </Select>
              </Field>
            )}
            {forwardingOffered && substitute !== "" && <ForwardCheckbox id="s-forward" />}
            <Field label="Anmerkung" htmlFor="s-note" hint="optional">
              <Textarea id="s-note" name="note" />
            </Field>
            {!state.ok && <Banner state={state} />}
            <div className="flex items-center justify-end gap-1.5">
              <Button type="submit" variant="secondary" disabled={pending}>
                Krankheit erfassen
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
