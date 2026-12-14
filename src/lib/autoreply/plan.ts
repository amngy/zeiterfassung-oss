// What the mailbox of one employee should say, worked out from their absences
// (#93). Pure: the working-day predicate is passed in, so merging across
// weekends and holidays, half days, look-ahead and the neutral rule are all
// unit tested without a database. @/lib/autoreply/plan-data builds the
// predicate and loads the rows.
//
// A mailbox has ONE out-of-office slot, so only the block that runs now or the
// next one that starts within the look-ahead is planned.

import { fromZonedTime } from "date-fns-tz";
import { addDaysToKey, berlinDayKey, BUSINESS_TZ } from "@/lib/time/tz";
import type { AbsenceKind } from "@/lib/time/types";

/** One absence as the planner needs it. */
export interface PlanAbsence {
  id: string;
  type: AbsenceKind;
  status: string;
  fromKey: string;
  toKey: string;
  /** The first day is a half day: the employee works the morning, the reply starts at 12:00. */
  halfDayStart: boolean;
  /** The last day is a half day: the employee is back at 12:00. */
  halfDayEnd: boolean;
  /** Paid hours on one day. Hour-based absences never trigger a reply. */
  hours: number | null;
  substituteUserId: string | null;
  forwardMail: boolean;
}

export interface PlanOptions {
  now: Date;
  /** Kinds that trigger a reply. */
  types: readonly AbsenceKind[];
  /** Vacation may be named as such; off = neutral wording for everything. */
  vacationWording: boolean;
  lookAheadDays: number;
  /** Whether the employee works on this day (schedule, weekends, holidays). */
  isWorkingDay: (dayKey: string) => boolean;
}

/** The desired state of the mailbox. */
export interface PlannedBlock {
  startUtc: Date;
  endUtc: Date;
  /** First and last day of absence (the spells' own days). */
  firstDayKey: string;
  /** For {bis}: the last day the employee is away; before a half-day return, the working day before it. */
  lastDayKey: string;
  /** For {zurueck}: the day the employee is back (the day of `end`). */
  returnDayKey: string;
  /** Any non-vacation spell, or vacation wording off: the text does not say "vacation". */
  neutral: boolean;
  substituteUserId: string | null;
  /** Forward new mail to the substitute while the block runs. */
  forward: boolean;
  absenceIds: string[];
}

/** Sick leave and the other protected kinds are never named; the rule is "anything but vacation". */
function isNeutralKind(type: AbsenceKind): boolean {
  return type !== "VACATION";
}

interface Spell extends PlanAbsence {
  absenceIds: string[];
  neutral: boolean;
}

/** Midnight (Berlin) at the start of a day. */
export function berlinMidnight(dayKey: string): Date {
  return fromZonedTime(`${dayKey}T00:00:00`, BUSINESS_TZ);
}

/** Noon (Berlin) of a day. */
export function berlinNoon(dayKey: string): Date {
  return fromZonedTime(`${dayKey}T12:00:00`, BUSINESS_TZ);
}

/** The next working day strictly after `dayKey`; the next calendar day if none is found within two months. */
export function nextWorkingDayAfter(dayKey: string, isWorkingDay: (k: string) => boolean): string {
  for (let i = 1; i <= 62; i++) {
    const k = addDaysToKey(dayKey, i);
    if (isWorkingDay(k)) return k;
  }
  return addDaysToKey(dayKey, 1);
}

function previousWorkingDayBefore(dayKey: string, notBefore: string, isWorkingDay: (k: string) => boolean): string | null {
  for (let k = addDaysToKey(dayKey, -1); k >= notBefore; k = addDaysToKey(k, -1)) {
    if (isWorkingDay(k)) return k;
  }
  return null;
}

/** Whether two spells may share one reply. */
function mayMerge(a: Spell, b: Spell, isWorkingDay: (k: string) => boolean): boolean {
  if (a.substituteUserId !== b.substituteUserId || a.forwardMail !== b.forwardMail) return false;
  // Overlapping or touching spells (also sick leave inside vacation).
  if (b.fromKey <= a.toKey) return true;
  // The employee works the afternoon of a half last day or the morning of a half first day.
  if (a.halfDayEnd || b.halfDayStart) return false;
  // Separated only by days off.
  for (let k = addDaysToKey(a.toKey, 1); k < b.fromKey; k = addDaysToKey(k, 1)) {
    if (isWorkingDay(k)) return false;
  }
  return true;
}

function mergeInto(a: Spell, b: Spell): Spell {
  const later = b.toKey > a.toKey ? b : b.toKey < a.toKey ? a : null;
  return {
    ...a,
    // Sorted by start, so `a` starts first; with the same start both must be half days.
    halfDayStart: a.fromKey === b.fromKey ? a.halfDayStart && b.halfDayStart : a.halfDayStart,
    toKey: later ? later.toKey : a.toKey,
    halfDayEnd: later ? later.halfDayEnd : a.halfDayEnd && b.halfDayEnd,
    absenceIds: [...a.absenceIds, ...b.absenceIds],
    neutral: a.neutral || b.neutral,
  };
}

function toBlock(s: Spell, opts: PlanOptions): PlannedBlock {
  const { isWorkingDay } = opts;
  const startUtc = s.halfDayStart ? berlinNoon(s.fromKey) : berlinMidnight(s.fromKey);
  let endUtc: Date;
  let returnDayKey: string;
  let lastDayKey = s.toKey;
  if (s.halfDayEnd) {
    endUtc = berlinNoon(s.toKey);
    returnDayKey = s.toKey;
    // "bis einschließlich" names the last whole day away, not the half day.
    if (s.toKey > s.fromKey) lastDayKey = previousWorkingDayBefore(s.toKey, s.fromKey, isWorkingDay) ?? s.toKey;
  } else {
    returnDayKey = nextWorkingDayAfter(s.toKey, isWorkingDay);
    endUtc = berlinMidnight(returnDayKey);
  }
  return {
    startUtc,
    endUtc,
    firstDayKey: s.fromKey,
    lastDayKey,
    returnDayKey,
    neutral: s.neutral || !opts.vacationWording,
    substituteUserId: s.substituteUserId,
    forward: s.forwardMail && s.substituteUserId !== null,
    absenceIds: s.absenceIds,
  };
}

/**
 * All blocks the absences make, soonest first, each ending no later than the
 * next one starts. Only APPROVED, day-based absences of an enabled kind count.
 */
export function planBlocks(absences: readonly PlanAbsence[], opts: PlanOptions): PlannedBlock[] {
  const spells: Spell[] = absences
    .filter((a) => a.status === "APPROVED" && a.hours == null && opts.types.includes(a.type) && a.fromKey <= a.toKey)
    .map((a) => ({
      ...a,
      // Without a substitute there is nobody to forward to.
      forwardMail: a.forwardMail && a.substituteUserId !== null,
      absenceIds: [a.id],
      neutral: isNeutralKind(a.type),
    }))
    .sort((x, y) => (x.fromKey < y.fromKey ? -1 : x.fromKey > y.fromKey ? 1 : x.toKey < y.toKey ? -1 : x.toKey > y.toKey ? 1 : x.id < y.id ? -1 : 1));

  const merged: Spell[] = [];
  for (const spell of spells) {
    const last = merged[merged.length - 1];
    if (last && mayMerge(last, spell, opts.isWorkingDay)) merged[merged.length - 1] = mergeInto(last, spell);
    else merged.push(spell);
  }

  const blocks = merged.map((s) => toBlock(s, opts));
  // A block never runs into the next one (different substitute or forwarding choice).
  for (let i = 0; i + 1 < blocks.length; i++) {
    const next = blocks[i + 1]!;
    if (next.startUtc < blocks[i]!.endUtc) blocks[i] = { ...blocks[i]!, endUtc: next.startUtc };
  }
  return blocks.filter((b) => b.endUtc > b.startUtc);
}

/**
 * The block to write now: the one running, else the next one that starts within
 * the look-ahead. Blocks that have ended are ignored.
 */
export function planAutoReply(absences: readonly PlanAbsence[], opts: PlanOptions): PlannedBlock | null {
  const { now } = opts;
  const blocks = planBlocks(absences, opts).filter((b) => b.endUtc > now);
  const running = blocks.find((b) => b.startUtc <= now);
  if (running) return running;
  const horizon = addDaysToKey(berlinDayKey(now), Math.max(0, Math.floor(opts.lookAheadDays)));
  return blocks.find((b) => berlinDayKey(b.startUtc) <= horizon) ?? null;
}
