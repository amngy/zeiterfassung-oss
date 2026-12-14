// Admin bulk confirmation "keine Pause" for PAST shifts from which the
// Pausenautomatik deducted minutes.
//
// The deduction is derived at calculation time and nothing is stored, so the
// only way to stop it for a shift is the per-entry flag the single editor sets
// (TimeEntry.noBreak). This module sets that very flag on many shifts of ONE
// person in one reviewed, audited step.
//
// Rules:
//  - PREVIEW FIRST. The admin sees every shift that would be touched, and the
//    ones that cannot be, with the reason.
//  - Same mechanism as the editor. Each WORK entry of a confirmed shift is
//    superseded by a new MANUAL version with noBreak set, through
//    applyEntryChange: closed months, overlaps and the per-entry audit row are
//    enforced there, not duplicated here.
//  - The server recomputes the candidates on apply and refuses any entry the
//    current preview does not contain.
//  - One summary audit row per run; a run can be undone as a whole.
//  - The §4 ArbZG finding stays: confirming "no break" removes the deduction,
//    not the duty to give a break.

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { applyEntryChange, CorrectionError } from "@/lib/corrections";
import { closedMonthMessage, monthKeysBetween } from "@/lib/month-closing";
import { assertNotOwnDecision } from "@/lib/four-eyes";
import { loadRuleContext } from "@/lib/timesheet";
import {
  addDaysToKey,
  berlinDayKey,
  berlinDayRange,
  buildShifts,
  type CalcOptions,
  type EntryInput,
} from "@/lib/time";
import { resolveAutoBreak } from "@/lib/time/breaks";

export class BulkNoBreakError extends Error {}

export type NoBreakFilter = "admin" | "all";

export const STALE_PREVIEW_MESSAGE = "Die Vorschau ist veraltet. Bitte neu laden.";

const HOUR_MS = 3_600_000;
const MIN_MS = 60_000;
const DAY_MS = 86_400_000;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
/** A bulk confirmation is a clean-up of a period, not a data migration. */
const MAX_RANGE_DAYS = 366;

/** An ACTIVE entry as the selection needs it. */
export interface CandidateEntry {
  id: string;
  type: "WORK" | "BREAK";
  start: Date;
  end: Date | null;
  source: "CLOCK" | "MANUAL";
  createdById: string | null;
  batchId: string | null;
  supersedesId: string | null;
  noBreak: boolean;
}

export type SkipLabel =
  | "Monat abgeschlossen"
  | "Noch offen"
  | "Bereits als ohne Pause bestätigt";

export interface NoBreakRow {
  dayKey: string;
  start: Date;
  end: Date;
  recordedBreakMs: number;
  autoBreakMs: number;
  /** Net working time with the deduction (what the timesheet shows now). */
  workedMsBefore: number;
  /** Net working time once "keine Pause" is confirmed. */
  workedMsAfter: number;
  /** WORK entries of the shift; these are what gets a new version. */
  entryIds: string[];
  origin: string;
  /** Every WORK entry was entered by somebody other than the person. */
  adminEntered: boolean;
  /** Recorded working time over the first / second §4 threshold. */
  over6h: boolean;
  over9h: boolean;
  /** Some break was recorded already: probably a break WAS taken. */
  shortBreakRecorded: boolean;
  preselected: boolean;
}

export interface NoBreakSkip {
  dayKey: string;
  start: Date;
  end: Date;
  reason: SkipLabel;
}

export interface SelectArgs {
  entries: CandidateEntry[];
  calc: CalcOptions;
  /** The person the entries belong to. */
  userId: string;
  fromKey: string;
  toKey: string;
  filter: NoBreakFilter;
  /** "YYYY-MM" keys of the person's closed months. */
  closedMonths: ReadonlySet<string>;
}

function originOf(e: CandidateEntry): string {
  if (e.source === "CLOCK") return "Stempeluhr";
  if (e.batchId) return "Nachtrag";
  if (e.supersedesId) return "Korrektur";
  return "Manuell";
}

/**
 * The shifts of the range that carry an automatic break deduction, as rows the
 * admin can confirm, plus the in-range shifts that cannot be offered and why.
 * Pure: no database, no clock.
 */
export function selectNoBreakCandidates(args: SelectArgs): { rows: NoBreakRow[]; skipped: NoBreakSkip[] } {
  const { entries, calc, userId, fromKey, toKey, filter, closedMonths } = args;

  // Rate the shifts WITHOUT the confirmation, so a shift that is already
  // confirmed still shows what was (or would be) deducted and can be named as
  // "already confirmed" instead of silently vanishing.
  const raw: EntryInput[] = entries.map((e) => ({
    id: e.id, type: e.type, start: e.start, end: e.end, noBreak: false,
  }));
  const shifts = buildShifts(raw, calc);
  const work = entries.filter((e) => e.type === "WORK");
  const asOf = calc.asOf.getTime();

  const rows: NoBreakRow[] = [];
  const skipped: NoBreakSkip[] = [];

  for (const shift of shifts) {
    if (shift.dayKey < fromKey || shift.dayKey > toKey) continue;

    // Open or unassessable: nothing to confirm yet, whatever the filter says.
    if (shift.running || shift.anomaly) {
      skipped.push({ dayKey: shift.dayKey, start: shift.start, end: shift.end, reason: "Noch offen" });
      continue;
    }
    if (shift.autoBreakMs <= 0) continue; // nothing deducted: not listed

    const inShift = work.filter(
      (e) => e.start.getTime() < shift.end.getTime() && (e.end?.getTime() ?? asOf) > shift.start.getTime(),
    );
    const adminEntered =
      inShift.length > 0 &&
      inShift.every((e) => e.source === "MANUAL" && e.createdById !== null && e.createdById !== userId);
    // Clocked shifts are simply not part of the admin filter.
    if (filter === "admin" && !adminEntered) continue;

    const base = { dayKey: shift.dayKey, start: shift.start, end: shift.end };
    if (inShift.some((e) => e.noBreak)) {
      skipped.push({ ...base, reason: "Bereits als ohne Pause bestätigt" });
      continue;
    }
    const months = monthKeysBetween(shift.dayKey, berlinDayKey(new Date(shift.end.getTime() - 1)));
    if (months.some((m) => closedMonths.has(m))) {
      skipped.push({ ...base, reason: "Monat abgeschlossen" });
      continue;
    }

    const origins = new Set(inShift.map(originOf));
    const rules = resolveAutoBreak(calc.autoBreak, shift.dayKey)?.rules;
    const recordedWorkMs = shift.presenceMs - shift.recordedBreakMs;
    const shortBreakRecorded = shift.recordedBreakMs > 0;

    rows.push({
      ...base,
      recordedBreakMs: shift.recordedBreakMs,
      autoBreakMs: shift.autoBreakMs,
      workedMsBefore: shift.workedMs,
      workedMsAfter: shift.workedMs + shift.autoBreakMs,
      entryIds: inShift.map((e) => e.id),
      origin: origins.size === 1 ? [...origins][0]! : "Gemischt",
      adminEntered,
      over6h: recordedWorkMs > (rules?.break1AfterHours ?? 6) * HOUR_MS,
      over9h: recordedWorkMs > (rules?.break2AfterHours ?? 9) * HOUR_MS,
      shortBreakRecorded,
      preselected: !shortBreakRecorded,
    });
  }
  return { rows, skipped };
}

/**
 * The range must be a past stretch of at most 12 months. Pure, so the form and
 * the tests can rely on the very same messages.
 */
export function validateNoBreakRange(fromKey: string, toKey: string, asOf: Date = new Date()): void {
  if (!DAY_KEY.test(fromKey) || !DAY_KEY.test(toKey)) {
    throw new BulkNoBreakError("Bitte gültige Datumswerte angeben.");
  }
  if (fromKey > toKey) throw new BulkNoBreakError("Das Ende darf nicht vor dem Beginn liegen.");
  if (toKey >= berlinDayKey(asOf)) {
    throw new BulkNoBreakError("Nur zurückliegende Tage können bestätigt werden; der heutige Tag und die Zukunft sind ausgenommen.");
  }
  const days = (Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / DAY_MS + 1;
  if (days > MAX_RANGE_DAYS) throw new BulkNoBreakError("Der Zeitraum ist zu lang (max. 12 Monate).");
}

export interface NoBreakPreview {
  userId: string;
  userName: string;
  fromKey: string;
  toKey: string;
  filter: NoBreakFilter;
  rows: NoBreakRow[];
  skipped: NoBreakSkip[];
  /** Minutes the preselected rows would stop deducting. */
  preselectedMinutes: number;
  counts: { rows: number; preselected: number; skipped: number };
  /** "YYYY-MM" keys in the range for which a payroll export was already made. */
  exportedMonths: string[];
}

async function loadCandidates(args: {
  userId: string;
  fromKey: string;
  toKey: string;
  filter: NoBreakFilter;
  asOf: Date;
}) {
  const { userId, fromKey, toKey, filter, asOf } = args;
  // A day of margin on both sides, so a shift across midnight is complete.
  const start = new Date(berlinDayRange(fromKey).start.getTime() - DAY_MS);
  const end = new Date(berlinDayRange(toKey).end.getTime() + DAY_MS);
  const marginMonths = monthKeysBetween(addDaysToKey(fromKey, -1), addDaysToKey(toKey, 1));

  const [user, entries, ctx, closings, exports] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { name: true } }),
    prisma.timeEntry.findMany({
      where: {
        userId,
        status: "ACTIVE",
        start: { lt: end },
        OR: [{ end: null }, { end: { gt: start } }],
      },
      orderBy: { start: "asc" },
      select: {
        id: true, type: true, start: true, end: true, source: true,
        createdById: true, batchId: true, supersedesId: true, noBreak: true,
      },
    }),
    loadRuleContext(userId, fromKey, toKey),
    prisma.monthClosing.findMany({
      where: { userId, month: { in: marginMonths.map((m) => new Date(`${m}-01T00:00:00Z`)) } },
      select: { month: true },
    }),
    prisma.auditLog.findMany({
      where: {
        action: "payroll.export",
        targetType: "PayrollExport",
        targetId: { in: monthKeysBetween(fromKey, toKey) },
      },
      select: { targetId: true },
    }),
  ]);
  if (!user) throw new BulkNoBreakError("Mitarbeiter:in nicht gefunden.");

  const closedMonths = new Set(closings.map((c) => c.month.toISOString().slice(0, 7)));
  const selection = selectNoBreakCandidates({
    entries,
    calc: { asOf, holidays: ctx.holidays, autoBreak: ctx.autoBreak, absences: ctx.absences },
    userId,
    fromKey,
    toKey,
    filter,
    closedMonths,
  });
  const exportedMonths = [...new Set(exports.map((e) => e.targetId).filter((m): m is string => !!m))].sort();
  return { userName: user.name, entries, ...selection, exportedMonths };
}

/** What a bulk confirmation would touch. Pure read. */
export async function previewNoBreak(args: {
  userId: string;
  fromKey: string;
  toKey: string;
  filter: NoBreakFilter;
  asOf?: Date;
}): Promise<NoBreakPreview> {
  const asOf = args.asOf ?? new Date();
  validateNoBreakRange(args.fromKey, args.toKey, asOf);
  const { userName, rows, skipped, exportedMonths } = await loadCandidates({ ...args, asOf });
  const preselected = rows.filter((r) => r.preselected);
  return {
    userId: args.userId,
    userName,
    fromKey: args.fromKey,
    toKey: args.toKey,
    filter: args.filter,
    rows,
    skipped,
    preselectedMinutes: Math.round(preselected.reduce((s, r) => s + r.autoBreakMs, 0) / MIN_MS),
    counts: { rows: rows.length, preselected: preselected.length, skipped: skipped.length },
    exportedMonths,
  };
}

function checkReason(raw: string): string {
  const reason = raw.trim();
  if (reason.length < 3) throw new BulkNoBreakError("Bitte einen nachvollziehbaren Grund angeben (mind. 3 Zeichen).");
  if (reason.length > 500) throw new BulkNoBreakError("Höchstens 500 Zeichen.");
  return reason;
}

function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

/** Run `fn`, turning the correction layer's refusals into this module's error. */
async function translating<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof CorrectionError) throw new BulkNoBreakError(e.message);
    if (isUniqueViolation(e)) {
      throw new BulkNoBreakError("Konflikt bei gleichzeitiger Bearbeitung. Bitte erneut versuchen.");
    }
    throw e;
  }
}

export interface NoBreakRunResult {
  /** Id of the summary audit row; the handle for the undo. */
  runId: string;
  shifts: number;
  minutes: number;
  /** First and last confirmed day. */
  firstDayKey: string;
  lastDayKey: string;
}

/**
 * Confirm "keine Pause" for the ticked shifts. `entryIds` are the WORK entry
 * ids of the ticked rows as the preview showed them; the candidates are
 * recomputed here and anything the current preview does not contain is refused.
 */
export async function applyNoBreak(args: {
  userId: string;
  fromKey: string;
  toKey: string;
  filter: NoBreakFilter;
  entryIds: string[];
  reason: string;
  actorId: string;
  asOf?: Date;
}): Promise<NoBreakRunResult> {
  const { userId, fromKey, toKey, filter, actorId } = args;
  const asOf = args.asOf ?? new Date();
  validateNoBreakRange(fromKey, toKey, asOf);
  const reason = checkReason(args.reason);
  const submitted = new Set(args.entryIds);
  if (submitted.size === 0) throw new BulkNoBreakError("Bitte mindestens eine Schicht auswählen.");
  await assertNotOwnDecision(actorId, userId, (m) => new BulkNoBreakError(m));

  const current = await loadCandidates({ userId, fromKey, toKey, filter, asOf });
  const allowed = new Set(current.rows.flatMap((r) => r.entryIds));
  if ([...submitted].some((id) => !allowed.has(id))) throw new BulkNoBreakError(STALE_PREVIEW_MESSAGE);

  // A row is ticked when any of its entries was sent; the confirmation covers
  // the whole shift, so every WORK entry of it gets the flag.
  const ticked = current.rows.filter((r) => r.entryIds.some((id) => submitted.has(id)));
  const byId = new Map(current.entries.map((e) => [e.id, e]));
  const minutes = Math.round(ticked.reduce((s, r) => s + r.autoBreakMs, 0) / MIN_MS);

  const runId = await translating(() =>
    prisma.$transaction(
      async (tx) => {
        const newIds: string[] = [];
        for (const row of ticked) {
          for (const id of row.entryIds) {
            const e = byId.get(id)!;
            if (!e.end) throw new BulkNoBreakError(STALE_PREVIEW_MESSAGE);
            newIds.push(
              await applyEntryChange(tx, {
                subjectUserId: userId,
                proposed: { type: "WORK", start: e.start, end: e.end, timeEntryId: id, noBreak: true },
                actorId,
                reason,
              }),
            );
          }
        }
        return writeAudit(tx, {
          actorUserId: actorId,
          action: "timeentry.bulk_no_break",
          targetType: "User",
          targetId: userId,
          newValue: { fromKey, toKey, filter, shifts: ticked.length, minutes, entryIds: newIds },
          reason,
        });
      },
      { timeout: 60_000 },
    ),
  );

  return {
    runId,
    shifts: ticked.length,
    minutes,
    firstDayKey: ticked[0]!.dayKey,
    lastDayKey: ticked[ticked.length - 1]!.dayKey,
  };
}

function asStrings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/**
 * Undo a run: every entry it created that is still current and still carries
 * the confirmation gets a new version without it. Entries changed since are
 * left alone and counted. A closed month refuses the whole undo.
 */
export async function revertNoBreak(args: {
  runId: string;
  reason: string;
  actorId: string;
}): Promise<{ reverted: number; skipped: number; userId: string; firstDayKey: string; lastDayKey: string }> {
  const { runId, actorId } = args;
  const reason = checkReason(args.reason);

  const run = await prisma.auditLog.findFirst({
    where: { id: runId, action: "timeentry.bulk_no_break" },
    select: { targetId: true, newValue: true },
  });
  if (!run?.targetId) throw new BulkNoBreakError("Dieser Vorgang existiert nicht.");
  const userId = run.targetId;
  const entryIds = asStrings((run.newValue as { entryIds?: unknown } | null)?.entryIds);
  await assertNotOwnDecision(actorId, userId, (m) => new BulkNoBreakError(m));

  const alreadyReverted = () =>
    prisma.auditLog.findFirst({
      where: { action: "timeentry.bulk_no_break_revert", newValue: { path: ["runId"], equals: runId } },
      select: { id: true },
    });
  if (await alreadyReverted()) throw new BulkNoBreakError("Dieser Vorgang wurde bereits zurückgenommen.");

  return translating(() =>
    prisma.$transaction(
      async (tx) => {
        const entries = await tx.timeEntry.findMany({
          where: { id: { in: entryIds }, userId },
          orderBy: { start: "asc" },
          select: { id: true, status: true, noBreak: true, start: true, end: true },
        });
        const current = entries.filter((e) => e.status === "ACTIVE" && e.noBreak && e.end);
        if (current.length === 0) {
          throw new BulkNoBreakError("Alle Einträge dieses Vorgangs wurden inzwischen geändert; es gibt nichts zurückzunehmen.");
        }
        // The undo is racing a second click: look again inside the transaction.
        const twice = await tx.auditLog.findFirst({
          where: { action: "timeentry.bulk_no_break_revert", newValue: { path: ["runId"], equals: runId } },
          select: { id: true },
        });
        if (twice) throw new BulkNoBreakError("Dieser Vorgang wurde bereits zurückgenommen.");

        for (const e of current) {
          await applyEntryChange(tx, {
            subjectUserId: userId,
            proposed: { type: "WORK", start: e.start, end: e.end!, timeEntryId: e.id, noBreak: false },
            actorId,
            reason,
          });
        }
        const reverted = current.length;
        const skipped = entryIds.length - reverted;
        await writeAudit(tx, {
          actorUserId: actorId,
          action: "timeentry.bulk_no_break_revert",
          targetType: "User",
          targetId: userId,
          newValue: { runId, reverted, skipped },
          reason,
        });
        return {
          reverted,
          skipped,
          userId,
          firstDayKey: berlinDayKey(current[0]!.start),
          lastDayKey: berlinDayKey(current[current.length - 1]!.start),
        };
      },
      { timeout: 60_000 },
    ),
  );
}

export interface NoBreakRun {
  id: string;
  createdAt: Date;
  userId: string;
  userName: string;
  actorName: string;
  fromKey: string;
  toKey: string;
  shifts: number;
  minutes: number;
  reason: string;
  reverted: boolean;
}

/** Recent runs for the admin page, newest first. */
export async function getRecentNoBreakRuns(limit = 15): Promise<NoBreakRun[]> {
  const runs = await prisma.auditLog.findMany({
    where: { action: "timeentry.bulk_no_break" },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  if (runs.length === 0) return [];
  const oldest = runs[runs.length - 1]!.createdAt;
  const [reverts, users] = await Promise.all([
    prisma.auditLog.findMany({
      where: { action: "timeentry.bulk_no_break_revert", createdAt: { gte: oldest } },
      select: { newValue: true },
    }),
    prisma.user.findMany({
      where: {
        id: {
          in: runs.flatMap((r) => [r.targetId, r.actorUserId]).filter((id): id is string => !!id),
        },
      },
      select: { id: true, name: true },
    }),
  ]);
  const revertedRuns = new Set(
    reverts.map((r) => (r.newValue as { runId?: unknown } | null)?.runId).filter((id): id is string => typeof id === "string"),
  );
  const names = new Map(users.map((u) => [u.id, u.name]));
  return runs.map((r) => {
    const v = (r.newValue ?? {}) as Record<string, unknown>;
    return {
      id: r.id,
      createdAt: r.createdAt,
      userId: r.targetId ?? "",
      userName: (r.targetId && names.get(r.targetId)) || "—",
      actorName: (r.actorUserId && names.get(r.actorUserId)) || "—",
      fromKey: typeof v.fromKey === "string" ? v.fromKey : "?",
      toKey: typeof v.toKey === "string" ? v.toKey : "?",
      shifts: typeof v.shifts === "number" ? v.shifts : 0,
      minutes: typeof v.minutes === "number" ? v.minutes : 0,
      reason: r.reason ?? "",
      reverted: revertedRuns.has(r.id),
    };
  });
}
