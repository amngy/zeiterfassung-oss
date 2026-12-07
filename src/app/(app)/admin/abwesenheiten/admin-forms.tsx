"use client";

import * as React from "react";
import { useActionState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { InfoHint } from "@/components/ui/info-hint";
import { Input, Select, Textarea } from "@/components/ui/input";
import {
  ABSENCE_EFFECT_TEXT,
  ABSENCE_KIND_HINT,
  ABSENCE_KINDS,
  ABSENCE_LABEL,
  ABSENCE_TREATMENT,
  HOURLY_KINDS,
} from "@/lib/time/absence-kinds";
import type { AbsenceKind } from "@/lib/time/types";
import { adminRecordAbsenceAction, type AdminAbsenceState } from "./actions";

export interface EmployeeOption {
  id: string;
  name: string;
}

function Banner({ state }: { state: AdminAbsenceState }) {
  if (state.ok) {
    return (
      <p className="flex items-center gap-2 rounded-lg bg-lime/15 px-3 py-2 text-sm font-medium text-lime-dark">
        <Check className="h-4 w-4" />
        {state.message}
      </p>
    );
  }
  if (state.error) {
    return (
      <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm font-medium text-danger">{state.error}</p>
    );
  }
  return null;
}

export function AdminRecordForm({
  employees,
  todayKey,
}: {
  employees: EmployeeOption[];
  todayKey: string;
}) {
  const [state, action, pending] = useActionState<AdminAbsenceState, FormData>(
    adminRecordAbsenceAction,
    {},
  );
  const [type, setType] = React.useState<AbsenceKind>("VACATION");

  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Mitarbeiter:in" htmlFor="r-user" required>
          <Select id="r-user" name="userId" required defaultValue="">
            <option value="" disabled>
              Bitte wählen
            </option>
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Art"
          htmlFor="r-type"
          hint={`${ABSENCE_KIND_HINT[type] ? `${ABSENCE_KIND_HINT[type]} ` : ""}${ABSENCE_EFFECT_TEXT[ABSENCE_TREATMENT[type]]}`}
        >
          <Select
            id="r-type"
            name="type"
            value={type}
            onChange={(e) => setType(e.target.value as AbsenceKind)}
          >
            {ABSENCE_KINDS.map((k) => (
              <option key={k} value={k}>
                {ABSENCE_LABEL[k]}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Von"
          htmlFor="r-start"
          required
          info={`Beginn des Zeitraums. Gezählt werden nur vertragliche Arbeitstage; Wochenenden und Feiertage werden automatisch ausgeschlossen.`}
        >
          <Input id="r-start" name="startDate" type="date" defaultValue={todayKey} required />
        </Field>
        <Field label="Bis" htmlFor="r-end" required>
          <Input id="r-end" name="endDate" type="date" defaultValue={todayKey} required />
        </Field>
      </div>

      {HOURLY_KINDS.includes(type) && (
        <Field
          label="Nur stundenweise"
          htmlFor="r-hours"
          hint="optional, nur bei einem einzelnen Tag — z. B. 2,5 für einen Arzttermin"
          className="max-w-xs"
        >
          <Input id="r-hours" name="hours" inputMode="decimal" placeholder="Stunden" />
        </Field>
      )}

      {type !== "SICK" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex items-center gap-1.5">
            <label className="flex items-center gap-2.5 text-sm">
              <input type="checkbox" name="halfDayStart" className="h-4 w-4 rounded-sm border-black/20 accent-lime" />
              <span className="text-ink">Erster Tag halbtags</span>
            </label>
          </div>
          <div className="flex items-center gap-1.5">
            <label className="flex items-center gap-2.5 text-sm">
              <input type="checkbox" name="halfDayEnd" className="h-4 w-4 rounded-sm border-black/20 accent-lime" />
              <span className="text-ink">Letzter Tag halbtags</span>
            </label>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-1.5">
          <label className="flex items-center gap-2.5 text-sm">
            <input type="checkbox" name="sickNoteOnFile" className="h-4 w-4 rounded-sm border-black/20 accent-lime" />
            <span className="text-ink">AU-Bescheinigung liegt vor</span>
          </label>
          <InfoHint>{`Bestätigt eine vorliegende Arbeitsunfähigkeitsbescheinigung. Nur damit können Krankheitstage, die in einen genehmigten Urlaub fallen, dem Urlaubskonto gutgeschrieben werden (§9 BUrlG).`}</InfoHint>
        </div>
      )}

      <Field label="Anmerkung" htmlFor="r-note" hint="optional">
        <Textarea id="r-note" name="note" />
      </Field>
      <Banner state={state} />
      <p className="text-xs text-muted">
        Ein Verwaltungseintrag gilt als Entscheidung und wird direkt verbucht (und protokolliert).
      </p>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          Eintragen
        </Button>
      </div>
    </form>
  );
}
