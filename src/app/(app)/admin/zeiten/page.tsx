import type { Metadata } from "next";
import { SectionTabs, TIMES_TABS } from "@/components/layout/section-tabs";
import Link from "next/link";
import { formatInTimeZone } from "date-fns-tz";
import { ChevronLeft, ChevronRight, FileSpreadsheet, FileText, Database } from "lucide-react";
import { requireAdmin } from "@/lib/session";
import { OWN_DECISION_MESSAGE, otherActingAdmins } from "@/lib/four-eyes";
import { prisma } from "@/lib/db";
import { describePunches, loadEntryHistories, PUNCH_SELECT } from "@/lib/entry-history";
import { getTimesheet } from "@/lib/timesheet";
import { findRemoteReviewFlags, reviewStateByDay } from "@/lib/punch-review";
import { findMinijobRecordingIssues } from "@/lib/minijob-deadline";
import {
  addDaysToKey,
  berlinDayKey,
  berlinDayRange,
  BUSINESS_TZ,
  formatClock,
  formatDayKey,
  formatMonth,
  monthRangeOf,
  recordingIssueText,
} from "@/lib/time";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { InfoHint } from "@/components/ui/info-hint";
import { PeriodTotals, TimesheetTable, ViolationList } from "../../zeiten/views";
import { EntryEditor, type EditableEntry, type EntryHistoryItem } from "./entry-editor";
import { MonthClosingControls } from "./month-closing";
import { getMonthClosing } from "@/lib/month-closing";

export const metadata: Metadata = { title: "Alle Zeiten" };

/** Berlin wall-clock "YYYY-MM-DDTHH:mm" — the format <input datetime-local> wants. */
function berlinLocal(instant: Date): string {
  return formatInTimeZone(instant, BUSINESS_TZ, "yyyy-MM-dd'T'HH:mm");
}

/** "Mo, 06.10.2026, 08:00–16:30", with the end date when it is another day. */
function spanLabel(start: Date, end: Date | null): string {
  const startKey = berlinDayKey(start);
  const head = `${formatDayKey(startKey)}, ${formatClock(start)}`;
  if (!end) return `${head}–offen`;
  const endKey = berlinDayKey(end);
  return endKey === startKey
    ? `${head}–${formatClock(end)}`
    : `${head} – ${formatDayKey(endKey)}, ${formatClock(end)}`;
}

/**
 * The month's ACTIVE entries as raw, UN-CLIPPED rows for the override list.
 *
 * Deliberately NOT the timesheet's day segments: those are clipped to the
 * calendar day being displayed, which is precisely what turns a shift running
 * past midnight into a "00:00" start on the following day. An admin correcting
 * such an entry has to see and edit its true bounds, not the clipped view.
 */
async function loadEditableEntries(
  userId: string,
  fromKey: string,
  toKey: string,
): Promise<EditableEntry[]> {
  const rows = await prisma.timeEntry.findMany({
    where: {
      userId,
      status: "ACTIVE",
      start: { gte: berlinDayRange(fromKey).start, lt: berlinDayRange(toKey).end },
    },
    orderBy: { start: "asc" },
    select: {
      id: true, userId: true, type: true, start: true, end: true,
      source: true, note: true, supersedesId: true, noBreak: true,
      clockEvents: PUNCH_SELECT,
    },
  });
  const histories = await loadEntryHistories(rows);

  return rows.map((r) => {
    const startKey = berlinDayKey(r.start);
    return {
      id: r.id,
      userId: r.userId,
      type: r.type,
      startLocal: berlinLocal(r.start),
      endLocal: r.end ? berlinLocal(r.end) : null,
      dayLabel: formatDayKey(startKey),
      startClock: formatClock(r.start),
      endClock: r.end ? formatClock(r.end) : "offen",
      crossesMidnight: r.end !== null && berlinDayKey(r.end) !== startKey,
      // Clock times are rendered as HH:mm, so the whole first minute of a Berlin
      // day reads as "00:00" — flag the same window the display collapses.
      startsAtMidnight: r.start.getTime() - berlinDayRange(startKey).start.getTime() < 60_000,
      note: r.note,
      source: r.source,
      punches: describePunches(r.clockEvents),
      history: (histories.get(r.id) ?? []).map(
        (v): EntryHistoryItem => ({
          id: v.id,
          type: v.type,
          span: spanLabel(v.start, v.end),
          source: v.source,
          punches: v.punches,
          changedAt: formatInTimeZone(v.replaced.at, BUSINESS_TZ, "dd.MM.yyyy, HH:mm"),
          changedBy: v.replaced.actor,
          reason: v.replaced.reason,
        }),
      ),
      startMs: r.start.getTime(),
      endMs: r.end ? r.end.getTime() : null,
      noBreak: r.noBreak,
    };
  });
}

export default async function AdminTimesheetsPage({
  searchParams,
}: {
  searchParams: Promise<{ user?: string; monat?: string }>;
}) {
  const admin = await requireAdmin();
  const { user, monat } = await searchParams;

  const employees = await prisma.user.findMany({
    orderBy: [{ active: "desc" }, { name: "asc" }],
    select: { id: true, name: true, active: true, isMinijob: true },
  });

  const selectedId = employees.find((e) => e.id === user)?.id ?? employees[0]?.id ?? "";
  const todayKey = berlinDayKey(new Date());
  const monthKey = /^\d{4}-\d{2}$/.test(monat ?? "") ? monat! : todayKey.slice(0, 7);
  const anchor = `${monthKey}-01`;
  const { from, to } = monthRangeOf(anchor);

  const prevMonth = addDaysToKey(from, -1).slice(0, 7);
  const nextMonth = addDaysToKey(to, 1).slice(0, 7);

  const [timesheet, editableEntries] = selectedId
    ? await Promise.all([
        getTimesheet(selectedId, "month", anchor, new Date()),
        loadEditableEntries(selectedId, from, to),
      ])
    : [null, []];

  const reviewDays = timesheet
    ? reviewStateByDay(
        await findRemoteReviewFlags({ fromKey: from, toKey: to, userId: selectedId, period: timesheet.period }),
      )
    : {};

  const recordingIssues = employees.find((e) => e.id === selectedId)?.isMinijob
    ? await findMinijobRecordingIssues({ fromKey: from, toKey: to, userId: selectedId })
    : [];

  const closing = selectedId ? await getMonthClosing(selectedId, monthKey) : null;
  const closedNote = closing
    ? `Abgeschlossen am ${formatInTimeZone(closing.closedAt, BUSINESS_TZ, "dd.MM.yyyy")}${closing.closedBy ? ` von ${closing.closedBy}` : ""}`
    : null;
  const selectedName = employees.find((e) => e.id === selectedId)?.name ?? "";

  const linkFor = (m: string) => `/admin/zeiten?user=${selectedId}&monat=${m}`;

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <h1 className="text-2xl font-medium tracking-tight text-ink">Alle Zeiten</h1>
        <SectionTabs tabs={TIMES_TABS} active="/admin/zeiten" />
      </header>

      {/* ── Filter ── */}
      <Card>
        <CardContent className="pt-5">
          <form className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1.5">
              <span className="inline-flex items-center gap-1 text-sm font-medium text-ink">
                <label htmlFor="admin-zeiten-user">Mitarbeiter:in</label>
              </span>
              <select
                id="admin-zeiten-user"
                name="user"
                defaultValue={selectedId}
                className="h-10 min-w-56 rounded-xl border border-black/10 bg-white px-3 text-sm text-ink shadow-xs"
              >
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                    {e.active ? "" : " (inaktiv)"}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-ink">Monat</span>
              <input
                type="month"
                name="monat"
                defaultValue={monthKey}
                className="h-10 rounded-xl border border-black/10 bg-white px-3 text-sm text-ink shadow-xs"
              />
            </label>
            <button className="h-10 rounded-xl bg-teal px-4 text-sm font-medium text-white hover:bg-teal-dark">
              Anzeigen
            </button>
          </form>
        </CardContent>
      </Card>

      {!timesheet ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted">
            Keine Mitarbeitenden vorhanden.
          </CardContent>
        </Card>
      ) : (
        <>
          {/* ── Month header + nav + exports ── */}
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <CardTitle className="text-base">{formatMonth(anchor)}</CardTitle>
                <div className="flex items-center gap-1">
                  <Link href={linkFor(prevMonth)} className="rounded-lg p-1.5 text-muted hover:bg-surface hover:text-ink" aria-label="Vormonat">
                    <ChevronLeft className="h-4 w-4" />
                  </Link>
                  <Link href={linkFor(nextMonth)} className="rounded-lg p-1.5 text-muted hover:bg-surface hover:text-ink" aria-label="Folgemonat">
                    <ChevronRight className="h-4 w-4" />
                  </Link>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <PeriodTotals period={timesheet.period} />
              {monthKey < todayKey.slice(0, 7) && (
                <MonthClosingControls
                  userId={selectedId}
                  userName={selectedName}
                  monthKey={monthKey}
                  monthLabel={formatMonth(anchor)}
                  closedNote={closedNote}
                />
              )}
              <div className="flex flex-wrap gap-2">
                <ExportLink
                  href={`/api/admin/export/monat?user=${selectedId}&monat=${monthKey}&format=pdf`}
                  icon={<FileText className="h-4 w-4" />}
                  label="Monats-PDF"
                />
                <ExportLink
                  href={`/api/admin/export/monat?user=${selectedId}&monat=${monthKey}&format=csv`}
                  icon={<FileSpreadsheet className="h-4 w-4" />}
                  label="Monats-CSV"
                />
                <form action="/api/admin/export/roh" method="get" className="inline-flex flex-wrap items-center gap-2">
                  <input type="hidden" name="monat" value={monthKey} />
                  <select
                    name="user"
                    defaultValue={selectedId}
                    aria-label="Rohdaten für"
                    className="h-9 rounded-xl border border-black/10 bg-white px-2 text-sm text-ink"
                  >
                    <option value={selectedId}>{employees.find((e) => e.id === selectedId)?.name}</option>
                    <option value="">alle Mitarbeitenden</option>
                  </select>
                  <label className="inline-flex items-center gap-1.5 text-sm text-ink">
                    <input type="checkbox" name="versionen" value="1" className="h-4 w-4 rounded-sm border-black/20 accent-lime" />
                    mit ersetzten Fassungen
                  </label>
                  <button className="inline-flex items-center gap-2 rounded-xl border border-teal/30 bg-white px-3.5 py-2 text-sm font-medium text-teal hover:bg-surface">
                    <Database className="h-4 w-4" /> Rohdaten-CSV
                  </button>
                </form>
              </div>
            </CardContent>
          </Card>

          {timesheet.period.hasOpenAnomaly && (
            <div className="flex items-start gap-2 rounded-xl border border-danger/20 bg-danger/10 px-4 py-3 text-sm text-danger">
              <Badge tone="danger">offen</Badge>
              <span>
                In diesem Monat gibt es einen offenen oder über 16 Stunden langen Eintrag (vermutlich vergessenes Ausstempeln) —
                bitte über eine Korrektur richtigstellen.
              </span>
            </div>
          )}

          {recordingIssues.length > 0 && (
            <div className="rounded-xl border border-danger/20 bg-danger/10 px-4 py-3 text-sm text-danger">
              <p className="font-medium">Minijob: Aufzeichnungsfrist nach MiLoG §17 nicht eingehalten oder offen</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {recordingIssues.map((r) => (
                  <li key={r.entryId}>
                    {formatDayKey(r.dayKey)}: {recordingIssueText(r)}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <TimesheetTable period={timesheet.period} violations={timesheet.violations} reviewDays={reviewDays} />
          <ViolationList violations={timesheet.violations} />

          {/* ── Per-entry admin override ── */}
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <CardTitle className="text-base">Einzelne Zeiten korrigieren</CardTitle>
                <InfoHint>{`Die tatsächlich gespeicherten Stempelungen dieses Monats — nicht die auf den Kalendertag zugeschnittene Tabellenansicht. Hier kann die Verwaltung eine falsch erfasste Zeit direkt richtigstellen, auch rückwirkend und ohne Antrag der betroffenen Person.`}</InfoHint>
              </div>
              <CardDescription>
                Zeigt jede erfasste Stempelung mit ihrem echten Beginn und Ende. Eine Änderung
                wirkt sofort, überschreibt aber nichts: der bisherige Wert bleibt als ersetzte
                Version erhalten und die Änderung steht mit Grund im{" "}
                <Link href="/admin/protokoll" className="text-teal underline underline-offset-2">
                  Änderungsprotokoll
                </Link>
                .
              </CardDescription>
            </CardHeader>
            <CardContent>
              <EntryEditor
                entries={editableEntries}
                lockedReason={
                  closing
                    ? `${formatMonth(anchor)} ist abgeschlossen. Zum Korrigieren den Monat zuerst wieder öffnen.`
                    : selectedId === admin.id && (await otherActingAdmins(admin.id)) > 0
                    ? OWN_DECISION_MESSAGE
                    : undefined
                }
              />
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

function ExportLink({
  href,
  icon,
  label,
  info,
}: {
  href: string;
  icon: React.ReactNode;
  label: string;
  info?: string;
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Link
        href={href}
        className="inline-flex items-center gap-2 rounded-xl border border-teal/30 bg-white px-3.5 py-2 text-sm font-medium text-teal hover:bg-surface"
      >
        {icon}
        {label}
      </Link>
      {info && <InfoHint>{info}</InfoHint>}
    </span>
  );
}
