import type { Metadata } from "next";
import Link from "next/link";
import { Check, X, ChevronLeft, ChevronRight, HeartPulse, FileCheck2 } from "lucide-react";
import { requireAdmin } from "@/lib/session";
import { prisma } from "@/lib/db";
import { getAppSettings } from "@/lib/settings";
import { OWN_DECISION_MESSAGE, otherActingAdmins } from "@/lib/four-eyes";
import {
  getAbsencesForYear,
  getAbsencesInRange,
  getPendingAbsenceRequests,
  getSickCreditCandidates,
  getStaffVacationOverview,
  daysByYear,
  getVacationAccountWithProjection,
  previewYearEnd,
  type ProjectedVacationAccount,
} from "@/lib/absences";
import { getHolidaysInRange, resolveRegion } from "@/lib/holidays";
import {
  addDaysToKey,
  berlinDayKey,
  eachDayKey,
  formatDayKey,
  formatDays,
  formatHm,
  sickNoteDue,
  sickNoteDueKey,
  monthRangeOf,
} from "@/lib/time";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  CalendarLegend,
  MonthCalendar,
  formatMonth,
  type CalendarMark,
} from "@/components/calendar/month-calendar";
import { AdminRecordForm, ApproveRequestForm } from "./admin-forms";
import { SubstituteChangeForm } from "@/components/substitute-change-form";
import { ForwardingToggleForm } from "@/components/forwarding-toggle-form";
import { forwardingOffered } from "@/lib/autoreply/queries";
import { substituteChangeable, substituteMode } from "@/lib/substitute-rules";
import { AbsenceCorrectionPanel, type CorrectableAbsence } from "./correction-forms";
import {
  changeAbsenceForwardingAction,
  changeAbsenceSubstituteAction,
  closeYearAction,
  confirmSickNoteAction,
  creditBackSickAction,
  decideAbsenceAction,
} from "./actions";
import { ABSENCE_LABEL, isSicknessKind } from "@/lib/time/absence-kinds";
import type { AbsenceKind } from "@/lib/time/types";

export const metadata: Metadata = { title: "Abwesenheiten" };

function fmtKey(d: Date): string {
  return berlinDayKey(d, "UTC");
}

export default async function AdminAbsencesPage({
  searchParams,
}: {
  searchParams: Promise<{ monat?: string; fehler?: string; ok?: string }>;
}) {
  const admin = await requireAdmin();
  const { monat, fehler, ok } = await searchParams;

  const todayKey = berlinDayKey(new Date());
  const year = Number(todayKey.slice(0, 4));
  const month = Number(todayKey.slice(5, 7));
  const monthAnchor = /^\d{4}-\d{2}$/.test(monat ?? "") ? `${monat}-01` : `${todayKey.slice(0, 7)}-01`;
  const { from, to } = monthRangeOf(monthAnchor);
  // December: preview this year's closing; January–March: close last year.
  const yearEndYear = month === 12 ? year : month <= 3 ? year - 1 : null;

  const [pending, overview, candidates, settings, teamAbsences, employeeRows, othersCanDecide, yearEnd, offered] =
    await Promise.all([
      getPendingAbsenceRequests(),
      getStaffVacationOverview(year),
      getSickCreditCandidates(year),
      getAppSettings(),
      getAbsencesInRange(from, to),
      prisma.user.findMany({
        where: { active: true },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      }),
      otherActingAdmins(admin.id),
      yearEndYear ? previewYearEnd(yearEndYear) : Promise.resolve([]),
      forwardingOffered(),
    ]);
  const region = resolveRegion(null, settings); // company default for the team view
  // The substitute feature: off hides every substitute field on this page.
  const substitutesOn = settings.substitutePolicy.vacation !== "off";
  // Everybody except the requester can cover, so the requester is left out.
  const substitutesFor = (userId: string) => employeeRows.filter((e) => e.id !== userId);
  const requiredFor = (userId: string, type: AbsenceKind) =>
    substituteMode(settings.substitutePolicy, type, substitutesFor(userId).length) === "required";
  const holidays = await getHolidaysInRange(region, from, to);

  // The leave balance each pending holiday would leave, per person and year.
  // A request across New Year is split, each year only pays its own days.
  const accounts = new Map<string, ProjectedVacationAccount>();
  const pendingDays = new Map<string, Map<number, number>>();
  for (const r of pending) {
    if (r.type !== "VACATION") continue;
    const perYear = await daysByYear(r);
    pendingDays.set(r.id, perYear);
    for (const y of perYear.keys()) {
      const key = `${r.userId}:${y}`;
      if (!accounts.has(key)) accounts.set(key, await getVacationAccountWithProjection(r.userId, y));
    }
  }

  // Every absence on file this year, so an admin can correct one after the fact.
  const correctableRows = (
    await Promise.all(employeeRows.map((u) => getAbsencesForYear(u.id, year)))
  ).flat();
  const dueSickNotes = correctableRows.filter(
    (a) =>
      a.type === "SICK" &&
      (a.status === "APPROVED" || a.status === "PENDING") &&
      sickNoteDue(
        { fromKey: fmtKey(a.startDate), toKey: fmtKey(a.endDate), sickNoteOnFile: a.sickNoteOnFile },
        settings.auRequiredFromDay,
        todayKey,
      ),
  );
  const dueIds = new Set(dueSickNotes.map((a) => a.id));
  const nameOf = new Map(employeeRows.map((u) => [u.id, u.name]));

  const correctable: CorrectableAbsence[] = correctableRows.map((a) => ({
    id: a.id,
    userId: a.userId,
    type: a.type,
    startDate: fmtKey(a.startDate),
    endDate: fmtKey(a.endDate),
    halfDayStart: a.halfDayStart,
    halfDayEnd: a.halfDayEnd,
    sickNoteOnFile: a.sickNoteOnFile,
    sickNoteDue: dueIds.has(a.id),
    creditedBackFromVacation: a.creditedBackFromVacation,
    workingDaysCount: a.workingDaysCount,
    status: a.status,
    note: a.note,
    correctionReason: a.correctionReason,
  }));

  // Team-calendar marks: holidays + every employee's absence days in the month.
  const marks = new Map<string, CalendarMark[]>();
  const addMark = (key: string, mark: CalendarMark) => {
    const list = marks.get(key) ?? [];
    list.push(mark);
    marks.set(key, list);
  };
  for (const h of holidays) {
    addMark(h.dayKey, { tone: h.type === "PUBLIC" ? "holiday" : "gifted", label: h.name });
  }
  for (const a of teamAbsences) {
    const aFrom = fmtKey(a.startDate);
    const aTo = fmtKey(a.endDate);
    const tone: CalendarMark["tone"] = isSicknessKind(a.type)
      ? "sick"
      : a.status === "APPROVED"
        ? "vacation"
        : "vacation-pending";
    const verb = `${ABSENCE_LABEL[a.type]}${a.status === "PENDING" ? " (offen)" : ""}`;
    for (const key of eachDayKey(aFrom < from ? from : aFrom, aTo > to ? to : aTo)) {
      addMark(key, { tone, label: `${a.user.name}: ${verb}` });
    }
  }

  // Open or approved absences that have not ended: their substitute can still change.
  const openSubstitutions = correctableRows.filter((a) =>
    substituteChangeable({ status: a.status, toKey: fmtKey(a.endDate), todayKey }),
  );
  const prevMonth = addDaysToKey(from, -1).slice(0, 7);
  const nextMonth = addDaysToKey(to, 1).slice(0, 7);
  const yearEndOpen = yearEnd.some((r) => !r.closed);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-medium tracking-tight text-ink">Abwesenheiten</h1>
        <p className="text-sm text-muted">Anträge entscheiden, Krankheit und AU erfassen, Team im Blick behalten.</p>
      </header>

      {ok && (
        <p className="flex items-center gap-2 rounded-lg bg-lime/15 px-3 py-2 text-sm font-medium text-lime-dark">
          <Check className="h-4 w-4" /> {ok}
        </p>
      )}
      {fehler && <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm font-medium text-danger">{fehler}</p>}

      {/* ── Pending requests ── */}
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-1.5 text-base">
            Offene Anträge {pending.length > 0 && <Badge tone="warning">{pending.length}</Badge>}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {pending.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">Keine offenen Anträge.</p>
          ) : (
            <ul className="space-y-2">
              {pending.map((r) => {
                const startKey = fmtKey(r.startDate);
                const retro = startKey < berlinDayKey(r.createdAt);
                const afterByYear = [...(pendingDays.get(r.id) ?? [])].map(([y, days]) => {
                  const account = accounts.get(`${r.userId}:${y}`);
                  return {
                    year: y,
                    after: account ? Math.round((account.projectedRemaining - days) * 100) / 100 : null,
                  };
                });
                const otherYear = afterByYear.some((a) => a.year !== year);
                const own = r.userId === admin.id && othersCanDecide > 0;
                return (
                  <li
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-white px-3 py-2.5 text-sm shadow-xs"
                  >
                    <div>
                      <p className="flex flex-wrap items-center gap-2 font-medium text-ink">
                        {r.user.name} · {ABSENCE_LABEL[r.type]}
                        {retro && <Badge tone="warning">nachträglich</Badge>}
                        {otherYear &&
                          afterByYear
                            .filter((a) => a.year !== year)
                            .map((a) => (
                              <Badge key={a.year} tone="info">
                                {a.year}
                              </Badge>
                            ))}
                      </p>
                      <p className="text-muted">
                        {formatDayKey(startKey)}
                        {fmtKey(r.endDate) !== startKey && ` – ${formatDayKey(fmtKey(r.endDate))}`} ·{" "}
                        {r.hours != null ? (
                          <strong>{formatHm(r.hours * 3_600_000, false)} Std.</strong>
                        ) : (
                          <>
                            <strong>{formatDays(r.workingDaysCount)}</strong> Tage
                            {(r.halfDayStart || r.halfDayEnd) && " · mit Halbtag"}
                          </>
                        )}
                        {afterByYear.map(({ year: y, after }) =>
                          after === null ? null : (
                            <span key={y}>
                              {" · "}
                              <span className={after < 0 ? "font-medium text-danger" : ""}>
                                Resturlaub {y} danach {formatDays(after)}
                              </span>
                            </span>
                          ),
                        )}
                      </p>
                      {r.note && <p className="text-xs text-muted">{r.note}</p>}
                      {substitutesOn && (
                        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                          {r.substitute ? `Vertretung: ${r.substitute.name}` : "Keine Vertretung"}
                          {r.substituteAway && <Badge tone="warning">Vertretung ist selbst abwesend</Badge>}
                        </p>
                      )}
                    </div>
                    {own ? (
                      <p className="max-w-xs text-xs text-muted">{OWN_DECISION_MESSAGE}</p>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <ApproveRequestForm
                          absenceId={r.id}
                          currentId={r.substituteUserId}
                          required={requiredFor(r.userId, r.type)}
                          substitutes={substitutesOn ? substitutesFor(r.userId) : null}
                          forwardingOffered={offered}
                          forwardMail={r.forwardMail}
                        />
                        <form action={decideAbsenceAction}>
                          <input type="hidden" name="absenceId" value={r.id} />
                          <input type="hidden" name="decision" value="reject" />
                          <button className="inline-flex items-center gap-1 rounded-lg border border-danger/30 px-3 py-1.5 text-xs font-semibold text-danger hover:bg-danger/10">
                            <X className="h-3.5 w-3.5" /> Ablehnen
                          </button>
                        </form>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* ── Sick notes due (EFZG §5, setting "AU-Pflicht ab Tag") ── */}
      {dueSickNotes.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-1.5 text-base">
              AU-Bescheinigung fällig <Badge tone="warning">{dueSickNotes.length}</Badge>
            </CardTitle>
            <CardDescription>
              Ab dem {settings.auRequiredFromDay}. Krankheitstag. Bei gesetzlich Versicherten die eAU bei der
              Krankenkasse abrufen. Fällt die Krankheit in genehmigten Urlaub, werden diese Urlaubstage mit
              „AU liegt vor“ gleich gutgeschrieben (§9 BUrlG).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2">
              {dueSickNotes.map((a) => {
                const fromKey = fmtKey(a.startDate);
                const toKey = fmtKey(a.endDate);
                const dueKey = sickNoteDueKey({ fromKey, toKey, sickNoteOnFile: false }, settings.auRequiredFromDay);
                return (
                  <li
                    key={a.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-white px-3 py-2.5 text-sm shadow-xs"
                  >
                    <span>
                      <span className="font-medium text-ink">{nameOf.get(a.userId) ?? "—"}</span>{" "}
                      <span className="text-muted">
                        · krank {formatDayKey(fromKey)} – {formatDayKey(toKey)}
                        {dueKey && ` · fällig seit ${formatDayKey(dueKey)}`}
                      </span>
                    </span>
                    <form action={confirmSickNoteAction}>
                      <input type="hidden" name="sickId" value={a.id} />
                      <button className="inline-flex items-center gap-1 rounded-lg bg-teal px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-dark">
                        <FileCheck2 className="h-3.5 w-3.5" /> AU liegt vor
                      </button>
                    </form>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}

      {/* ── §9 credit for sick spells recorded before the one-click AU ── */}
      {candidates.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Krankheit während des Urlaubs (§9 BUrlG)</CardTitle>
            <CardDescription>
              Krankmeldungen mit AU, die in genehmigten Urlaub fallen und noch nicht gutgeschrieben sind.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2">
              {candidates.map((s) => (
                <li
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-white px-3 py-2.5 text-sm shadow-xs"
                >
                  <span>
                    <span className="font-medium text-ink">{s.user.name}</span> · krank{" "}
                    {formatDayKey(fmtKey(s.startDate))} – {formatDayKey(fmtKey(s.endDate))}
                  </span>
                  <form action={creditBackSickAction}>
                    <input type="hidden" name="sickId" value={s.id} />
                    <button className="inline-flex items-center gap-1 rounded-lg bg-teal px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-dark">
                      <HeartPulse className="h-3.5 w-3.5" /> Urlaub gutschreiben
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {/* ── Jahresabschluss ── */}
      {yearEndYear && yearEnd.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-1.5 text-base">
              Jahresabschluss {yearEndYear}
              {!yearEndOpen && <Badge tone="lime">abgeschlossen</Badge>}
            </CardTitle>
            <CardDescription>
              Friert den Urlaubsanspruch {yearEndYear} ein und trägt den Rest nach {yearEndYear + 1} vor. Es
              verfällt nichts automatisch: Resturlaub kann nur verfallen, wenn der Hinweis für {yearEndYear}{" "}
              rechtzeitig erteilt wurde; ein Verfall wird bei der Person gebucht. Erneut ausführen ersetzt den
              Übertrag.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 px-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-y border-black/[0.06] text-left text-xs uppercase tracking-wide text-muted">
                    <th className="px-5 py-2 font-medium">Mitarbeiter:in</th>
                    <th className="px-5 py-2 text-right font-medium">Anspruch</th>
                    <th className="px-5 py-2 text-right font-medium">Übertrag ein</th>
                    <th className="px-5 py-2 text-right font-medium">Buchungen</th>
                    <th className="px-5 py-2 text-right font-medium">Genommen</th>
                    <th className="px-5 py-2 text-right font-medium">Übertrag nach {yearEndYear + 1}</th>
                    <th className="px-5 py-2 font-medium">Hinweis {yearEndYear}</th>
                  </tr>
                </thead>
                <tbody>
                  {yearEnd.map((r) => (
                    <tr key={r.userId} className="border-b border-black/[0.04] last:border-0">
                      <td className="px-5 py-2.5 font-medium text-ink">
                        <Link href={`/admin/mitarbeitende/${r.userId}`} className="hover:text-teal">
                          {r.name}
                        </Link>
                      </td>
                      <td className="px-5 py-2.5 text-right font-mono tabular-nums">{formatDays(r.annual)}</td>
                      <td className="px-5 py-2.5 text-right font-mono tabular-nums">{formatDays(r.carryIn)}</td>
                      <td className="px-5 py-2.5 text-right font-mono tabular-nums">{formatDays(r.otherBookings)}</td>
                      <td className="px-5 py-2.5 text-right font-mono tabular-nums">{formatDays(r.taken)}</td>
                      <td className="px-5 py-2.5 text-right font-mono font-semibold tabular-nums">{formatDays(r.carryOut)}</td>
                      <td className="px-5 py-2.5">
                        {r.reminderGiven ? <Badge tone="lime">erteilt</Badge> : <Badge tone="warning">fehlt</Badge>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <form action={closeYearAction} className="flex flex-wrap items-center gap-3 px-5">
              <input type="hidden" name="year" value={yearEndYear} />
              <button
                disabled={todayKey <= `${yearEndYear}-12-31`}
                className="rounded-xl bg-teal px-4 py-2 text-sm font-medium text-white hover:bg-teal-dark disabled:cursor-not-allowed disabled:opacity-50"
              >
                Jahr {yearEndYear} abschließen
              </button>
              {todayKey <= `${yearEndYear}-12-31` && (
                <span className="text-xs text-muted">Möglich ab dem 1. Januar {yearEndYear + 1}.</span>
              )}
            </form>
          </CardContent>
        </Card>
      )}

      {/* ── Staff overview ── */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Urlaubsübersicht {year}</CardTitle>
          <CardDescription>Anspruch, Übertrag und Buchungen werden bei der Person gepflegt.</CardDescription>
        </CardHeader>
        <CardContent className="px-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-y border-black/[0.06] text-left text-xs uppercase tracking-wide text-muted">
                  <th className="px-5 py-2 font-medium">Mitarbeiter:in</th>
                  <th className="px-5 py-2 text-right font-medium">Anspruch</th>
                  <th className="px-5 py-2 text-right font-medium">Übertrag</th>
                  <th className="px-5 py-2 text-right font-medium">Buchungen</th>
                  <th className="px-5 py-2 text-right font-medium">Genommen</th>
                  <th className="px-5 py-2 text-right font-medium">Beantragt</th>
                  <th className="px-5 py-2 text-right font-medium">Verbleibend</th>
                  <th className="px-5 py-2 text-right font-medium">Krank</th>
                  <th className="px-5 py-2 font-medium">Hinweis {year}</th>
                </tr>
              </thead>
              <tbody>
                {overview.map(({ user, account }) => (
                  <tr key={user.id} className="border-b border-black/[0.04] last:border-0">
                    <td className="px-5 py-2.5 font-medium text-ink">
                      <Link href={`/admin/mitarbeitende/${user.id}`} className="hover:text-teal">
                        {user.name}
                      </Link>
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono tabular-nums">
                      {formatDays(account.entitlement.annual)}
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono tabular-nums">{formatDays(account.carryOver)}</td>
                    <td className="px-5 py-2.5 text-right font-mono tabular-nums">
                      {account.otherBookings !== 0 ? formatDays(account.otherBookings) : "—"}
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono tabular-nums">{formatDays(account.taken)}</td>
                    <td className="px-5 py-2.5 text-right font-mono tabular-nums text-muted">
                      {formatDays(account.planned)}
                    </td>
                    <td
                      className={`px-5 py-2.5 text-right font-mono tabular-nums ${
                        account.remaining < 0 ? "text-danger" : "text-lime-dark"
                      }`}
                    >
                      {formatDays(account.remaining)}
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono tabular-nums">{formatDays(account.sickDays)}</td>
                    <td className="px-5 py-2.5 text-xs">
                      {account.reminder ? (
                        <span className="text-muted">
                          erteilt {formatDayKey(berlinDayKey(account.reminder.sentAt)).slice(4)}
                        </span>
                      ) : (
                        <Link href={`/admin/mitarbeitende/${user.id}`} className="font-medium text-teal hover:underline">
                          erstellen
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* ── Admin entry + correction ── */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Abwesenheit eintragen</CardTitle>
            <CardDescription>Wird sofort verbucht, auch Sonderurlaub, Arzttermin (stundenweise), Bildungsurlaub.</CardDescription>
          </CardHeader>
          <CardContent>
            <AdminRecordForm employees={employeeRows} todayKey={todayKey} substitutesOn={substitutesOn} forwardingOffered={offered} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Abwesenheit nachträglich korrigieren</CardTitle>
            <CardDescription>
              Zeitraum, Art, halbe Tage und AU ändern oder stornieren. Urlaubstage werden neu gezählt; jede
              Änderung braucht eine Begründung und wird protokolliert.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <AbsenceCorrectionPanel employees={employeeRows} absences={correctable} year={year} />
          </CardContent>
        </Card>
      </div>

      {/* ── Substitutes of open and running absences ── */}
      {substitutesOn && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Vertretungen</CardTitle>
            <CardDescription>
              Vertretung offener und laufender Abwesenheiten ändern. Ist sie selbst abwesend, wird gewarnt.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {openSubstitutions.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted">Keine offenen oder laufenden Abwesenheiten.</p>
            ) : (
              <ul className="space-y-2">
                {openSubstitutions.map((a) => (
                    <li key={a.id} className="rounded-lg bg-white px-3 py-2.5 text-sm shadow-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-ink">{nameOf.get(a.userId) ?? "—"}</span>
                        <span className="text-muted">
                          · {ABSENCE_LABEL[a.type]} · {formatDayKey(fmtKey(a.startDate))} – {formatDayKey(fmtKey(a.endDate))}
                        </span>
                        {a.status === "PENDING" && <Badge tone="warning">ausstehend</Badge>}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                        <span>{a.substitute ? `Vertretung: ${a.substitute.name}` : "Keine Vertretung"}</span>
                        {a.substituteAway && <Badge tone="warning">Vertretung ist selbst abwesend</Badge>}
                        {a.forwardMail && a.substitute && <span>· Weiterleitung an {a.substitute.name}</span>}
                      </div>
                      <div className="mt-2">
                        <SubstituteChangeForm
                          key={`${a.id}:${a.substituteUserId ?? ""}`}
                          idPrefix="admin"
                          absenceId={a.id}
                          currentId={a.substituteUserId}
                          substitutes={substitutesFor(a.userId)}
                          required={requiredFor(a.userId, a.type)}
                          action={changeAbsenceSubstituteAction}
                        />
                      </div>
                      {offered && a.substituteUserId && (
                        <div className="mt-2">
                          <ForwardingToggleForm
                            key={`${a.id}:${a.forwardMail}`}
                            idPrefix="admin"
                            absenceId={a.id}
                            forwarded={a.forwardMail}
                            action={changeAbsenceForwardingAction}
                          />
                        </div>
                      )}
                    </li>
                  ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {/* ── Team calendar ── */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">Teamkalender {formatMonth(monthAnchor)}</CardTitle>
            <div className="flex items-center gap-1">
              <Link href={`/admin/abwesenheiten?monat=${prevMonth}`} className="rounded-lg p-1.5 text-muted hover:bg-surface hover:text-ink" aria-label="Vormonat">
                <ChevronLeft className="h-4 w-4" />
              </Link>
              <Link href={`/admin/abwesenheiten?monat=${nextMonth}`} className="rounded-lg p-1.5 text-muted hover:bg-surface hover:text-ink" aria-label="Folgemonat">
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
              { tone: "gifted", label: "Sonderfrei" },
              { tone: "vacation", label: "Urlaub / Abwesenheit" },
              { tone: "vacation-pending", label: "beantragt" },
              { tone: "sick", label: "Krank" },
            ]}
          />
        </CardContent>
      </Card>
    </div>
  );
}
