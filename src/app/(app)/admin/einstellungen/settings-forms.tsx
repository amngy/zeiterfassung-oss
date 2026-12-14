"use client";

import * as React from "react";
import { useActionState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { InfoHint } from "@/components/ui/info-hint";
import { Input, Select } from "@/components/ui/input";
import type { AppSettings, BreakPolicy, MinorRuleProfile, RuleProfile } from "@/lib/settings";
import type { SubstituteMode } from "@/lib/substitute-rules";
import {
  deletePlannedVersionAction,
  saveGeneralAction,
  saveRuleProfileAction,
  saveMinorRuleProfileAction,
  saveBreakPolicyAction,
  saveCorrectionPolicyAction,
  savePunchPolicyAction,
  saveOvertimeLimitsAction,
  saveCalendarFeedAction,
  saveSsoPolicyAction,
  saveNotificationPolicyAction,
  saveSubstitutePolicyAction,
  type SettingsState,
} from "./actions";

export function Banner({ state }: { state: SettingsState }) {
  if (state.ok) {
    return (
      <p className="flex items-center gap-2 rounded-lg bg-lime/15 px-3 py-2 text-sm font-medium text-lime-dark">
        <Check className="h-4 w-4" /> {state.message}
      </p>
    );
  }
  if (state.error) {
    return <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm font-medium text-danger">{state.error}</p>;
  }
  return null;
}

function Check2({
  name,
  label,
  defaultChecked,
  info,
}: {
  name: string;
  label: string;
  defaultChecked?: boolean;
  info?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <label className="flex items-center gap-2.5 text-sm">
        <input type="checkbox" name={name} defaultChecked={defaultChecked} className="h-4 w-4 rounded-sm border-black/20 accent-lime" />
        <span className="text-ink">{label}</span>
      </label>
      {info && <InfoHint>{info}</InfoHint>}
    </div>
  );
}

function SaveButton({ pending }: { pending: boolean }) {
  return (
    <div className="flex justify-end">
      <Button type="submit" disabled={pending}>
        Speichern
      </Button>
    </div>
  );
}

const BUNDESLAENDER: [string, string][] = [
  ["BW", "Baden-Württemberg"], ["BY", "Bayern"], ["BE", "Berlin"], ["BB", "Brandenburg"],
  ["HB", "Bremen"], ["HH", "Hamburg"], ["HE", "Hessen"], ["MV", "Mecklenburg-Vorpommern"],
  ["NI", "Niedersachsen"], ["NW", "Nordrhein-Westfalen"], ["RP", "Rheinland-Pfalz"],
  ["SL", "Saarland"], ["SN", "Sachsen"], ["ST", "Sachsen-Anhalt"], ["SH", "Schleswig-Holstein"],
  ["TH", "Thüringen"],
];

export function GeneralForm({ s }: { s: AppSettings }) {
  const [state, action, pending] = useActionState<SettingsState, FormData>(saveGeneralAction, {});
  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Firmenname (für Nachweise und Schreiben)" htmlFor="g-name" required>
          <Input id="g-name" name="companyName" defaultValue={s.companyName} required />
        </Field>
        <Field
          label="Bundesland (Feiertage)"
          htmlFor="g-region"
          required
          hint="gilt für alle ohne eigenes Bundesland"
        >
          <Select id="g-region" name="defaultBundesland" defaultValue={s.defaultBundesland}>
            {BUNDESLAENDER.map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label="Standardurlaub (Tage bei 5-Tage-Woche)"
          htmlFor="g-vac"
          required
          hint="Vorschlag für neue Personen; mind. 20"
        >
          <Input id="g-vac" name="defaultVacationDays" type="number" step="0.5" min={0} max={365} defaultValue={s.defaultVacationDays} />
        </Field>
        <Field label="Übertrag verfällt am: Tag" htmlFor="g-cod" required>
          <Input id="g-cod" name="carryOverCutoffDay" type="number" min={1} max={31} defaultValue={s.carryOverCutoffDay} />
        </Field>
        <Field
          label="Monat"
          htmlFor="g-com"
          required
          hint="üblich 31.03."
          info={`Bis zu diesem Stichtag muss übertragener Urlaub genommen sein (§7 Abs. 3 BUrlG); er steht im Hinweisschreiben. Urlaub verfällt nur, wenn die Person rechtzeitig und konkret darauf hingewiesen wurde. Ein Verfall wird bei der Person gebucht.`}
        >
          <Input id="g-com" name="carryOverCutoffMonth" type="number" min={1} max={12} defaultValue={s.carryOverCutoffMonth} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Aufbewahrungsfrist (Jahre)"
          htmlFor="g-ret"
          required
          hint="ArbZG/MiLoG ≥ 2, Sozialversicherung ≈ 4"
          info={`Gerechnet ab Ende des Kalenderjahres. Gelöscht wird nur nach Bestätigung unter Aufbewahrung. Andere Fristen: Lohnkonto 6 Jahre (§41 EStG), Buchungsbelege 8 Jahre (§147 AO). Mit der Steuerberatung abstimmen.`}
        >
          <Input id="g-ret" name="retentionYears" type="number" min={2} max={30} defaultValue={s.retentionYears} />
        </Field>
        <Field label="AU nötig ab Krankheitstag" htmlFor="g-au" required hint="EFZG §5: spätestens ab Tag 4">
          <Input id="g-au" name="auRequiredFromDay" type="number" min={1} max={14} defaultValue={s.auRequiredFromDay} />
        </Field>
      </div>
      <Banner state={state} />
      <SaveButton pending={pending} />
    </form>
  );
}

/** One version of a rating setting, for the history list. */
export interface VersionRow {
  effectiveFrom: string; // "YYYY-MM-DD"
  label: string; // human summary
  planned: boolean; // takes effect in the future
}

/** "Gültig ab" + the history of a date-effective setting. */
function EffectiveFrom({
  idPrefix,
  todayKey,
  settingKey,
  versions,
}: {
  idPrefix: string;
  todayKey: string;
  settingKey: string;
  versions: VersionRow[];
}) {
  return (
    <div className="space-y-3 rounded-xl bg-surface p-4">
      <Field
        label="Gilt ab"
        htmlFor={`${idPrefix}-from`}
        required
        hint="frühere Tage bleiben wie berechnet"
        className="max-w-xs"
      >
        <Input id={`${idPrefix}-from`} name="effectiveFrom" type="date" defaultValue={todayKey} required />
      </Field>
      {versions.length > 0 && (
        <ul className="space-y-1 text-xs text-muted">
          {versions.map((v) => (
            <li key={v.effectiveFrom} className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-ink">
                {v.effectiveFrom === "2000-01-01" ? "von Anfang an" : `ab ${v.effectiveFrom.split("-").reverse().join(".")}`}
              </span>
              <span>{v.label}</span>
              {v.planned && (
                <button
                  type="submit"
                  formAction={deletePlannedVersionAction}
                  name="withdrawFrom"
                  value={v.effectiveFrom}
                  formNoValidate
                  className="text-danger hover:underline"
                >
                  geplante Änderung zurücknehmen
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <input type="hidden" name="key" value={settingKey} />
    </div>
  );
}

// Rendered twice on one page (standard and JArbSchG profile), so every id is
// prefixed per form, otherwise a label in the second form focuses the first.
export function RuleProfileForm({
  p,
  minor,
  todayKey,
  versions,
}: {
  p: RuleProfile | MinorRuleProfile;
  minor?: boolean;
  todayKey: string;
  versions: VersionRow[];
}) {
  const [state, action, pending] = useActionState<SettingsState, FormData>(
    minor ? saveMinorRuleProfileAction : saveRuleProfileAction,
    {},
  );
  const id = (name: string) => `${minor ? "rp-minor" : "rp"}-${name}`;
  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label="Max. Stunden / Tag"
          htmlFor={id("md")}
          hint={minor ? "JArbSchG §8: 8" : "ArbZG §3: 10 (8 im Schnitt)"}
        >
          <Input id={id("md")} name="maxHoursPerDay" type="number" step="0.5" min={1} max={24} defaultValue={p.maxHoursPerDay} />
        </Field>
        {minor && (
          <Field label="Max. Stunden / Woche" htmlFor={id("mw")} hint="JArbSchG §8: 40">
            <Input
              id={id("mw")}
              name="maxHoursPerWeek"
              type="number"
              step="0.5"
              min={1}
              max={80}
              defaultValue={(p as MinorRuleProfile).maxHoursPerWeek}
            />
          </Field>
        )}
        <Field label="Mindestruhezeit (Std)" htmlFor={id("rest")} hint={minor ? "JArbSchG §13: 12" : "ArbZG §5: 11"}>
          <Input id={id("rest")} name="minRestHours" type="number" step="0.5" min={0} max={24} defaultValue={p.minRestHours} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-4">
        <Field label="Pause ab (Std)" htmlFor={id("b1a")} hint={minor ? "4,5" : "über 6"}>
          <Input id={id("b1a")} name="break1AfterHours" type="number" step="0.5" min={0} max={24} defaultValue={p.break1AfterHours} />
        </Field>
        <Field label="… Minuten" htmlFor={id("b1m")} hint="30">
          <Input id={id("b1m")} name="break1Minutes" type="number" min={0} max={240} defaultValue={p.break1Minutes} />
        </Field>
        <Field label="Längere Pause ab (Std)" htmlFor={id("b2a")} hint={minor ? "6" : "über 9"}>
          <Input id={id("b2a")} name="break2AfterHours" type="number" step="0.5" min={0} max={24} defaultValue={p.break2AfterHours} />
        </Field>
        <Field label="… Minuten" htmlFor={id("b2m")} hint={minor ? "60" : "45"}>
          <Input id={id("b2m")} name="break2Minutes" type="number" min={0} max={240} defaultValue={p.break2Minutes} />
        </Field>
      </div>
      <EffectiveFrom
        idPrefix={id("v")}
        todayKey={todayKey}
        settingKey={minor ? "minorRuleProfile" : "ruleProfile"}
        versions={versions}
      />
      <Banner state={state} />
      <SaveButton pending={pending} />
    </form>
  );
}

export function BreakPolicyForm({
  b,
  todayKey,
  versions,
}: {
  b: BreakPolicy;
  todayKey: string;
  versions: VersionRow[];
}) {
  const [state, action, pending] = useActionState<SettingsState, FormData>(saveBreakPolicyAction, {});
  return (
    <form action={action} className="space-y-4">
      <Check2 name="enabled" label="Pausenautomatik einschalten" defaultChecked={b.enabled} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Feste Pause (Minuten)"
          htmlFor="bp-fix"
          hint="0 = gesetzliches Minimum"
          info={`Wird angesetzt, wenn zu wenig Pause erfasst ist. Mindestens das gesetzliche Minimum, aber nie so viel, dass die Arbeitszeit unter die Pflichtschwelle fällt (6:05 Std. → 6:00, ab 6:30 die vollen 30 Min.). Wer bestätigt, keine Pause gemacht zu haben, bekommt nichts abgezogen.`}
        >
          <Input id="bp-fix" name="fixedMinutes" type="number" min={0} max={240} defaultValue={b.fixedMinutes} />
        </Field>
        <Field
          label="Nie beendete Pause (Minuten)"
          htmlFor="bp-unf"
          hint="0 = nicht ansetzen"
          info={`Länge, mit der eine begonnene, nie beendete Pause zählt (erst nach Ende der Arbeitssitzung).`}
        >
          <Input id="bp-unf" name="unfinishedBreakMinutes" type="number" min={0} max={240} defaultValue={b.unfinishedBreakMinutes} />
        </Field>
      </div>
      <EffectiveFrom idPrefix="bp-v" todayKey={todayKey} settingKey="breakPolicy" versions={versions} />
      <Banner state={state} />
      <SaveButton pending={pending} />
    </form>
  );
}

export function CorrectionPolicyForm({ s }: { s: AppSettings }) {
  const [state, action, pending] = useActionState<SettingsState, FormData>(saveCorrectionPolicyAction, {});
  const c = s.correctionPolicy;
  return (
    <form action={action} className="space-y-4">
      <Check2
        name="allowSelfCreate"
        label="Mitarbeitende dürfen eigene Zeiten nachtragen und korrigieren"
        defaultChecked={c.allowSelfCreate}
      />
      <Check2
        name="selfCorrectionRequiresApproval"
        label="Eigene Korrekturen brauchen eine Freigabe (empfohlen)"
        defaultChecked={c.selfCorrectionRequiresApproval}
        info={`Aus: Korrekturen der eigenen Zeiten wirken sofort: weiterhin versioniert, begründet und protokolliert, aber ohne Vier-Augen-Prinzip.`}
      />
      <Field
        label="Korrekturen durch Mitarbeitende bis … Tage zurück"
        htmlFor="cp-lock"
        hint="0 = unbegrenzt"
        className="max-w-xs"
        info={`Ältere Einträge können Mitarbeitende nicht mehr selbst korrigieren, z. B. 30, damit abgerechnete Monate unverändert bleiben. Ein nie beendeter Eintrag lässt sich immer abschließen; die Verwaltung kann jederzeit korrigieren.`}
      >
        <Input id="cp-lock" name="lockAfterDays" type="number" min={0} max={3650} defaultValue={c.lockAfterDays} />
      </Field>
      <Banner state={state} />
      <SaveButton pending={pending} />
    </form>
  );
}

export function PunchPolicyForm({ s }: { s: AppSettings }) {
  const [state, action, pending] = useActionState<SettingsState, FormData>(savePunchPolicyAction, {});
  return (
    <form action={action} className="space-y-4">
      <Check2
        name="recordDeviceType"
        label="Gerätetyp beim Stempeln erfassen"
        defaultChecked={s.punchPolicy.recordDeviceType}
        info={`Speichert grob „iPhone · Safari“ o. ä., ohne Gerätekennung oder Standort. Ein Hinweis, kein Beweis. Mitbestimmungspflichtig (§87 Abs. 1 Nr. 6 BetrVG); Beschäftigte vorab informieren (Art. 13 DSGVO).`}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Prüfen, wenn per Web ausgestempelt und mehr als … Minuten über Soll"
          htmlFor="pp-review"
          hint="0 = aus"
          info={`Solche Tage erscheinen unter Korrekturen zum Prüfen; es wird nichts geändert. Mitbestimmungspflichtig (§87 Abs. 1 Nr. 6 BetrVG).`}
        >
          <Input id="pp-review" name="reviewRemoteOvertimeMinutes" type="number" min={0} max={600} step={1} defaultValue={s.punchPolicy.reviewRemoteOvertimeMinutes} />
        </Field>
        <Field label="Gerätetyp löschen nach (Monaten)" htmlFor="pp-device-months" hint="1–24">
          <Input id="pp-device-months" name="deviceLabelMonths" type="number" min={1} max={24} step={1} defaultValue={s.punchPolicy.deviceLabelMonths} />
        </Field>
      </div>
      <Banner state={state} />
      <SaveButton pending={pending} />
    </form>
  );
}

export function OvertimeLimitsForm({ s }: { s: AppSettings }) {
  const [state, action, pending] = useActionState<SettingsState, FormData>(saveOvertimeLimitsAction, {});
  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Obergrenze (Plusstunden)" htmlFor="ot-cap" hint="0 = keine">
          <Input id="ot-cap" name="capHours" type="number" min={0} max={2000} step={1} defaultValue={s.overtimeLimits.capHours} />
        </Field>
        <Field label="Untergrenze (Minusstunden, positiv eingeben)" htmlFor="ot-floor" hint="0 = keine">
          <Input id="ot-floor" name="floorHours" type="number" min={0} max={2000} step={1} defaultValue={s.overtimeLimits.floorHours} />
        </Field>
      </div>
      <Banner state={state} />
      <SaveButton pending={pending} />
    </form>
  );
}

const SUBSTITUTE_CHOICES: { value: SubstituteMode; label: string; hint: string }[] = [
  { value: "required", label: "Pflicht bei Urlaub", hint: "Bei Urlaubsanträgen muss eine Vertretung gewählt werden." },
  { value: "optional", label: "Optional", hint: "Die Vertretung kann bei Urlaub und Krankheit frei bleiben." },
  { value: "off", label: "Aus", hint: "Keine Vertretung: Das Feld ist ausgeblendet, nichts wird gespeichert." },
];

export function SubstitutePolicyForm({ s }: { s: AppSettings }) {
  const [state, action, pending] = useActionState<SettingsState, FormData>(saveSubstitutePolicyAction, {});
  const current = s.substitutePolicy.vacation;
  return (
    <form action={action} className="space-y-4">
      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-medium text-ink">Vertretung bei Urlaub</legend>
        {SUBSTITUTE_CHOICES.map((c) => (
          <label
            key={c.value}
            className="flex items-start gap-2.5 rounded-xl border border-black/10 bg-white px-3 py-2.5 text-sm"
          >
            <input
              type="radio"
              name="vacation"
              value={c.value}
              defaultChecked={current === c.value}
              className="mt-0.5 h-4 w-4 border-black/20 accent-lime"
            />
            <span>
              <span className="font-medium text-ink">{c.label}</span>
              <span className="block text-xs text-muted">{c.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="text-xs text-muted">
        Die Vertretung wird nur mit den Daten des Zeitraums benachrichtigt, nie mit der Art der Abwesenheit.
      </p>
      <Banner state={state} />
      <SaveButton pending={pending} />
    </form>
  );
}

export function CalendarFeedForm({ s }: { s: AppSettings }) {
  const [state, action, pending] = useActionState<SettingsState, FormData>(saveCalendarFeedAction, {});
  return (
    <form action={action} className="space-y-4">
      <Check2
        name="teamForEmployees"
        label="Mitarbeitende erhalten den Team-Kalender"
        defaultChecked={s.calendarFeed.teamForEmployees}
        info="Aus: Mitarbeitende sehen in ihrem Kalender-Abo nur die eigenen Abwesenheiten. An: Sie sehen Name und Zeitraum aller aktiven Mitarbeitenden. Der Kalender enthält nie Art, Notiz oder Stunden einer Abwesenheit. Er verlässt die Anwendung (Outlook, Google); Beschäftigte vorab informieren (Art. 13 DSGVO)."
      />
      <Check2
        name="labelVacation"
        label="Urlaub im Kalender als „Urlaub“ benennen"
        defaultChecked={s.calendarFeed.labelVacation}
        info="Aus: Jeder Eintrag heißt „abwesend“. An: Urlaub heißt „Urlaub“, alles andere „abwesend“. Dann lässt sich aus „abwesend“ schließen, dass es kein Urlaub ist. Vorher mit der oder dem Datenschutzbeauftragten und dem Betriebsrat abstimmen."
      />
      <Banner state={state} />
      <SaveButton pending={pending} />
    </form>
  );
}

export function SsoPolicyForm({ s }: { s: AppSettings }) {
  const [state, action, pending] = useActionState<SettingsState, FormData>(saveSsoPolicyAction, {});
  return (
    <form action={action} className="space-y-4">
      <Check2
        name="passwordLoginAdminOnly"
        label="Passwort-Login nur für Administration"
        defaultChecked={s.ssoPolicy.passwordLoginAdminOnly}
        info="Aus: Alle können sich weiterhin mit Passwort anmelden. An: Nur Konten mit Verwaltungsrechten melden sich mit Passwort an (Notzugang), alle anderen nur über Single Sign-on. Erst einschalten, wenn die Beschäftigten ihre Konten verknüpft haben: wer noch nicht verknüpft ist, kann sich sonst nicht anmelden. Bereits angemeldete Sitzungen bleiben bestehen."
      />
      <Banner state={state} />
      <SaveButton pending={pending} />
    </form>
  );
}

export function NotificationPolicyForm({ s }: { s: AppSettings }) {
  const [state, action, pending] = useActionState<SettingsState, FormData>(saveNotificationPolicyAction, {});
  const p = s.notificationPolicy;
  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label="Offener Eintrag ab (Stunden)"
          htmlFor="np-open"
          info="Ein Arbeitseintrag ohne Ende, der länger läuft, löst eine Erinnerung an die Person aus (einmal pro Tag)."
        >
          <Input id="np-open" name="openEntryHours" type="number" min={1} max={48} step={1} defaultValue={p.openEntryHours} />
        </Field>
        <Field
          label="Anträge überfällig nach (Arbeitstagen)"
          htmlFor="np-overdue"
          info="Anträge auf Abwesenheit oder Korrektur, die so lange unentschieden sind, werden der Administration einmal pro Tag in Erinnerung gerufen."
        >
          <Input id="np-overdue" name="overdueDays" type="number" min={1} max={30} step={1} defaultValue={p.overdueDays} />
        </Field>
        <Field
          label="Tägliche Zusammenfassung ab (Uhr)"
          htmlFor="np-digest"
          info="Ab dieser Uhrzeit (Berlin) geht die Zusammenfassung an alle, die sie für eine Meldung gewählt haben, einmal pro Tag."
        >
          <Input id="np-digest" name="digestHour" type="number" min={0} max={23} step={1} defaultValue={p.digestHour} />
        </Field>
      </div>
      <Banner state={state} />
      <SaveButton pending={pending} />
    </form>
  );
}
