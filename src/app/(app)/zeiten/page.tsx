import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { requireUser } from "@/lib/session";
import {
  berlinDayKey,
  berlinDayRange,
  formatClock,
  formatDayKeyLong,
  formatLocalInput,
  formatMonth,
  parseDayKey,
} from "@/lib/time";
import {
  getTimesheet,
  getTodayView,
  type TimesheetView,
} from "@/lib/timesheet";
import { getUserCorrections, getOpenEntries, RESOLVE_OPEN_AFTER_MS } from "@/lib/corrections";
import { findRemoteReviewFlags, reviewStateByDay } from "@/lib/punch-review";
import { cn } from "@/lib/cn";
import { prisma } from "@/lib/db";
import { closedMonthMessage } from "@/lib/month-closing";
import { ClockCard } from "./clock-card";
import { OvertimeCard } from "./overtime-card";
import { getOvertimeAccount } from "@/lib/overtime";
import { CorrectionForm, type CorrectableEntry } from "./correction-form";
import { OpenEntryForm, type OpenEntry } from "./open-entry-form";
import {
  DayDetail,
  MyCorrections,
  OpenAnomalyBanner,
  PeriodTotals,
  TimesheetTable,
  ViolationList,
} from "./views";
import { clockIn, clockOut, endBreak, startBreak } from "./actions";
import { ABSENCE_LABEL } from "@/lib/time/absence-kinds";

export const metadata: Metadata = { title: "Meine Zeiten" };

const VIEWS: { key: TimesheetView; label: string }[] = [
  { key: "day", label: "Tag" },
  { key: "week", label: "Woche" },
  { key: "month", label: "Monat" },
];

const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A well-formed AND real calendar date (rejects e.g. 2026-13-01, 2026-02-30). */
function isValidAnchor(d: string | undefined): d is string {
  if (!d || !DAY_KEY_RE.test(d)) return false;
  const [y, m, day] = parseDayKey(d);
  const dt = new Date(Date.UTC(y, m - 1, day));
  return (
    dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === day
  );
}

export default async function ZeitenPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; d?: string; korrektur?: string }>;
}) {
  const user = await requireUser();
  const sp = await searchParams;

  const asOf = new Date();
  const todayKey = berlinDayKey(asOf);
  const view: TimesheetView =
    sp.view === "day" || sp.view === "month" ? sp.view : "week";
  const anchor = isValidAnchor(sp.d) ? sp.d : todayKey;

  const [today, sheet, corrections, openEntries, overtime] = await Promise.all([
    getTodayView(user.id, asOf),
    getTimesheet(user.id, view, anchor, asOf),
    getUserCorrections(user.id),
    // Every still-running entry, regardless of age. One of these blocking a
    // clock-in is the whole lockout bug, so it is loaded on every view.
    getOpenEntries(user.id),
    getOvertimeAccount(user.id, asOf),
  ]);

  const reviewDays = reviewStateByDay(
    await findRemoteReviewFlags({
      fromKey: sheet.range.from,
      toKey: sheet.range.to,
      userId: user.id,
      period: sheet.period,
      asOf,
    }),
  );

  // Only entries old enough to be implausible need the resolution form; a
  // normally-running shift is ended with the ordinary "Ausstempeln" button.
  const stale: OpenEntry[] = openEntries
    .filter((e) => asOf.getTime() - e.start.getTime() > RESOLVE_OPEN_AFTER_MS)
    .map((e) => ({
      id: e.id,
      type: e.type,
      startLocal: formatLocalInput(e.start),
      label: `${e.type === "BREAK" ? "Pause" : "Arbeit"} seit ${formatDayKeyLong(
        berlinDayKey(e.start),
      )} ${formatClock(e.start)}`,
      // Suggest the end of the started day rather than "now", so a forgotten
      // clock-out does not silently book days of phantom working time.
      suggestedEndLocal: suggestEnd(e.start),
    }));

  const closedNotice = await closedMonthMessage(prisma, user.id, sheet.range.from, sheet.range.to);
  const href = (v: TimesheetView, d: string) => `/zeiten?view=${v}&d=${d}`;

  // WORK entries on the viewed day that the employee can correct, each with the
  // break recorded inside it. Breaks are not offered as entries of their own —
  // they are stated with the work time. Full (un-clipped) bounds, so a
  // cross-midnight shift prefills its true span.
  const dayForForm = view === "day" ? sheet.period.days[0] : undefined;
  const correctableById = new Map<string, CorrectableEntry>();
  for (const s of dayForForm?.segments ?? []) {
    if (s.type !== "WORK" || s.running || !s.entryId || correctableById.has(s.entryId)) continue;
    const inner = (dayForForm?.segments ?? []).filter(
      (b) =>
        b.type === "BREAK" &&
        !b.autoCompleted &&
        b.entryStart.getTime() >= s.entryStart.getTime() &&
        b.entryEnd.getTime() <= s.entryEnd.getTime(),
    );
    const only = inner.length === 1 ? inner[0]! : null;
    correctableById.set(s.entryId, {
      id: s.entryId,
      startLocal: formatLocalInput(s.entryStart),
      endLocal: formatLocalInput(s.entryEnd),
      label: `Arbeit ${formatClock(s.entryStart)}–${formatClock(s.entryEnd)}`,
      breakStartLocal: only ? formatLocalInput(only.entryStart) : null,
      breakEndLocal: only ? formatLocalInput(only.entryEnd) : null,
      noBreak: !!s.noBreak,
    });
  }
  // A work time that was never clocked out produces no day segment once it is
  // implausibly old, so it is added from `openEntries`; correcting it is the
  // way to give it an end (correcting an open entry is allowed at any age).
  if (view === "day") {
    for (const e of openEntries) {
      if (e.type !== "WORK" || berlinDayKey(e.start) !== anchor || correctableById.has(e.id)) continue;
      correctableById.set(e.id, {
        id: e.id,
        startLocal: formatLocalInput(e.start),
        endLocal: suggestEnd(e.start),
        label: `Arbeit ab ${formatClock(e.start)} (nie ausgestempelt)`,
        breakStartLocal: null,
        breakEndLocal: null,
        noBreak: false,
      });
    }
  }
  const correctable: CorrectableEntry[] = [...correctableById.values()];

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-medium tracking-tight text-ink">Meine Zeiten</h1>
        <p className="text-sm text-muted">
          Kommen &amp; Gehen, Pausen und Ihre Stundenübersicht.
        </p>
      </header>

      <ClockCard
        state={today.live.state}
        runningSinceISO={today.live.since ? today.live.since.toISOString() : null}
        workedMsAtRender={today.day.workedMs}
        breakMsAtRender={today.day.breakMs}
        expectedMs={today.day.expectedMs}
        absenceMs={today.day.absenceMs}
        absenceLabel={
          today.day.absence ? ABSENCE_LABEL[today.day.absence.kind] : null
        }
        renderAtISO={asOf.toISOString()}
        dayEndsAtISO={berlinDayRange(todayKey).end.toISOString()}
        actions={{ clockIn, clockOut, startBreak, endBreak }}
      />

      {overtime && <OvertimeCard account={overtime} />}

      <section className="space-y-4">
        {/* View switcher + period navigation */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-xl bg-surface p-1">
            {VIEWS.map((v) => (
              <Link
                key={v.key}
                href={href(v.key, anchor)}
                className={cn(
                  "rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
                  view === v.key
                    ? "bg-white text-teal shadow-xs"
                    : "text-muted hover:text-ink",
                )}
              >
                {v.label}
              </Link>
            ))}
          </div>

          <div className="flex items-center gap-1">
            <Link
              href={href(view, sheet.prevAnchor)}
              aria-label="Vorheriger Zeitraum"
              className="rounded-lg border border-black/10 bg-white p-2 text-ink hover:bg-surface"
            >
              <ChevronLeft className="h-4 w-4" />
            </Link>
            <span className="min-w-[10rem] text-center text-sm font-medium text-ink">
              {periodLabel(view, sheet.range, anchor)}
            </span>
            <Link
              href={href(view, sheet.nextAnchor)}
              aria-label="Nächster Zeitraum"
              className="rounded-lg border border-black/10 bg-white p-2 text-ink hover:bg-surface"
            >
              <ChevronRight className="h-4 w-4" />
            </Link>
            <Link
              href={href(view, todayKey)}
              className="ml-1 rounded-lg border border-black/10 bg-white px-3 py-2 text-sm font-medium text-teal hover:bg-surface"
            >
              Heute
            </Link>
          </div>
        </div>

        {/* Rendered on EVERY view: a stale open entry blocks clocking in, so the
            way out of it must not be hidden behind switching to the day view. */}
        <OpenEntryForm entries={stale} />

        {stale.length === 0 && sheet.period.hasOpenAnomaly && <OpenAnomalyBanner />}

        {closedNotice && (
          <p className="rounded-xl border border-black/10 bg-surface px-4 py-3 text-sm text-ink">{closedNotice}</p>
        )}

        {view === "day" && sheet.period.days[0] ? (
          <>
            <DayDetail
              day={sheet.period.days[0]}
              violations={sheet.violations}
              review={reviewDays[sheet.period.days[0]!.date]}
              correctHref={
                correctable[0] ? `${href("day", anchor)}&korrektur=${correctable[0].id}#korrektur` : undefined
              }
            />
            <CorrectionForm
              key={sp.korrektur ?? "form"}
              dayKey={anchor}
              entries={correctable}
              initialEntryId={sp.korrektur}
            />
          </>
        ) : (
          <>
            <PeriodTotals period={sheet.period} />
            <TimesheetTable period={sheet.period} violations={sheet.violations} reviewDays={reviewDays} />
            <ViolationList violations={sheet.violations} dayHref={(d) => href("day", d)} />
            <p className="text-sm text-muted">
              Zum Nachtragen oder Korrigieren einer Zeit in die{" "}
              <Link href={href("day", anchor)} className="font-medium text-teal underline">
                Tagesansicht
              </Link>{" "}
              wechseln.
            </p>
          </>
        )}

        <MyCorrections rows={corrections} />
      </section>
    </div>
  );
}

/**
 * A plausible end for a forgotten clock-out: 17:00 on the day the entry started,
 * or start + 1 min if the entry began later than that. Never "now" — a punch left
 * open over a weekend would otherwise suggest booking 60+ hours of work.
 */
function suggestEnd(start: Date): string {
  const dayKey = berlinDayKey(start);
  const startLocal = formatLocalInput(start);
  const candidate = `${dayKey}T17:00`;
  return candidate > startLocal ? candidate : startLocal;
}

function periodLabel(
  view: TimesheetView,
  range: { from: string; to: string },
  anchor: string,
): string {
  if (view === "day") return formatDayKeyLong(anchor);
  if (view === "month") return formatMonth(anchor);
  // week: "15.06. – 21.06.2026"
  const [, fm, fd] = range.from.split("-");
  const [ty, tm, td] = range.to.split("-");
  return `${fd}.${fm}. – ${td}.${tm}.${ty}`;
}
