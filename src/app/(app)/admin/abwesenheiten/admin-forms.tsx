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
import { SubstituteOptions } from "@/components/substitute-change-form";
import { adminRecordAbsenceAction, decideAbsenceAction, type AdminAbsenceState } from "./actions";

export interface EmployeeOption {
  id: string;
  name: string;
}

/**
 * Approve a pending request, and name or change its substitute while doing so.
 * The select starts with the requested substitute. `substitutes` null means the
 * substitute feature is off: then only the approve button is shown.
 */
export function ApproveRequestForm({
  absenceId,
  currentId,
  required,
  substitutes,
  forwardingOffered,
  forwardMail,
}: {
  absenceId: string;
  currentId: string | null;
  required: boolean;
  substitutes: EmployeeOption[] | null;
  /** A mail provider can forward and the policy allows it (#93). */
  forwardingOffered: boolean;
  /** What the employee chose on the request. */
  forwardMail: boolean;
}) {
  const [value, setValue] = React.useState(currentId ?? "");
  return (
    <form action={decideAbsenceAction} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="absenceId" value={absenceId} />
      <input type="hidden" name="decision" value="approve" />
      {substitutes && (
        <>
          <label htmlFor={`approve-substitute-${absenceId}`} className="sr-only">
            Vertretung
          </label>
          <Select
            id={`approve-substitute-${absenceId}`}
            name="substituteUserId"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            required={required}
            className="h-8 w-auto min-w-40 text-xs"
          >
            <SubstituteOptions required={required} substitutes={substitutes} />
          </Select>
          {forwardingOffered && value !== "" && (
            <label htmlFor={`approve-forward-${absenceId}`} className="flex items-center gap-1.5 text-xs text-ink">
              {/* Posted with the box or not at all: the server then keeps or clears it. */}
              <input type="hidden" name="forwardMailSent" value="1" />
              <input
                id={`approve-forward-${absenceId}`}
                type="checkbox"
                name="forwardMail"
                defaultChecked={forwardMail}
                className="h-3.5 w-3.5 rounded-sm border-black/20 accent-lime"
              />
              Weiterleiten
            </label>
          )}
        </>
      )}
      <button className="inline-flex items-center gap-1 rounded-lg bg-lime px-3 py-1.5 text-xs font-semibold text-white hover:bg-lime-dark">
        <Check className="h-3.5 w-3.5" /> Genehmigen
      </button>
    </form>
  );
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

/** Value of the substitute select that means "use the employee's standard substitute". */
const USE_DEFAULT = "__default__";

export function AdminRecordForm({
  employees,
  todayKey,
  substitutesOn,
  forwardingOffered,
}: {
  employees: EmployeeOption[];
  todayKey: string;
  /** False when the substitute feature is switched off: the field is hidden. */
  substitutesOn: boolean;
  /** A mail provider can forward and the policy allows it (#93). */
  forwardingOffered: boolean;
}) {
  const [state, action, pending] = useActionState<AdminAbsenceState, FormData>(
    adminRecordAbsenceAction,
    {},
  );
  const [type, setType] = React.useState<AbsenceKind>("VACATION");
  const [userId, setUserId] = React.useState("");
  const [substitute, setSubstitute] = React.useState(USE_DEFAULT);
  // A person cannot substitute for themselves: offer everybody else.
  const substitutes = employees.filter((e) => e.id !== userId);

  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Mitarbeiter:in" htmlFor="r-user" required>
          <Select
            id="r-user"
            name="userId"
            required
            value={userId}
            onChange={(e) => {
              setUserId(e.target.value);
              // Drop a substitute picked earlier that is now the employee herself.
              if (substitute === e.target.value) setSubstitute(USE_DEFAULT);
            }}
          >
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
          info={`Beginn des Zeitraums. Gezählt werden nur vertragliche Arbeitstage, keine Wochenenden und Feiertage.`}
        >
          <Input id="r-start" name="startDate" type="date" defaultValue={todayKey} required />
        </Field>
        <Field label="Bis" htmlFor="r-end" required>
          <Input id="r-end" name="endDate" type="date" defaultValue={todayKey} required />
        </Field>
      </div>

      {substitutesOn && (
        <Field
          label="Vertretung"
          htmlFor="r-substitute"
          hint="optional"
          info="Ohne Auswahl gilt die Standard-Vertretung der Person. Die Vertretung wird nur mit den Daten des Zeitraums benachrichtigt."
        >
          {/* Without a name the field is not posted: the server then uses the standard substitute. */}
          <Select
            id="r-substitute"
            name={substitute === USE_DEFAULT ? undefined : "substituteUserId"}
            value={substitute}
            onChange={(e) => setSubstitute(e.target.value)}
          >
            <option value={USE_DEFAULT}>Standard-Vertretung verwenden</option>
            <option value="">Keine Vertretung</option>
            {substitutes.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
          {forwardingOffered && substitute !== "" && (
            <label className="mt-2 flex items-center gap-2.5 text-sm">
              <input
                id="r-forward"
                type="checkbox"
                name="forwardMail"
                defaultChecked
                className="h-4 w-4 rounded-sm border-black/20 accent-lime"
              />
              <span className="text-ink">
                E-Mails während der Abwesenheit an die Vertretung weiterleiten
                <span className="block text-xs text-muted">Die Vertretung sieht dann alle neuen E-Mails.</span>
              </span>
            </label>
          )}
        </Field>
      )}

      {HOURLY_KINDS.includes(type) && (
        <Field
          label="Nur stundenweise"
          htmlFor="r-hours"
          hint="optional, nur bei einem einzelnen Tag, z. B. 2,5 für einen Arzttermin"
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
          <InfoHint>{`Bestätigt, dass die Arbeitsunfähigkeitsbescheinigung vorliegt. Erst dann werden Krankheitstage im genehmigten Urlaub gutgeschrieben (§9 BUrlG).`}</InfoHint>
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
