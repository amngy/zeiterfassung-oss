import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Check, Download, FileJson, ShieldAlert } from "lucide-react";
import { requireAdmin } from "@/lib/session";
import { getUserDetail } from "@/lib/users";
import { MAX_PIN_FAILURES, PIN_BLOCK_MINUTES } from "@/lib/kiosk-pin";
import { getVacationAccount } from "@/lib/absences";
import {
  averageWorkingDaysPerWeek,
  berlinDayKey,
  formatClock,
  formatDayKey,
  formatDayKeyLong,
  formatDays,
  formatHm,
  formatSigned,
  LEAVE_BOOKING_LABEL,
  type WeekdayHours,
} from "@/lib/time";
import { getOvertimeAccount } from "@/lib/overtime";
import { getAppSettings } from "@/lib/settings";
import { listSsoAccounts } from "@/lib/sso-accounts";
import { providerLabel, ssoEnabled } from "@/lib/sso";
import { OvertimeBookings } from "@/components/overtime-bookings";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { InfoHint } from "@/components/ui/info-hint";
import { mailEnabled } from "@/lib/mail/runtime";
import { ProfileForm, ScheduleForm, ResetPasswordForm, SendAccountLinkForm, KioskPinForm } from "../forms";
import {
  toggleActiveAction,
  anonymizeUserAction,
  resetTwoFactorAction,
  removeKioskPinAction,
  unlinkSsoAccountAction,
} from "../actions";
import { BookOvertimeForm, ReverseBookingForm, StartOvertimeForm } from "../overtime-forms";
import { EntitlementForm, LeaveBookingForm, LeaveReminderForm, ReverseLeaveBookingForm } from "../leave-forms";

export const metadata: Metadata = { title: "Konto verwalten" };

const DAY_LABELS: [keyof WeekdayHours, string][] = [
  ["mon", "Mo"], ["tue", "Di"], ["wed", "Mi"], ["thu", "Do"],
  ["fri", "Fr"], ["sat", "Sa"], ["sun", "So"],
];

function scheduleSummary(hours: WeekdayHours): string {
  return DAY_LABELS.filter(([k]) => hours[k] > 0)
    .map(([k, label]) => `${label} ${String(hours[k]).replace(".", ",")}`)
    .join(" · ") || "keine Arbeitstage";
}

export default async function AdminEmployeeDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ fehler?: string; ok?: string; jahr?: string }>;
}) {
  await requireAdmin();
  const { id } = await params;
  const { fehler, ok, jahr } = await searchParams;

  const user = await getUserDetail(id);
  if (!user) notFound();

  const now = new Date();
  const todayKey = berlinDayKey(now);
  const mailOn = await mailEnabled();
  // Schedules arrive newest first, so the first one already in force is the one
  // that applies today; every older row only covers its own past period.
  const currentScheduleId = user.schedules.find((s) => s.effectiveFrom <= todayKey)?.id;
  const currentYear = Number(todayKey.slice(0, 4));
  // Leave account year: last, this or next year (default this year).
  const requestedYear = Number(jahr);
  const year =
    Number.isInteger(requestedYear) && Math.abs(requestedYear - currentYear) <= 1
      ? requestedYear
      : currentYear;
  const [account, overtime, settings, ssoAccounts] = await Promise.all([
    getVacationAccount(id, year),
    getOvertimeAccount(id, now),
    getAppSettings(),
    listSsoAccounts(id),
  ]);
  const limits = settings.overtimeLimits;
  const workingDays = averageWorkingDaysPerWeek(
    user.schedules.map((s) => ({ effectiveFrom: new Date(`${s.effectiveFrom}T00:00:00Z`), hours: s.hours })),
    year,
  );
  const scaledDays = Math.round(((user.vacationDaysPerYear * workingDays) / 5) * 100) / 100;
  const de = (n: number) => String(Math.round(n * 100) / 100).replace(".", ",");

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/mitarbeitende" className="inline-flex items-center gap-1 text-sm text-muted hover:text-teal">
          <ArrowLeft className="h-4 w-4" /> Alle Mitarbeitenden
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-medium tracking-tight text-ink">{user.name}</h1>
          <Badge tone={user.role === "ADMIN" ? "teal" : "neutral"}>
            {user.role === "ADMIN" ? "Admin" : "Mitarbeiter:in"}
          </Badge>
          {user.active ? <Badge tone="lime">aktiv</Badge> : <Badge tone="danger">inaktiv</Badge>}
          {user.anonymizedAt && <Badge tone="neutral">anonymisiert</Badge>}
          {!user.hasPassword && !user.anonymizedAt && <Badge tone="warning">Einladung offen</Badge>}
        </div>
        <p className="mt-1 text-sm text-muted">{user.email}</p>
      </div>

      {ok && (
        <p className="flex items-center gap-2 rounded-lg bg-lime/15 px-3 py-2 text-sm font-medium text-lime-dark">
          <Check className="h-4 w-4" /> Aktion erfolgreich ausgeführt.
        </p>
      )}
      {fehler && (
        <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm font-medium text-danger">{fehler}</p>
      )}

      {/* ── Profile ── */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Profil &amp; Status</CardTitle>
        </CardHeader>
        <CardContent>
          <ProfileForm
            user={{
              userId: user.id,
              name: user.name,
              email: user.email,
              role: user.role,
              bundesland: user.bundesland,
              birthDate: user.birthDate,
              employmentStart: user.employmentStart,
              employmentEnd: user.employmentEnd,
              isMinijob: user.isMinijob,
              exemptFromTimeRecording: user.exemptFromTimeRecording,
              exemptFromAutoBreak: user.exemptFromAutoBreak,
              personnelNumber: user.personnelNumber,
              paidHourly: user.paidHourly,
              excludeFromPayrollExport: user.excludeFromPayrollExport,
            }}
            todayKey={todayKey}
            exemptionHistory={user.autoBreakExemptions.map(
              (v) => `${v.effectiveFrom === "2000-01-01" ? "von Anfang an" : `ab ${formatDayKey(v.effectiveFrom)}`}: ${v.value ? "kein automatischer Pausenabzug" : "Pausenautomatik"}`,
            )}
          />
        </CardContent>
      </Card>

      {/* ── Schedules ── */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Arbeitszeiten</CardTitle>
          <CardDescription>
            Eine neue Arbeitszeit gilt ab dem gewählten Datum; frühere Zeiträume bleiben
            unverändert.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <ScheduleForm
            userId={user.id}
            todayKey={todayKey}
            current={user.schedules.find((x) => x.id === currentScheduleId)?.hours}
          />
          {user.schedules.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-black/[0.06]">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-black/[0.06] text-left text-xs uppercase tracking-wide text-muted">
                    <th className="px-4 py-2 font-medium">
                      <span className="inline-flex items-center gap-1">
                        Gültig ab
                        <InfoHint>{`Datum, ab dem die Zeile gilt. „aktuell“ markiert die Zeile, die heute gilt. Ältere Zeilen gelten für ihren damaligen Zeitraum weiter, künftige erst ab ihrem Datum.`}</InfoHint>
                      </span>
                    </th>
                    <th className="px-4 py-2 font-medium">Verteilung</th>
                    <th className="px-4 py-2 text-right font-medium">
                      <span className="inline-flex items-center gap-1">
                        Woche
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {user.schedules.map((s) => {
                    const inEffect = s.id === currentScheduleId;
                    return (
                      <tr key={s.id} className="border-b border-black/[0.04] last:border-0">
                        <td className="whitespace-nowrap px-4 py-2 font-medium text-ink">
                          {formatDayKey(s.effectiveFrom)}
                          {inEffect && <span className="ml-2 text-xs font-normal text-lime-dark">aktuell</span>}
                        </td>
                        <td className="px-4 py-2 text-muted">{scheduleSummary(s.hours)}</td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums">
                          {String(s.weekly).replace(".", ",")} h
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Urlaubskonto: Anspruch, Buchungen, Hinweis ── */}
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-3 text-base">
            Urlaubskonto {year}
            <span className="flex gap-1.5 text-sm font-normal">
              {[currentYear - 1, currentYear, currentYear + 1].map((y) => (
                <Link
                  key={y}
                  href={y === currentYear ? `/admin/mitarbeitende/${user.id}` : `/admin/mitarbeitende/${user.id}?jahr=${y}`}
                  aria-current={y === year ? "page" : undefined}
                  className={`rounded-lg px-2.5 py-1 ${
                    y === year ? "bg-teal text-white" : "bg-white text-muted shadow-xs hover:text-ink"
                  }`}
                >
                  {y}
                </Link>
              ))}
            </span>
          </CardTitle>
          <CardDescription>
            Anspruch laut Vertrag, Übertrag und einmalige Buchungen, genommene Tage.{" "}
            <Link href={`/admin/auswertung?personen=${user.id}#verlauf`} className="text-teal hover:underline">
              Verlauf ansehen
            </Link>
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {[
              { label: `Anspruch ${year}`, value: formatDays(account.entitlement.annual) },
              { label: "Übertrag", value: formatDays(account.carryOver) },
              { label: "Buchungen", value: formatDays(account.otherBookings) },
              { label: "Genommen", value: formatDays(account.taken) },
              {
                label: "Verbleibend",
                value: formatDays(account.remaining),
                hint: account.planned > 0 ? `davon ${formatDays(account.planned)} beantragt` : undefined,
              },
            ].map((c) => (
              <div key={c.label} className="rounded-xl bg-surface px-4 py-3">
                <dt className="text-xs text-muted">{c.label}</dt>
                <dd className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-ink">{c.value}</dd>
                {c.hint && <p className="text-[11px] text-muted">{c.hint}</p>}
              </div>
            ))}
          </dl>

          {!user.anonymizedAt && (
            <LeaveReminderForm
              userId={user.id}
              year={year}
              givenOn={account.reminder ? formatDayKey(berlinDayKey(account.reminder.sentAt)).slice(4) : null}
              pdfHref={`/api/admin/export/hinweis?user=${user.id}&jahr=${year}`}
            />
          )}

          <div className="border-t border-black/[0.06] pt-5">
            <EntitlementForm
              userId={user.id}
              vacationDaysPerYear={user.vacationDaysPerYear}
              scaledHint={
                workingDays > 0 && Math.abs(workingDays - 5) > 0.001
                  ? `= ${de(scaledDays)} Tage bei ${de(workingDays)} Arbeitstagen/Woche (${year})`
                  : "Vollzeitwert laut Vertrag"
              }
              isSchwerbehindert={user.isSchwerbehindert}
              schwerbehindertFrom={user.schwerbehindertFrom}
              schwerbehindertTo={user.schwerbehindertTo}
            />
          </div>

          <div className="space-y-4 border-t border-black/[0.06] pt-5">
            <h3 className="text-sm font-medium text-ink">Buchungen {year}</h3>
            {account.bookings.length === 0 ? (
              <p className="text-sm text-muted">Keine Buchungen in diesem Jahr.</p>
            ) : (
              <ul className="divide-y divide-black/[0.05] text-sm">
                {account.bookings.map((b) => (
                  <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                    <span>
                      <span className="font-medium text-ink">{LEAVE_BOOKING_LABEL[b.kind]}</span>{" "}
                      <span className="font-mono tabular-nums">{b.days > 0 ? "+" : ""}{formatDays(b.days)}</span>
                      {b.reversesId && <Badge tone="neutral" className="ml-2">Storno</Badge>}
                      {b.reversed && <Badge tone="neutral" className="ml-2">storniert</Badge>}
                      {b.note && <span className="text-muted"> · {b.note}</span>}
                    </span>
                    {!b.reversesId && !b.reversed && !user.anonymizedAt && (
                      <ReverseLeaveBookingForm userId={user.id} bookingId={b.id} />
                    )}
                  </li>
                ))}
              </ul>
            )}
            {!user.anonymizedAt && <LeaveBookingForm userId={user.id} year={year} />}
          </div>
        </CardContent>
      </Card>

      {/* ── Arbeitszeitkonto (#22) ── */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-1.5 text-base">
            Arbeitszeitkonto
            <InfoHint>{`Täglicher Saldo (Ist + Abwesenheit − Soll) ab Kontobeginn plus Buchungen: Anfangssaldo, Auszahlung, Verfall / Kappung, Korrekturen. Freizeitausgleich wird als Abwesenheit eingetragen und mindert das Konto von selbst. Buchungen werden nie geändert oder gelöscht, sondern storniert (Gegenbuchung mit heutigem Datum). Alles wird protokolliert.`}</InfoHint>
          </CardTitle>
          <CardDescription>
            {overtime
              ? `Geführt seit ${formatDayKey(overtime.fromKey)}. Stand heute einschließlich der heutigen Sollzeit, wie in „Meine Zeiten“.`
              : "Für diese Person wird noch kein Arbeitszeitkonto geführt."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {overtime ? (
            <>
              <div className="flex flex-wrap items-end gap-6">
                <div>
                  <p className="text-xs text-muted">Stand heute</p>
                  <p className={`font-mono text-2xl font-semibold tabular-nums ${overtime.balanceMs < 0 ? "text-danger" : "text-ink"}`}>
                    {formatSigned(overtime.balanceMs)}
                  </p>
                </div>
                <p className="text-sm text-muted">
                  Arbeitszeit {formatSigned(overtime.workMs)} · Buchungen {formatSigned(overtime.bookedMs)}
                </p>
                {overtime.overCapMs > 0 && (
                  <Badge tone="warning">{formatHm(overtime.overCapMs)} über der Obergrenze von {limits.capHours} h</Badge>
                )}
                {overtime.underFloorMs > 0 && (
                  <Badge tone="danger">{formatHm(overtime.underFloorMs)} unter der Untergrenze von −{limits.floorHours} h</Badge>
                )}
              </div>
              {user.active && !user.anonymizedAt && (
                <BookOvertimeForm userId={user.id} todayKey={todayKey} fromKey={overtime.fromKey} />
              )}
              <OvertimeBookings
                bookings={overtime.bookings}
                action={user.anonymizedAt ? undefined : (b) => <ReverseBookingForm userId={user.id} bookingId={b.id} />}
              />
            </>
          ) : user.active && !user.anonymizedAt ? (
            <StartOvertimeForm userId={user.id} defaultMonth={todayKey.slice(0, 7)} />
          ) : null}
        </CardContent>
      </Card>

      {/* ── Single sign-on (#25) ── */}
      {(ssoEnabled || ssoAccounts.length > 0) && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-1.5 text-base">
              Single Sign-on
              <InfoHint>{`Verknüpfte Anmeldungen bei den Anbietern. Die Verknüpfung entsteht bei der ersten SSO-Anmeldung (Beschäftigte, über die verifizierte E-Mail-Adresse) oder manuell unter „Mein Konto“. Das Lösen der Verknüpfung wird protokolliert; die nächste SSO-Anmeldung zählt dann erneut als erste.`}</InfoHint>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {ssoAccounts.length === 0 ? (
              <p className="text-sm text-muted">Noch keine Anmeldung über einen Anbieter verknüpft.</p>
            ) : (
              <ul className="divide-y divide-black/[0.05] text-sm">
                {ssoAccounts.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <span>
                      <span className="font-medium text-ink">{providerLabel(a.provider)}</span>
                      {a.email && <span className="text-muted"> · {a.email}</span>}
                      <span className="block text-xs text-muted">
                        verknüpft am {formatDayKeyLong(berlinDayKey(a.linkedAt))}
                        {" · "}
                        letzte Anmeldung{" "}
                        {a.lastLoginAt
                          ? `${formatDayKeyLong(berlinDayKey(a.lastLoginAt))}, ${formatClock(a.lastLoginAt)} Uhr`
                          : "noch nie"}
                      </span>
                    </span>
                    <form action={unlinkSsoAccountAction}>
                      <input type="hidden" name="userId" value={user.id} />
                      <input type="hidden" name="provider" value={a.provider} />
                      <button className="rounded-xl border border-danger/30 px-4 py-2 text-sm font-medium text-danger hover:bg-danger/10">
                        Verknüpfung lösen
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {/* ── Password reset ── */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Passwort zurücksetzen</CardTitle>
        </CardHeader>
        <CardContent>
          <ResetPasswordForm userId={user.id} />
          {mailOn && user.active && !user.anonymizedAt && (
            <div className="mt-5 border-t border-black/[0.06] pt-5">
              <SendAccountLinkForm userId={user.id} hasPassword={user.hasPassword} />
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Data export & status ── */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Status &amp; Datenschutz</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href={`/api/admin/export/dsgvo?user=${user.id}`}
              className="inline-flex items-center gap-2 rounded-xl border border-teal/30 bg-white px-4 py-2 text-sm font-medium text-teal hover:bg-surface"
            >
              <FileJson className="h-4 w-4" /> Daten exportieren (Art. 15)
            </Link>
            <InfoHint>{`Lädt alle Daten der Person als JSON herunter (Auskunft nach Art. 15 DSGVO): Profil, Zeiten, Korrekturen, Abwesenheiten, Urlaubskonto und Protokoll. Das Passwort ist nicht enthalten.`}</InfoHint>
            <Link
              href={`/admin/zeiten?user=${user.id}`}
              className="inline-flex items-center gap-2 rounded-xl border border-teal/30 bg-white px-4 py-2 text-sm font-medium text-teal hover:bg-surface"
            >
              <Download className="h-4 w-4" /> Zeiten &amp; Monatsexport
            </Link>
          </div>

          <div className="flex flex-wrap items-center gap-3 border-t border-black/[0.06] pt-4">
            <form action={toggleActiveAction}>
              <input type="hidden" name="userId" value={user.id} />
              <input type="hidden" name="active" value={(!user.active).toString()} />
              <button
                className={`rounded-xl px-4 py-2 text-sm font-medium ${
                  user.active
                    ? "border border-danger/30 text-danger hover:bg-danger/10"
                    : "bg-lime text-white hover:bg-lime-dark"
                }`}
              >
                {user.active ? "Konto deaktivieren" : "Konto aktivieren"}
              </button>
            </form>
            <InfoHint>{`Sperrt die Anmeldung, löscht aber keine Daten. Das letzte aktive Adminkonto kann nicht deaktiviert werden.`}</InfoHint>
            <p className="text-xs text-muted">
              Deaktivieren statt Löschen: Arbeitszeitnachweise unterliegen gesetzlichen
              Aufbewahrungsfristen.
            </p>
          </div>

          {!user.anonymizedAt && (
            <div className="flex flex-wrap items-center gap-3 border-t border-black/[0.06] pt-4">
              <span className="text-sm text-ink">
                Zwei-Faktor-Anmeldung:{" "}
                {user.twoFactorEnabled ? (
                  <Badge tone="lime">eingeschaltet</Badge>
                ) : (
                  <Badge tone="neutral">{user.role === "ADMIN" ? "noch nicht eingerichtet" : "aus"}</Badge>
                )}
              </span>
              {user.twoFactorEnabled && (
                <form action={resetTwoFactorAction}>
                  <input type="hidden" name="userId" value={user.id} />
                  <button className="rounded-xl border border-danger/30 px-4 py-2 text-sm font-medium text-danger hover:bg-danger/10">
                    Zwei-Faktor zurücksetzen
                  </button>
                </form>
              )}
              <InfoHint>{`Für verlorene Handys ohne Wiederherstellungscodes: entfernt die Verknüpfung zur App und die Codes. Danach genügt das Passwort, bis die Person neu einrichtet; Konten mit Verwaltungsrechten müssen das sofort nach der Anmeldung tun. Das eigene Konto wird unter „Mein Konto“ verwaltet. Wird protokolliert.`}</InfoHint>
            </div>
          )}

          {!user.anonymizedAt && user.active && (
            <div className="space-y-3 border-t border-black/[0.06] pt-4">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm text-ink">
                  Terminal-PIN:{" "}
                  {user.kioskPinSet ? <Badge tone="lime">vergeben</Badge> : <Badge tone="neutral">keine</Badge>}
                </span>
                {user.kioskPinBlockedUntil && user.kioskPinBlockedUntil > now && (
                  <Badge tone="danger">gesperrt bis {formatClock(user.kioskPinBlockedUntil)} Uhr</Badge>
                )}
                {user.kioskPinSet && (
                  <form action={removeKioskPinAction}>
                    <input type="hidden" name="userId" value={user.id} />
                    <button className="rounded-xl border border-danger/30 px-4 py-2 text-sm font-medium text-danger hover:bg-danger/10">
                      PIN entfernen
                    </button>
                  </form>
                )}
                <InfoHint>{`Für Personen ohne Smartphone: am Terminal den Namen antippen und die sechsstellige PIN eingeben. Nur an Terminals mit „Stempeln mit PIN“ (Verwaltung → Terminals). Die PIN wird nur einmal angezeigt; eine neue ersetzt die alte. Nach ${MAX_PIN_FAILURES} falschen Versuchen ist sie ${PIN_BLOCK_MINUTES} Minuten gesperrt. Wird protokolliert.`}</InfoHint>
              </div>
              <KioskPinForm userId={user.id} hasPin={user.kioskPinSet} />
            </div>
          )}

          {!user.anonymizedAt && (
            <div className="rounded-xl border border-danger/20 bg-danger/[0.04] p-4">
              <div className="mb-2 flex items-center gap-2 text-sm font-medium text-danger">
                <ShieldAlert className="h-4 w-4" /> Anonymisieren (DSGVO Art. 17)
                <InfoHint>{`Unwiderruflich: überschreibt Name, E-Mail, Geburtsdatum, Bundesland und Schwerbehindertenstatus, löscht Notizen aus Zeiten und Abwesenheiten und deaktiviert das Konto. Die Arbeitszeiten bleiben erhalten.`}</InfoHint>
              </div>
              <p className="mb-3 text-xs text-muted">
                Entfernt personenbezogene Daten unwiderruflich; Arbeitszeitdaten bleiben für die
                gesetzliche Aufbewahrung erhalten. Erst nach Ablauf der Aufbewahrungsfrist anwenden.
                Zur Bestätigung <strong>ANONYMISIEREN</strong> eingeben.
              </p>
              <form action={anonymizeUserAction} className="flex flex-wrap items-center gap-2">
                <input type="hidden" name="userId" value={user.id} />
                <input
                  name="confirm"
                  placeholder="ANONYMISIEREN"
                  className="h-9 w-44 rounded-xl border border-black/10 bg-white px-3 text-sm"
                />
                <button className="rounded-xl bg-danger px-4 py-2 text-sm font-medium text-white hover:bg-danger-dark">
                  Endgültig anonymisieren
                </button>
              </form>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
