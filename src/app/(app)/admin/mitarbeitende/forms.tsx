"use client";

import * as React from "react";
import { useActionState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { InfoHint } from "@/components/ui/info-hint";
import { Input, Select } from "@/components/ui/input";
import type { WeekdayHours } from "@/lib/time";
import {
  createUserAction,
  updateUserAction,
  setScheduleAction,
  resetPasswordAction,
  sendAccountLinkAction,
  issueKioskPinAction,
  type FormState,
  type KioskPinState,
} from "./actions";

function Banner({ state }: { state: FormState }) {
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

const DAYS: { key: keyof WeekdayHours; label: string }[] = [
  { key: "mon", label: "Mo" },
  { key: "tue", label: "Di" },
  { key: "wed", label: "Mi" },
  { key: "thu", label: "Do" },
  { key: "fri", label: "Fr" },
  { key: "sat", label: "Sa" },
  { key: "sun", label: "So" },
];

const WEEKDAY_HOURS_HINT = `Vertragliche Sollstunden je Wochentag in Schritten von 0,5 (0 = arbeitsfrei). Die Summe ist die Wochensollzeit; sie bestimmt den Saldo und den Wert von Urlaubstagen und Feiertagen.`;

function WeekdayHoursHeading() {
  return (
    <p className="mb-1.5 flex items-center gap-1.5 text-sm font-medium text-ink">
      Arbeitszeiten je Wochentag (Std)
      <InfoHint>{WEEKDAY_HOURS_HINT}</InfoHint>
    </p>
  );
}

function WeekdayHoursFields({
  prefix = "sched_",
  defaults,
}: {
  prefix?: string;
  defaults?: WeekdayHours;
}) {
  const d = defaults ?? { mon: 8, tue: 8, wed: 8, thu: 8, fri: 8, sat: 0, sun: 0 };
  return (
    <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
      {DAYS.map((day) => (
        <Field key={day.key} label={day.label} htmlFor={`${prefix}${day.key}`}>
          <Input
            id={`${prefix}${day.key}`}
            name={`${prefix}${day.key}`}
            type="number"
            step="0.5"
            min={0}
            max={24}
            defaultValue={d[day.key]}
            className="px-2 text-center"
          />
        </Field>
      ))}
    </div>
  );
}

const BUNDESLAENDER = [
  ["", "Firmenstandard"],
  ["BW", "Baden-Württemberg"], ["BY", "Bayern"], ["BE", "Berlin"], ["BB", "Brandenburg"],
  ["HB", "Bremen"], ["HH", "Hamburg"], ["HE", "Hessen"], ["MV", "Mecklenburg-Vorpommern"],
  ["NI", "Niedersachsen"], ["NW", "Nordrhein-Westfalen"], ["RP", "Rheinland-Pfalz"],
  ["SL", "Saarland"], ["SN", "Sachsen"], ["ST", "Sachsen-Anhalt"], ["SH", "Schleswig-Holstein"],
  ["TH", "Thüringen"],
] as const;

function RegionSelect({ id, defaultValue }: { id: string; defaultValue?: string }) {
  return (
    <Select id={id} name="bundesland" defaultValue={defaultValue ?? ""}>
      {BUNDESLAENDER.map(([code, label]) => (
        <option key={code} value={code}>
          {label}
          {code ? ` (${code})` : ""}
        </option>
      ))}
    </Select>
  );
}

const AUTO_BREAK_EXEMPT_HINT = `Schaltet die Pausenautomatik für diese Person ab: Ohne erfasste Pause wird nichts abgezogen. Gedacht für Verträge mit höchstens 6 Std. Tagessoll, bei denen ein gelegentliches Überschreiten sonst 30 Minuten kosten würde. Eine begonnene, nie beendete Pause wird weiterhin angesetzt. Der Hinweis nach §4 ArbZG bleibt: Wer über 6 Std. arbeitet, braucht eine Pause und muss sie erfassen oder nachtragen.`;

function StatusFlags({
  isMinijob,
  exempt,
  exemptAutoBreak,
  todayKey,
  exemptionHistory,
}: {
  isMinijob?: boolean;
  exempt?: boolean;
  exemptAutoBreak?: boolean;
  /** Editing an existing person: the exemption change gets a "gilt ab" date. */
  todayKey?: string;
  exemptionHistory?: string[];
}) {
  const [autoBreakChecked, setAutoBreakChecked] = React.useState(!!exemptAutoBreak);
  const changed = todayKey !== undefined && autoBreakChecked !== !!exemptAutoBreak;
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <div className="flex items-center gap-1.5">
        <label className="flex items-center gap-2.5 text-sm">
          <input type="checkbox" name="isMinijob" defaultChecked={isMinijob} className="h-4 w-4 rounded-sm border-black/20 accent-lime" />
          <span className="text-ink">Minijob (MiLoG §17, 7-Tage-Frist)</span>
        </label>
        <InfoHint>{`Kennzeichnet das Konto als Minijob; der Vermerk steht auf den Monatsberichten (PDF/CSV). Die Aufzeichnungsfrist nach §17 MiLoG wird überwacht (Beginn, Ende und Dauer bis zum Ablauf des siebten Folgetags). Einträge mit fehlendem Ende oder verspäteter Erfassung erscheinen unter „Korrekturen“, in „Alle Zeiten“ und im Monatsbericht.`}</InfoHint>
      </div>
      <div className="flex items-center gap-1.5">
        <label className="flex items-center gap-2.5 text-sm">
          <input type="checkbox" name="exemptFromTimeRecording" defaultChecked={exempt} className="h-4 w-4 rounded-sm border-black/20 accent-lime" />
          <span className="text-ink">Von Zeiterfassung befreit (leitend §5(3) BetrVG)</span>
        </label>
        <InfoHint>{`Nimmt die Person aus der Auswertung und der Prüfung nach ArbZG heraus (z. B. leitende Angestellte).`}</InfoHint>
      </div>
      <div className="flex items-center gap-1.5">
        <label className="flex items-center gap-2.5 text-sm">
          <input
            type="checkbox"
            name="exemptFromAutoBreak"
            checked={autoBreakChecked}
            onChange={(e) => setAutoBreakChecked(e.target.checked)}
            className="h-4 w-4 rounded-sm border-black/20 accent-lime"
          />
          <span className="text-ink">Kein automatischer Pausenabzug (Tagessoll ≤ 6 Std.)</span>
        </label>
        <InfoHint>{AUTO_BREAK_EXEMPT_HINT}</InfoHint>
      </div>
      {changed && (
        <Field
          label="Änderung gilt ab"
          htmlFor="p-exempt-from"
          hint="frühere Tage bleiben wie berechnet"
          className="sm:col-span-2 max-w-xs"
        >
          <Input id="p-exempt-from" name="exemptFromAutoBreakFrom" type="date" defaultValue={todayKey} required />
        </Field>
      )}
      {exemptionHistory && exemptionHistory.length > 0 && (
        <p className="text-xs text-muted sm:col-span-2">Pausenautomatik: {exemptionHistory.join(" · ")}</p>
      )}
    </div>
  );
}

const PAYROLL_HOURLY_HINT = `Die Arbeitsstunden des Monats gehen in den Lohnexport, mit der Lohnart aus den Einstellungen. Für Monatsgehälter aus lassen.`;
const PAYROLL_EXCLUDE_HINT = `Die Person erscheint nicht im Lohnexport, auch nicht mit ihren Abwesenheiten. Für Personen, deren Lohn anderswo abgerechnet wird.`;

/** Payroll export (#20): Personalnummer and the two payroll flags of a person. */
function PayrollFields({
  personnelNumber,
  paidHourly,
  excludeFromPayrollExport,
}: {
  personnelNumber?: string;
  paidHourly?: boolean;
  excludeFromPayrollExport?: boolean;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field
        label="Personalnummer (Lohnabrechnung)"
        htmlFor="pf-pnr"
        hint="1 bis 20 Buchstaben oder Ziffern"
        info={`Wird in die Lohnexport-Datei geschrieben und muss zur Nummer im Lohnprogramm passen. Jede Personalnummer gibt es nur einmal.`}
      >
        <Input id="pf-pnr" name="personnelNumber" maxLength={20} autoComplete="off" defaultValue={personnelNumber ?? ""} />
      </Field>
      <div className="flex flex-col gap-2 pt-1">
        <div className="flex items-center gap-1.5">
          <label className="flex items-center gap-2.5 text-sm">
            <input type="checkbox" name="paidHourly" defaultChecked={paidHourly} className="h-4 w-4 rounded-sm border-black/20 accent-lime" />
            <span className="text-ink">Wird nach Stunden bezahlt (Stundenlohn)</span>
          </label>
          <InfoHint>{PAYROLL_HOURLY_HINT}</InfoHint>
        </div>
        <div className="flex items-center gap-1.5">
          <label className="flex items-center gap-2.5 text-sm">
            <input type="checkbox" name="excludeFromPayrollExport" defaultChecked={excludeFromPayrollExport} className="h-4 w-4 rounded-sm border-black/20 accent-lime" />
            <span className="text-ink">Vom Lohnexport ausnehmen</span>
          </label>
          <InfoHint>{PAYROLL_EXCLUDE_HINT}</InfoHint>
        </div>
      </div>
    </div>
  );
}

export function CreateUserForm({ defaultVacationDays, mailOn }: { defaultVacationDays: number; mailOn: boolean }) {
  const [state, action, pending] = useActionState<FormState, FormData>(createUserAction, {});
  return (
    <form action={action} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="c-name" required>
          <Input id="c-name" name="name" required autoComplete="off" />
        </Field>
        <Field
          label="E-Mail"
          htmlFor="c-email"
          required
          info={`Dient zugleich als Anmeldename; eine Änderung ändert die Anmeldung. Muss eindeutig sein, wird klein geschrieben gespeichert.`}
        >
          <Input id="c-email" name="email" type="email" required autoComplete="off" />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Rolle"
          htmlFor="c-role"
          info={`Administrator:in hat vollen Zugriff auf Konten, Auswertungen und Einstellungen. Das letzte aktive Adminkonto kann nicht herabgestuft oder deaktiviert werden.`}
        >
          <Select id="c-role" name="role" defaultValue="EMPLOYEE">
            <option value="EMPLOYEE">Mitarbeiter:in</option>
            <option value="ADMIN">Administrator:in</option>
          </Select>
        </Field>
        <Field
          label="Bundesland (Feiertage)"
          htmlFor="c-region"
          hint="optional"
          info={`Legt fest, welche gesetzlichen Feiertage gelten. Feiertage senken an Arbeitstagen die Sollstunden und kosten keinen Urlaub. „Firmenstandard“ nutzt das im Betrieb hinterlegte Bundesland.`}
        >
          <RegionSelect id="c-region" />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label="Eintritt"
          htmlFor="c-start"
          hint="optional"
          info={`Beschäftigungsbeginn. Bei Eintritt im laufenden Jahr wird der Jahresurlaub anteilig berechnet (§5 BUrlG). Zugleich Startdatum der ersten Arbeitszeitregel.`}
        >
          <Input id="c-start" name="employmentStart" type="date" />
        </Field>
        <Field
          label="Geburtsdatum"
          htmlFor="c-birth"
          hint="für JArbSchG"
          info={`Für Minderjährige gelten strengere Arbeitszeitregeln und ein höherer Mindesturlaub (JArbSchG, §19).`}
        >
          <Input id="c-birth" name="birthDate" type="date" />
        </Field>
        <Field
          label="Urlaub pro Jahr bei 5-Tage-Woche"
          htmlFor="c-vac"
          info={`So, wie er im Vertrag steht. Für eine andere Arbeitswoche rechnet die App selbst um (z. B. 30 Tage → 24 Tage bei 4-Tage-Woche). Mindestens 20 (BUrlG §3).`}
        >
          <Input id="c-vac" name="vacationDaysPerYear" type="number" step="any" min={0} max={365} defaultValue={defaultVacationDays} />
        </Field>
      </div>
      <StatusFlags />
      <PayrollFields />
      <div>
        <WeekdayHoursHeading />
        <WeekdayHoursFields />
      </div>
      <Field
        label="Initiales Passwort"
        htmlFor="c-pw"
        required={!mailOn}
        hint={mailOn ? "optional, mind. 10 Zeichen, Buchstaben + Ziffern" : "mind. 10 Zeichen, Buchstaben + Ziffern"}
        info={
          mailOn
            ? `Leer lassen: Die Person erhält eine Einladung per E-Mail und legt ihr Passwort selbst fest. Mit einem Passwort wird keine Einladung gesendet.`
            : undefined
        }
      >
        <Input id="c-pw" name="password" type="text" required={!mailOn} autoComplete="new-password" />
      </Field>
      <Banner state={state} />
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          Konto anlegen
        </Button>
      </div>
    </form>
  );
}

export interface ProfileDefaults {
  userId: string;
  name: string;
  email: string;
  role: "EMPLOYEE" | "ADMIN";
  bundesland: string;
  birthDate: string;
  employmentStart: string;
  employmentEnd: string;
  isMinijob: boolean;
  exemptFromTimeRecording: boolean;
  exemptFromAutoBreak: boolean;
  personnelNumber: string;
  paidHourly: boolean;
  excludeFromPayrollExport: boolean;
}

export function ProfileForm({
  user,
  todayKey,
  exemptionHistory,
}: {
  user: ProfileDefaults;
  todayKey: string;
  exemptionHistory: string[];
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(updateUserAction, {});
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="userId" value={user.userId} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="p-name" required>
          <Input id="p-name" name="name" defaultValue={user.name} required />
        </Field>
        <Field
          label="E-Mail"
          htmlFor="p-email"
          required
          info={`Dient zugleich als Anmeldename; eine Änderung ändert die Anmeldung. Muss eindeutig sein, wird klein geschrieben gespeichert.`}
        >
          <Input id="p-email" name="email" type="email" defaultValue={user.email} required />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Rolle"
          htmlFor="p-role"
          info={`Administrator:in erhält vollen Verwaltungszugriff. Das letzte aktive Adminkonto kann nicht auf Mitarbeiter:in herabgestuft werden.`}
        >
          <Select id="p-role" name="role" defaultValue={user.role}>
            <option value="EMPLOYEE">Mitarbeiter:in</option>
            <option value="ADMIN">Administrator:in</option>
          </Select>
        </Field>
        <Field
          label="Bundesland (Feiertage)"
          htmlFor="p-region"
          info={`Legt fest, welche gesetzlichen Feiertage für diese Person gelten. Firmenstandard = Vorgabe aus den Einstellungen.`}
        >
          <RegionSelect id="p-region" defaultValue={user.bundesland} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label="Eintritt"
          htmlFor="p-start"
          hint="optional"
          info={`Beschäftigungsbeginn. Der Jahresurlaub wird für das Eintrittsjahr anteilig (Zwölftelung) berechnet; darf nicht nach dem Austritt liegen.`}
        >
          <Input id="p-start" name="employmentStart" type="date" defaultValue={user.employmentStart} />
        </Field>
        <Field
          label="Austritt"
          htmlFor="p-end"
          hint="optional"
          info={`Beschäftigungsende. Der Jahresurlaub wird für das Austrittsjahr anteilig (Zwölftelung) berechnet; darf nicht vor dem Eintritt liegen.`}
        >
          <Input id="p-end" name="employmentEnd" type="date" defaultValue={user.employmentEnd} />
        </Field>
        <Field
          label="Geburtsdatum"
          htmlFor="p-birth"
          hint="für JArbSchG"
          info={`Für Minderjährige gelten strengere Arbeitszeitregeln und ein höherer Mindesturlaub (JArbSchG, §19). Ohne Angabe werden diese Regeln nicht angewandt.`}
        >
          <Input id="p-birth" name="birthDate" type="date" defaultValue={user.birthDate} />
        </Field>
      </div>
      <StatusFlags
        isMinijob={user.isMinijob}
        exempt={user.exemptFromTimeRecording}
        exemptAutoBreak={user.exemptFromAutoBreak}
        todayKey={todayKey}
        exemptionHistory={exemptionHistory}
      />
      <PayrollFields
        personnelNumber={user.personnelNumber}
        paidHourly={user.paidHourly}
        excludeFromPayrollExport={user.excludeFromPayrollExport}
      />
      <Banner state={state} />
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          Profil speichern
        </Button>
      </div>
    </form>
  );
}

export function ScheduleForm({
  userId,
  todayKey,
  current,
}: {
  userId: string;
  todayKey: string;
  /** The schedule in force today, as the starting point for a change. */
  current?: WeekdayHours;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(setScheduleAction, {});
  const [from, setFrom] = React.useState(todayKey);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="userId" value={userId} />
      <Field
        label="Gültig ab"
        htmlFor="s-from"
        required
        hint="frühere Zeiträume bleiben unverändert"
        info={`Ab diesem Tag gilt die neue Arbeitszeit; frühere Zeiträume behalten ihre bisherige Regel. Dasselbe Datum wie eine bestehende Regel überschreibt diese.`}
      >
        <Input
          id="s-from"
          name="effectiveFrom"
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          required
          className="max-w-xs"
        />
      </Field>
      {from < todayKey && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Rückwirkend: Soll und Saldo ab dem {from.split("-").reverse().join(".")} werden neu berechnet,
          auch für Monate, die schon abgerechnet sein können. Genehmigter Urlaub ab diesem Tag wird neu gezählt.
        </p>
      )}
      <div>
        <WeekdayHoursHeading />
        <WeekdayHoursFields defaults={current} />
      </div>
      <Banner state={state} />
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          Arbeitszeit übernehmen
        </Button>
      </div>
    </form>
  );
}

export function ResetPasswordForm({ userId }: { userId: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(resetPasswordAction, {});
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="userId" value={userId} />
      <Field
        label="Neues Passwort"
        htmlFor="r-pw"
        required
        hint="mind. 10 Zeichen, Buchstaben + Ziffern"
        info={`Setzt ein neues Passwort und hebt eine Kontosperre auf. Mindestens 10 Zeichen, Buchstaben und Ziffern.`}
      >
        <Input id="r-pw" name="password" type="text" required autoComplete="new-password" className="max-w-sm" />
      </Field>
      <Banner state={state} />
      <div className="flex justify-end">
        <Button type="submit" variant="outline" disabled={pending}>
          Passwort zurücksetzen
        </Button>
      </div>
    </form>
  );
}

/** Mail an invitation (no password yet) or a reset link; the person sets the password themselves. */
export function SendAccountLinkForm({ userId, hasPassword }: { userId: string; hasPassword: boolean }) {
  const [state, action, pending] = useActionState<FormState, FormData>(sendAccountLinkAction, {});
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="userId" value={userId} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="outline" disabled={pending}>
          Einladung / Reset-Link senden
        </Button>
        <InfoHint>{`Sendet der Person per E-Mail einen Link, über den sie ihr Passwort selbst festlegt. ${
          hasPassword
            ? "Das Konto hat ein Passwort: Es geht ein Link zum Zurücksetzen (60 Minuten gültig)."
            : "Das Konto hat noch kein Passwort: Es geht eine Einladung (7 Tage gültig)."
        } Jeder Link gilt einmal. Wird protokolliert.`}</InfoHint>
      </div>
      <Banner state={state} />
    </form>
  );
}

/** Issue a terminal PIN (#11). The PIN is shown here once and never again. */
export function KioskPinForm({ userId, hasPin }: { userId: string; hasPin: boolean }) {
  const [state, action, pending] = useActionState<KioskPinState, FormData>(issueKioskPinAction, {});
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="userId" value={userId} />
      <Button type="submit" variant="outline" disabled={pending}>
        {hasPin || state.pin ? "Neue PIN erzeugen" : "PIN erzeugen"}
      </Button>
      {state.pin && (
        <p className="rounded-lg bg-lime/15 px-3 py-2 text-sm text-lime-dark" role="status">
          Neue PIN: <strong className="font-mono text-base tracking-widest">{state.pin}</strong>. Bitte jetzt
          weitergeben; sie wird nicht noch einmal angezeigt.
        </p>
      )}
      {state.error && <p className="text-sm font-medium text-danger">{state.error}</p>}
    </form>
  );
}
