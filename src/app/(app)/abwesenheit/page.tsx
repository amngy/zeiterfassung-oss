import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Info } from "lucide-react";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/db";
import { getAppSettings } from "@/lib/settings";
import {
  getUserAbsences,
  getVacationAccount,
  getVacationAccountWithProjection,
  leaveHorizonKey,
  type ProjectedVacationAccount,
} from "@/lib/absences";
import { getHolidaysInRange, resolveRegion } from "@/lib/holidays";
import {
  addDaysToKey,
  berlinDayKey,
  eachDayKey,
  formatDayKey,
  formatDays,
  monthRangeOf,
} from "@/lib/time";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { InfoHint } from "@/components/ui/info-hint";
import {
  CalendarLegend,
  MonthCalendar,
  formatMonth,
  type CalendarMark,
} from "@/components/calendar/month-calendar";
import { SickRecordForm, VacationRequestForm } from "./request-forms";
import { changeForwardingAction, changeSubstituteAction, withdrawRequestAction } from "./actions";
import { ForwardingToggleForm } from "@/components/forwarding-toggle-form";
import { forwardingOffered } from "@/lib/autoreply/queries";
import { ABSENCE_LABEL, isSicknessKind } from "@/lib/time/absence-kinds";
import {
  defaultSubstituteOf,
  eligibleSubstitutes,
  getCoveredAbsences,
  substituteModeFor,
} from "@/lib/substitutes";
import { substituteChangeable, type SubstituteMode } from "@/lib/substitute-rules";
import { SubstituteChangeForm } from "@/components/substitute-change-form";

const fmtDays = formatDays;

export const metadata: Metadata = { title: "Urlaub & Abwesenheit" };

export default async function AbsencePage({
  searchParams,
}: {
  searchParams: Promise<{ monat?: string; jahr?: string }>;
}) {
  const user = await requireUser();
  const { monat, jahr } = await searchParams;

  const asOf = new Date();
  const todayKey = berlinDayKey(asOf);
  const currentYear = Number(todayKey.slice(0, 4));
  // Selectable account years: last year (read-only), this year, next year.
  const requestedYear = Number(jahr);
  const year =
    Number.isInteger(requestedYear) && Math.abs(requestedYear - currentYear) <= 1
      ? requestedYear
      : currentYear;

  const monthAnchor = /^\d{4}-\d{2}$/.test(monat ?? "") ? `${monat}-01` : `${todayKey.slice(0, 7)}-01`;
  const { from, to } = monthRangeOf(monthAnchor);

  const [account, nextYearAccount, settings, dbUser, absences, substitutes, defaultSubstituteId, vacationMode, otherMode, covered, offered] =
    await Promise.all([
      getVacationAccountWithProjection(user.id, year),
      year === currentYear ? getVacationAccount(user.id, currentYear + 1) : Promise.resolve(null),
      getAppSettings(),
      prisma.user.findUnique({ where: { id: user.id }, select: { bundesland: true } }),
      getUserAbsences(user.id),
      eligibleSubstitutes(user.id),
      defaultSubstituteOf(user.id),
      substituteModeFor(user.id, "VACATION"),
      substituteModeFor(user.id, "SICK"),
      getCoveredAbsences(user.id),
      forwardingOffered(),
    ]);
  const substitutesOn = vacationMode !== "off";
  const substituteModes = { vacation: vacationMode, other: otherMode };
  const region = resolveRegion(dbUser?.bundesland, settings);
  const holidays = await getHolidaysInRange(region, from, to);

  // Build the calendar marks for the visible month.
  const marks = new Map<string, CalendarMark[]>();
  const addMark = (key: string, mark: CalendarMark) => {
    const list = marks.get(key) ?? [];
    list.push(mark);
    marks.set(key, list);
  };
  for (const h of holidays) {
    addMark(h.dayKey, {
      tone: h.type === "PUBLIC" ? "holiday" : "gifted",
      label: `${h.name}${h.fraction === "HALF" ? " (halber Tag)" : ""}`,
    });
  }
  for (const a of absences) {
    const aFrom = berlinDayKey(a.startDate, "UTC");
    const aTo = berlinDayKey(a.endDate, "UTC");
    if (aTo < from || aFrom > to) continue;
    if (a.status === "REJECTED" || a.status === "CANCELLED") continue;
    const tone: CalendarMark["tone"] = isSicknessKind(a.type)
      ? "sick"
      : a.status === "APPROVED"
        ? "vacation"
        : "vacation-pending";
    const label = `${ABSENCE_LABEL[a.type]}${a.status === "PENDING" ? " (beantragt)" : ""}`;
    for (const key of eachDayKey(aFrom < from ? from : aFrom, aTo > to ? to : aTo)) {
      addMark(key, { tone, label });
    }
  }

  const nextYearPlanned = nextYearAccount ? nextYearAccount.taken + nextYearAccount.planned : 0;

  const prevMonth = addDaysToKey(from, -1).slice(0, 7);
  const nextMonth = addDaysToKey(to, 1).slice(0, 7);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-medium tracking-tight text-ink">Urlaub &amp; Abwesenheit</h1>
        <p className="text-sm text-muted">
          Urlaubskonto, Anträge und Krankmeldungen für {year}.
        </p>
      </header>

      <nav aria-label="Jahr" className="flex flex-wrap gap-1.5">
        {[currentYear - 1, currentYear, currentYear + 1].map((y) => (
          <Link
            key={y}
            href={y === currentYear ? "/abwesenheit" : `/abwesenheit?jahr=${y}`}
            aria-current={y === year ? "page" : undefined}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
              y === year ? "bg-teal text-white" : "bg-white text-muted shadow-xs hover:text-ink"
            }`}
          >
            {y}
          </Link>
        ))}
      </nav>

      <VacationAccountCard account={account} />

      {nextYearPlanned > 0 && (
        <p className="flex items-start gap-2 text-sm text-muted">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-teal" />
          <span>
            Für {currentYear + 1} sind bereits <strong>{fmtDays(nextYearPlanned)}</strong> Tage geplant.{" "}
            <Link href={`/abwesenheit?jahr=${currentYear + 1}`} className="font-medium text-teal hover:underline">
              Urlaubskonto {currentYear + 1} ansehen
            </Link>
          </span>
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <VacationRequestForm
          todayKey={todayKey}
          maxKey={leaveHorizonKey()}
          substitutes={substitutes}
          defaultSubstituteId={defaultSubstituteId}
          modes={substituteModes}
          forwardingOffered={offered}
        />
        <SickRecordForm
          todayKey={todayKey}
          substitutes={substitutes}
          defaultSubstituteId={defaultSubstituteId}
          substituteMode={otherMode}
          forwardingOffered={offered}
        />
      </div>

      {substitutesOn && covered.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Meine Vertretungen</CardTitle>
            <CardDescription>Diese Kolleg:innen vertreten Sie. Nur Name und Zeitraum.</CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2">
              {covered.map((c) => (
                <li key={c.absenceId} className="rounded-lg bg-white px-3 py-2.5 text-sm font-medium text-ink shadow-xs">
                  {c.absentName} · {formatDayKey(c.fromKey)} – {formatDayKey(c.toKey)}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_minmax(320px,420px)]">
        <AbsenceList
          absences={absences}
          todayKey={todayKey}
          substitutes={substitutes}
          substituteModes={substitutesOn ? substituteModes : null}
          forwardingOffered={offered}
        />

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">{formatMonth(monthAnchor)}</CardTitle>
              <div className="flex items-center gap-1">
                <Link
                  href={`/abwesenheit?monat=${prevMonth}`}
                  className="rounded-lg p-1.5 text-muted hover:bg-surface hover:text-ink"
                  aria-label="Vormonat"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Link>
                <Link
                  href={`/abwesenheit?monat=${nextMonth}`}
                  className="rounded-lg p-1.5 text-muted hover:bg-surface hover:text-ink"
                  aria-label="Folgemonat"
                >
                  <ChevronRight className="h-4 w-4" />
                </Link>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <MonthCalendar monthAnchor={monthAnchor} marks={marks} todayKey={todayKey} />
            <CalendarLegend
              items={[
                { tone: "holiday", label: "Feiertag" },
                {
                  tone: "gifted",
                  label: "Sonderfrei",
                  hint: `Vom Betrieb geschenkter freier Tag (z. B. Heiligabend), ggf. nur halbtags. Senkt das Soll und kostet keinen Urlaub.`,
                },
                { tone: "vacation", label: "Urlaub" },
                { tone: "vacation-pending", label: "beantragt" },
                { tone: "sick", label: "Krank" },
              ]}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function VacationAccountCard({
  account,
}: {
  account: ProjectedVacationAccount;
}) {
  const e = account.entitlement;
  const stats: { label: string; value: string; tone?: "lime" | "danger"; hint?: string; info?: string }[] = [
    { label: `Anspruch ${account.year}`, value: fmtDays(e.annual) },
    account.projectedCarryOver !== null
      ? {
          label: "Übertrag (voraussichtlich)",
          value: fmtDays(account.projectedCarryOver),
          hint: `aus ${account.year - 1}, noch nicht gebucht`,
          info: `Voraussichtlicher Übertrag: Ihr noch verfügbarer Resturlaub ${account.year - 1} (ohne beantragte Tage). Gebucht wird er erst beim Jahresabschluss, bis dahin kann sich der Wert ändern.`,
        }
      : { label: "Übertrag", value: fmtDays(account.carryOver), hint: "aus dem Vorjahr" },
    ...(account.otherBookings !== 0
      ? [{ label: "Buchungen", value: fmtDays(account.otherBookings), hint: "z. B. zusätzliche Tage" }]
      : []),
    { label: "Genommen", value: fmtDays(account.taken), hint: "genehmigt" },
    {
      label: "Verbleibend",
      value: fmtDays(account.projectedRemaining),
      tone: account.projectedRemaining < 0 ? "danger" : "lime",
      hint: account.planned > 0 ? `davon ${fmtDays(account.planned)} beantragt` : undefined,
    },
  ];
  const counters = [
    { label: "Krankheitstage", value: account.sickDays, note: "mindern den Urlaub nicht" },
    { label: "Kind krank", value: account.childSickDays, note: "§45 SGB V" },
    { label: "Bildungsurlaub", value: account.educationLeaveDays, note: "NRW: 5 Tage im Jahr ab 10 Beschäftigten" },
    { label: "Pflege", value: account.careLeaveDays, note: "§2 PflegeZG: bis 10 Arbeitstage im Jahr" },
  ].filter((c, i) => i === 0 || c.value > 0);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Urlaubskonto {account.year}</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {stats.map((s) => (
            <div key={s.label} className="rounded-xl bg-white px-4 py-3 shadow-xs">
              <dt className="flex items-center gap-1 text-xs text-muted">
                {s.label}
                {s.info && <InfoHint>{s.info}</InfoHint>}
              </dt>
              <dd
                className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
                  s.tone === "danger" ? "text-danger" : s.tone === "lime" ? "text-lime-dark" : "text-ink"
                }`}
              >
                {s.value}
              </dd>
              {s.hint && <p className="text-[11px] text-muted">{s.hint}</p>}
            </div>
          ))}
        </dl>

        <ul className="mt-4 space-y-1.5 text-sm text-muted">
          {e.teilurlaub !== "NONE" && (
            <li className="flex items-start gap-2">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-teal" />
              Anteilig berechnet ({e.fullMonths}/12 Monate beschäftigt, §5 BUrlG).
            </li>
          )}
          {e.schwerbehindertBonus > 0 && (
            <li className="flex items-start gap-2">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-teal" />
              Zusatzurlaub bei Schwerbehinderung (§208 SGB IX): +{fmtDays(e.schwerbehindertBonus)} Tage.
            </li>
          )}
          {counters.map((c) => (
            <li key={c.label} className="flex items-start gap-2">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-teal" />
              <span>
                {c.label} {account.year}: <strong>{fmtDays(c.value)}</strong> Tage · {c.note}
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

const STATUS: Record<string, { label: string; tone: "warning" | "lime" | "danger" }> = {
  PENDING: { label: "ausstehend", tone: "warning" },
  APPROVED: { label: "genehmigt", tone: "lime" },
  REJECTED: { label: "abgelehnt", tone: "danger" },
  // Was in force and an administrator withdrew it after the fact, see
  // adminCancelAbsence. Kept visible so a corrected record never looks lost.
  CANCELLED: { label: "storniert", tone: "danger" },
};

function AbsenceList({
  absences,
  todayKey,
  substitutes,
  substituteModes,
  forwardingOffered: offered,
}: {
  absences: Awaited<ReturnType<typeof getUserAbsences>>;
  todayKey: string;
  substitutes: { id: string; name: string }[];
  /** null when the substitute feature is switched off. */
  substituteModes: { vacation: SubstituteMode; other: SubstituteMode } | null;
  /** A mail provider can forward and the policy allows it (#93). */
  forwardingOffered: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Meine Abwesenheiten</CardTitle>
      </CardHeader>
      <CardContent>
        {absences.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted">Noch keine Abwesenheiten erfasst.</p>
        ) : (
          <ul className="space-y-2">
            {absences.map((a) => {
              // A request the person withdrew themselves is stored as REJECTED
              // with them as the decider; say so instead of "abgelehnt".
              const s =
                a.status === "REJECTED" && a.decidedById === a.userId
                  ? { label: "zurückgezogen", tone: "warning" as const }
                  : STATUS[a.status]!;
              const range = `${formatDayKey(berlinDayKey(a.startDate, "UTC"))} – ${formatDayKey(
                berlinDayKey(a.endDate, "UTC"),
              )}`;
              return (
                <li key={a.id} className="rounded-lg bg-white px-3 py-2.5 text-sm shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-ink">
                      {ABSENCE_LABEL[a.type]} · {range}
                    </span>
                    <div className="flex items-center gap-2">
                      <Badge tone={isSicknessKind(a.type) ? "info" : "neutral"}>
                        {a.hours != null
                          ? `${String(a.hours).replace(".", ",")} Std.`
                          : `${fmtDays(a.workingDaysCount)} ${a.type === "SICK" ? "Krankheitstage" : "Tage"}`}
                      </Badge>
                      <Badge tone={s.tone}>{s.label}</Badge>
                    </div>
                  </div>
                  {(a.halfDayStart || a.halfDayEnd) && (
                    <p className="mt-1 text-xs text-muted">
                      {a.halfDayStart && "Erster Tag halbtags. "}
                      {a.halfDayEnd && "Letzter Tag halbtags."}
                    </p>
                  )}
                  {a.type === "SICK" && (
                    <p className="mt-1 text-xs text-muted">
                      AU-Bescheinigung: {a.sickNoteOnFile ? "liegt vor" : "fehlt"}
                      {a.creditedBackFromVacation && (
                        <>
                          {" · Urlaub gutgeschrieben (§9 BUrlG) "}
                          <InfoHint>{`Die Krankheit fiel in genehmigten Urlaub. Die betroffenen Urlaubstage wurden wieder gutgeschrieben (§9 BUrlG).`}</InfoHint>
                        </>
                      )}
                    </p>
                  )}
                  {a.note && <p className="mt-1 text-xs text-muted">{a.note}</p>}
                  {substituteModes && (a.status === "PENDING" || a.status === "APPROVED") && (
                    <div className="mt-2 space-y-2 border-t border-black/[0.06] pt-2">
                      <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
                        {a.substitute ? `Vertretung: ${a.substitute.name}` : "Keine Vertretung"}
                        {a.substituteAway && <Badge tone="warning">Vertretung ist selbst abwesend</Badge>}
                        {a.forwardMail && a.substitute && <span>· Weiterleitung an {a.substitute.name}</span>}
                      </p>
                      {substituteChangeable({
                        status: a.status,
                        toKey: berlinDayKey(a.endDate, "UTC"),
                        todayKey,
                      }) && (
                        <SubstituteChangeForm
                          key={`${a.id}:${a.substituteUserId ?? ""}`}
                          idPrefix="own"
                          absenceId={a.id}
                          currentId={a.substituteUserId}
                          substitutes={substitutes}
                          required={a.type === "VACATION" && substituteModes.vacation === "required"}
                          action={changeSubstituteAction}
                        />
                      )}
                      {offered && a.substituteUserId && substituteChangeable({
                        status: a.status,
                        toKey: berlinDayKey(a.endDate, "UTC"),
                        todayKey,
                      }) && (
                        <ForwardingToggleForm
                          key={`${a.id}:${a.forwardMail}`}
                          idPrefix="own"
                          absenceId={a.id}
                          forwarded={a.forwardMail}
                          action={changeForwardingAction}
                        />
                      )}
                    </div>
                  )}
                  {a.type !== "SICK" && a.status === "PENDING" && (
                    <form action={withdrawRequestAction} className="mt-2 flex items-center gap-1.5">
                      <input type="hidden" name="absenceId" value={a.id} />
                      <button
                        type="submit"
                        className="text-xs font-medium text-danger hover:underline"
                      >
                        Antrag zurückziehen
                      </button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
