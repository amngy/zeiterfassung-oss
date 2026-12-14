// Absence data layer (vacation, sick leave and the other kinds in
// absence-kinds.ts). Pairs the PURE vacation maths in @/lib/time (day counting,
// entitlement) with the DB and the holiday map, and enforces the leave rules:
// vacation and the other requestable kinds are approval-gated, sick leave is a
// recorded fact (never deducts vacation), and §9 BUrlG lets certified sickness
// during an approved holiday be credited back. Only VACATION touches the leave
// account.
//
// Working-day counts are computed with the SAME expectedHours logic as overtime,
// so a holiday or part-time day is interpreted identically everywhere.

import type { LeaveBookingKind, Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { getAppSettings } from "@/lib/settings";
import { writeAudit } from "@/lib/audit";
import { holidayMapForRange, resolveRegion } from "@/lib/holidays";
import { assertNotOwnDecision } from "@/lib/four-eyes";
import { closedMonthMessage } from "@/lib/month-closing";
import { AbsenceError } from "@/lib/absence-error";
import { afterResponse } from "@/lib/notify/after";
import { syncAutoReplyLater } from "@/lib/autoreply/trigger";
import { substituteNotice } from "@/lib/notify/events";
import {
  SUBSTITUTE_OFF_MESSAGE,
  SUBSTITUTE_REQUIRED_MESSAGE,
  substituteChange,
  substituteChangeable,
} from "@/lib/substitute-rules";
import {
  assertSubstitute,
  substituteAway,
  substituteForNewEntry,
  substituteModeFor,
  withSubstituteAway,
} from "@/lib/substitutes";
import {
  absenceDayMap,
  averageWorkingDaysPerWeek,
  berlinDayKey,
  computeEntitlement,
  countVacationDays,
  projectCarryOver,
  rangePartInYear,
  scheduleForDay,
  splitRangeByYear,
  ABSENCE_LABEL,
  HOURLY_KINDS,
  REQUESTABLE_KINDS,
  signedLeaveDays,
  type AbsenceEffect,
  type AbsenceKind,
  type AbsenceSpan,
  type EntitlementBreakdown,
  type ScheduleInput,
} from "@/lib/time";

// Thrown for expected, user-facing guard violations (turned into messages).
export { AbsenceError };

/** Refuse a change that would move the figures of a closed month (#16). */
async function assertMonthsOpen(userId: string, fromKey: string, toKey: string): Promise<void> {
  const closed = await closedMonthMessage(prisma, userId, fromKey, toKey);
  if (closed) throw new AbsenceError(closed);
}

// ── Date convention helpers (@db.Date = UTC midnight) ────────────────────────

function dateKeyToUtc(dayKey: string): Date {
  return new Date(`${dayKey}T00:00:00.000Z`);
}
function utcToDateKey(date: Date): string {
  return berlinDayKey(date, "UTC");
}

// ── Loaders ──────────────────────────────────────────────────────────────────

function mapSchedules(
  rows: { effectiveFrom: Date; hoursMon: number; hoursTue: number; hoursWed: number; hoursThu: number; hoursFri: number; hoursSat: number; hoursSun: number }[],
): ScheduleInput[] {
  return rows.map((r) => ({
    effectiveFrom: r.effectiveFrom,
    hours: {
      mon: r.hoursMon, tue: r.hoursTue, wed: r.hoursWed, thu: r.hoursThu,
      fri: r.hoursFri, sat: r.hoursSat, sun: r.hoursSun,
    },
  }));
}

export async function loadSchedules(userId: string): Promise<ScheduleInput[]> {
  const rows = await prisma.workSchedule.findMany({
    where: { userId },
    orderBy: { effectiveFrom: "asc" },
  });
  return mapSchedules(rows);
}

/** Age (whole years) on 1 January of `year`, from a birth date; null if unknown. */
function ageOnJan1(birthDate: Date | null, year: number): number | null {
  if (!birthDate) return null;
  let age = year - birthDate.getUTCFullYear();
  // Birthday on/after Jan 1 hasn't happened yet at the very start of the year
  // only if it falls later in January+; since the reference is Jan 1, subtract a
  // year when the birthday (month/day) is after Jan 1.
  const bornAfterJan1 = birthDate.getUTCMonth() > 0 || birthDate.getUTCDate() > 1;
  if (bornAfterJan1) age -= 1;
  return age;
}

/** The working-days a leave range consumes for a user, via the shared calc. */
export async function workingDaysForRange(
  userId: string,
  fromKey: string,
  toKey: string,
  opts: { halfDayStart?: boolean; halfDayEnd?: boolean } = {},
): Promise<number> {
  const [settings, user, schedules] = await Promise.all([
    getAppSettings(),
    prisma.user.findUnique({ where: { id: userId }, select: { bundesland: true } }),
    loadSchedules(userId),
  ]);
  const region = resolveRegion(user?.bundesland, settings);
  const holidays = await holidayMapForRange(region, fromKey, toKey);
  return countVacationDays(schedules, fromKey, toKey, holidays, opts);
}

// ── Vacation account ──────────────────────────────────────────────────────────

export interface LeaveBookingView {
  id: string;
  kind: LeaveBookingKind;
  days: number;
  note: string | null;
  createdAt: Date;
  /** This booking is itself a counter booking for that one. */
  reversesId: string | null;
  /** A counter booking already cancels this one. */
  reversed: boolean;
}

export interface VacationAccount {
  year: number;
  /** Settled by the Jahresabschluss: the entitlement is the stored snapshot. */
  closed: boolean;
  entitlement: EntitlementBreakdown;
  /** Carried into this year (net of CARRY_OVER bookings). */
  carryOver: number;
  /** All other bookings this year, net (extra days, reductions, payout, …). */
  otherBookings: number;
  bookings: LeaveBookingView[];
  /** Approved vacation working-days taken this year. */
  taken: number;
  /** Pending (not yet approved) vacation working-days. */
  planned: number;
  /** annual + carry-over + other bookings − taken (pending not deducted). */
  remaining: number;
  /** remaining − planned (what can still safely be requested). */
  available: number;
  /** Approved sick working-days this year (never affects the balance). */
  sickDays: number;
  /** Approved "Kind krank" working-days this year (§ 45 SGB V; shown, not enforced). */
  childSickDays: number;
  /** Approved Bildungsurlaub days this year (NRW: 5 a year from 10 employees). */
  educationLeaveDays: number;
  /** Approved care days this year (§2 PflegeZG: up to 10 a year). */
  careLeaveDays: number;
  /** The take-your-leave notice for THIS year, if one was given. */
  reminder: { sentAt: Date; days: number | null } | null;
}

function yearKeys(year: number): { from: string; to: string } {
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

/**
 * The part of an absence that falls into `year`, in working days. A spell
 * across New Year used to be charged in full to BOTH years; only the days of
 * the year count, with the half-day edges that lie inside it.
 */
async function daysInYear(
  a: {
    userId: string;
    type: AbsenceKind;
    status: string;
    startDate: Date;
    endDate: Date;
    halfDayStart: boolean;
    halfDayEnd: boolean;
    workingDaysCount: number;
  },
  year: number,
  creditedSick: () => Promise<CreditedSickSpan[]>,
): Promise<number> {
  const fromKey = utcToDateKey(a.startDate);
  const toKey = utcToDateKey(a.endDate);
  const y = yearKeys(year);
  if (fromKey >= y.from && toKey <= y.to) return a.workingDaysCount;
  const part = rangePartInYear(
    { fromKey, toKey, halfDayStart: a.halfDayStart, halfDayEnd: a.halfDayEnd },
    year,
  );
  if (!part) return 0;
  if (a.type === "VACATION" && a.status === "APPROVED") {
    return vacationChargeAfterCredits(a.userId, part, await creditedSick());
  }
  return workingDaysForRange(a.userId, part.fromKey, part.toKey, part);
}

/**
 * Working days of an absence per calendar year it touches (at most two given
 * the 366-day cap). A request across New Year is charged to each year only for
 * the days inside it.
 */
export async function daysByYear(a: {
  userId: string;
  type: AbsenceKind;
  status: string;
  startDate: Date;
  endDate: Date;
  halfDayStart: boolean;
  halfDayEnd: boolean;
  workingDaysCount: number;
}): Promise<Map<number, number>> {
  const parts = splitRangeByYear({
    fromKey: utcToDateKey(a.startDate),
    toKey: utcToDateKey(a.endDate),
    halfDayStart: a.halfDayStart,
    halfDayEnd: a.halfDayEnd,
  });
  let credited: Promise<CreditedSickSpan[]> | null = null;
  const creditedSick = () => (credited ??= loadCreditedSickSpans(a.userId));
  const result = new Map<number, number>();
  for (const part of parts) result.set(part.year, await daysInYear(a, part.year, creditedSick));
  return result;
}

/** A vacation account plus the not yet booked carry-over expected from the open previous year. */
export interface ProjectedVacationAccount extends VacationAccount {
  /** Null when nothing is projected (not next year, previous year closed or carry-over already booked). */
  projectedCarryOver: number | null;
  /** remaining / available including the projected carry-over. */
  projectedRemaining: number;
  projectedAvailable: number;
}

/**
 * Account for display and "what is left to request" checks. For NEXT year,
 * while no carry-over is booked yet, this year's available days are projected
 * as carry-over. Never persisted and never used by previewYearEnd, closeYear
 * or the leave reminders, which keep using getVacationAccount.
 */
export async function getVacationAccountWithProjection(
  userId: string,
  year: number,
): Promise<ProjectedVacationAccount> {
  const account = await getVacationAccount(userId, year);
  let projectedCarryOver: number | null = null;
  const currentYear = Number(berlinDayKey(new Date()).slice(0, 4));
  if (year === currentYear + 1 && !account.bookings.some((b) => b.kind === "CARRY_OVER")) {
    const prev = await getVacationAccount(userId, year - 1);
    projectedCarryOver = projectCarryOver({ closed: prev.closed, available: prev.available });
  }
  const extra = projectedCarryOver ?? 0;
  return {
    ...account,
    projectedCarryOver,
    projectedRemaining: round2(account.remaining + extra),
    projectedAvailable: round2(account.available + extra),
  };
}

/** Vacation account for one user in a calendar year. */
export async function getVacationAccount(
  userId: string,
  year: number,
): Promise<VacationAccount> {
  const y = yearKeys(year);
  const [snapshot, reminder, bookingRows, user, schedules, settings] = await Promise.all([
    prisma.vacationYear.findUnique({ where: { userId_year: { userId, year } } }),
    prisma.leaveReminder.findUnique({ where: { userId_year: { userId, year } } }),
    prisma.leaveBooking.findMany({
      where: { userId, year },
      orderBy: { createdAt: "asc" },
      include: { reversedBy: { select: { id: true } } },
    }),
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        vacationDaysPerYear: true,
        birthDate: true,
        isSchwerbehindert: true,
        schwerbehindertFrom: true,
        schwerbehindertTo: true,
        employmentStart: true,
        employmentEnd: true,
      },
    }),
    loadSchedules(userId),
    getAppSettings(),
  ]);

  const bookings: LeaveBookingView[] = bookingRows.map((b) => ({
    id: b.id,
    kind: b.kind,
    days: b.days,
    note: b.note,
    createdAt: b.createdAt,
    reversesId: b.reversesId,
    reversed: !!b.reversedBy,
  }));
  const carryOver = round2(bookings.filter((b) => b.kind === "CARRY_OVER").reduce((s, b) => s + b.days, 0));
  const otherBookings = round2(bookings.filter((b) => b.kind !== "CARRY_OVER").reduce((s, b) => s + b.days, 0));

  // The contract states days at a 5-day week; scale them to the days actually
  // worked, averaged over the year's schedule periods (BAG 9 AZR 53/14).
  const workingDays = averageWorkingDaysPerWeek(schedules, year);
  const yearSchedule = scheduleForDay(schedules, y.from, true);
  const computed = computeEntitlement({
    year,
    contractualDays: (user.vacationDaysPerYear * workingDays) / 5,
    workingDaysPerWeek: workingDays,
    carryOverDays: carryOver,
    carryOverCutoff: { month: settings.carryOverCutoffMonth, day: settings.carryOverCutoffDay },
    carryOverReminderSentAt: reminder?.sentAt ?? null,
    asOf: new Date(),
    hoursByWeekday:
      yearSchedule?.hours ?? { mon: 0, tue: 0, wed: 0, thu: 0, fri: 0, sat: 0, sun: 0 },
    employmentStart: user.employmentStart,
    employmentEnd: user.employmentEnd,
    isSchwerbehindert: user.isSchwerbehindert,
    schwerbehindertFrom: user.schwerbehindertFrom,
    schwerbehindertTo: user.schwerbehindertTo,
    ageAtYearStart: ageOnJan1(user.birthDate, year),
  });

  // A closed year keeps the entitlement it was settled with.
  const closed = !!snapshot?.closedAt;
  const entitlement: EntitlementBreakdown = closed
    ? (() => {
        const annual = round2(snapshot!.statutoryDays + snapshot!.additionalDays + snapshot!.disabilityBonusDays);
        return {
          ...computed,
          statutory: snapshot!.statutoryDays,
          additional: snapshot!.additionalDays,
          proRated: round2(snapshot!.statutoryDays + snapshot!.additionalDays),
          schwerbehindertBonus: snapshot!.disabilityBonusDays,
          annual,
          total: round2(annual + carryOver),
        };
      })()
    : computed;

  const absences = await prisma.absence.findMany({
    where: {
      userId,
      status: { in: ["PENDING", "APPROVED"] },
      // Overlaps the year (an absence may straddle a year boundary).
      startDate: { lte: dateKeyToUtc(y.to) },
      endDate: { gte: dateKeyToUtc(y.from) },
    },
    select: {
      userId: true,
      type: true,
      status: true,
      startDate: true,
      endDate: true,
      halfDayStart: true,
      halfDayEnd: true,
      workingDaysCount: true,
    },
  });

  let credited: Promise<CreditedSickSpan[]> | null = null;
  const creditedSick = () => (credited ??= loadCreditedSickSpans(userId));

  let taken = 0;
  let planned = 0;
  let sickDays = 0;
  let childSickDays = 0;
  let educationLeaveDays = 0;
  let careLeaveDays = 0;
  for (const a of absences) {
    const days = await daysInYear(a, year, creditedSick);
    if (a.type === "VACATION") {
      if (a.status === "APPROVED") taken += days;
      else planned += days;
    } else if (a.status === "APPROVED") {
      if (a.type === "SICK") sickDays += days;
      else if (a.type === "CHILD_SICK") childSickDays += days;
      else if (a.type === "EDUCATION_LEAVE") educationLeaveDays += days;
      else if (a.type === "CARE_LEAVE") careLeaveDays += days;
    }
  }

  const remaining = round2(entitlement.annual + carryOver + otherBookings - taken);
  return {
    year,
    closed,
    entitlement,
    carryOver,
    otherBookings,
    bookings,
    taken: round2(taken),
    planned: round2(planned),
    remaining,
    available: round2(remaining - planned),
    sickDays: round2(sickDays),
    childSickDays: round2(childSickDays),
    educationLeaveDays: round2(educationLeaveDays),
    careLeaveDays: round2(careLeaveDays),
    reminder: reminder ? { sentAt: reminder.sentAt, days: reminder.days } : null,
  };
}

// ── Overlap guard ─────────────────────────────────────────────────────────────

/**
 * Existing absences overlapping [from, to] that the new one may not overlap
 * (PENDING or APPROVED). Two sick spells can't overlap, and neither can two of
 * the other kinds (a holiday and a Fortbildung on the same day, say); but
 * sickness MAY overlap any of them (the §9 credit-back case), so sickness is
 * only checked against sickness.
 */
async function findOverlap(
  userId: string,
  type: AbsenceKind,
  fromKey: string,
  toKey: string,
  /** The row being edited, which must not collide with itself. */
  excludeId?: string,
): Promise<{ id: string } | null> {
  return prisma.absence.findFirst({
    where: {
      userId,
      type: type === "SICK" ? "SICK" : { not: "SICK" },
      status: { in: ["PENDING", "APPROVED"] },
      startDate: { lte: dateKeyToUtc(toKey) },
      endDate: { gte: dateKeyToUtc(fromKey) },
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true },
  });
}

/** "Urlaub", "Fortbildung", … for messages. */
export function absenceLabel(type: AbsenceKind): string {
  return ABSENCE_LABEL[type];
}

function overlapMessage(type: AbsenceKind, other = false): string {
  return type === "SICK"
    ? `Für diesen Zeitraum besteht bereits eine ${other ? "andere " : ""}Krankmeldung.`
    : `Für diesen Zeitraum besteht bereits ein ${other ? "anderer " : ""}Abwesenheitseintrag (Urlaub o. Ä.).`;
}

const MAX_RANGE_DAYS = 366;

/** Leave can be planned up to 31 December of next year. */
export function leaveHorizonKey(now = new Date()): string {
  return `${Number(berlinDayKey(now).slice(0, 4)) + 1}-12-31`;
}

function assertWithinLeaveHorizon(type: AbsenceKind, toKey: string): void {
  const horizon = leaveHorizonKey();
  if (type === "VACATION" && toKey > horizon) {
    throw new AbsenceError(`Urlaub kann bis zum 31.12.${horizon.slice(0, 4)} beantragt werden.`);
  }
}

function assertSaneRange(fromKey: string, toKey: string): void {
  const days = (dateKeyToUtc(toKey).getTime() - dateKeyToUtc(fromKey).getTime()) / 86_400_000;
  if (days < 0) throw new AbsenceError("Das Ende darf nicht vor dem Beginn liegen.");
  if (days > MAX_RANGE_DAYS) throw new AbsenceError("Der Zeitraum ist zu lang (max. 1 Jahr).");
}

// ── Substitute (Vertretung) ───────────────────────────────────────────────────

/**
 * Tell a substitute about their substitution once the change has committed.
 * Only APPROVED absences call this (a pending request never notifies); the
 * text carries the dates and the absent person's name, never the absence type.
 * Does nothing without a substitute.
 */
function tellSubstitute(
  event: "assigned" | "changed" | "removed" | "cancelled",
  args: {
    substituteUserId: string | null | undefined;
    absentUserId: string;
    fromKey: string;
    toKey: string;
    actorId: string;
  },
): void {
  const { substituteUserId, absentUserId, fromKey, toKey, actorId } = args;
  if (!substituteUserId) return;
  afterResponse(() => substituteNotice({ event, recipientId: substituteUserId, absentUserId, fromKey, toKey, actorId }));
}

/**
 * The absent employee (own absences) or an admin sets, changes or clears the
 * substitute of an absence that is PENDING or APPROVED and has not ended yet
 * (end day today or later, Berlin). Clearing a VACATION substitute is refused
 * under the "required" policy (unless nobody else is eligible).
 *
 * This does not check month closing: the substitute changes no time, leave or
 * pay figure of anybody. Notifies the old (removed) and the new substitute
 * (assigned) only when the absence is APPROVED.
 */
export async function setAbsenceSubstitute(args: {
  absenceId: string;
  actorId: string;
  substituteUserId: string | null;
  /**
   * Forward new mail to the substitute while the absence runs. Not given:
   * keeps the choice on the absence. Stored false without a substitute.
   */
  forwardMail?: boolean;
}): Promise<{ substituteAway: boolean }> {
  const { absenceId, actorId } = args;
  const substituteUserId = args.substituteUserId || null;

  const [absence, actor] = await Promise.all([
    prisma.absence.findUnique({ where: { id: absenceId } }),
    prisma.user.findUnique({ where: { id: actorId }, select: { role: true, active: true } }),
  ]);
  if (!absence) throw new AbsenceError("Abwesenheit nicht gefunden.");
  if (!actor?.active || (absence.userId !== actorId && actor.role !== "ADMIN")) {
    throw new AbsenceError("Diese Vertretung kann nicht geändert werden.");
  }
  const fromKey = utcToDateKey(absence.startDate);
  const toKey = utcToDateKey(absence.endDate);
  if (!substituteChangeable({ status: absence.status, toKey, todayKey: berlinDayKey(new Date()) })) {
    throw new AbsenceError("Die Vertretung kann nur für offene oder genehmigte Abwesenheiten geändert werden, die noch nicht zu Ende sind.");
  }

  const mode = await substituteModeFor(absence.userId, absence.type);
  if (substituteUserId && mode === "off") throw new AbsenceError(SUBSTITUTE_OFF_MESSAGE);
  if (!substituteUserId && mode === "required") throw new AbsenceError(SUBSTITUTE_REQUIRED_MESSAGE);
  await assertSubstitute({ mode, absentUserId: absence.userId, substituteUserId });

  const previous = absence.substituteUserId;
  const forwardMail = substituteUserId ? (args.forwardMail ?? absence.forwardMail) : false;
  if (previous === substituteUserId && forwardMail === absence.forwardMail) {
    return { substituteAway: await substituteAway(substituteUserId, fromKey, toKey, absenceId) };
  }

  await prisma.$transaction(async (tx) => {
    // Guarded on the value that was read, so two people changing it at once
    // cannot both believe they replaced the same substitute.
    const claimed = await tx.absence.updateMany({
      where: { id: absenceId, status: absence.status, substituteUserId: previous, forwardMail: absence.forwardMail },
      data: { substituteUserId, forwardMail },
    });
    if (claimed.count === 0) {
      throw new AbsenceError("Die Abwesenheit wurde zwischenzeitlich geändert. Bitte die Seite neu laden.");
    }
    await writeAudit(tx, {
      actorUserId: actorId,
      action: previous === substituteUserId ? "absence.forwarding.change" : "absence.substitute.change",
      targetType: "Absence",
      targetId: absenceId,
      oldValue: { substituteUserId: previous, forwardMail: absence.forwardMail },
      newValue: { substituteUserId, forwardMail },
    });
  });
  syncAutoReplyLater(absence.userId);
  if (previous === substituteUserId) {
    return { substituteAway: await substituteAway(substituteUserId, fromKey, toKey, absenceId) };
  }

  if (absence.status === "APPROVED") {
    const who = { absentUserId: absence.userId, fromKey, toKey, actorId };
    tellSubstitute("removed", { ...who, substituteUserId: previous });
    tellSubstitute("assigned", { ...who, substituteUserId });
  }
  return { substituteAway: await substituteAway(substituteUserId, fromKey, toKey, absenceId) };
}

/**
 * The absent employee or an admin switches the forwarding of new mail to the
 * substitute on or off, for an absence that is PENDING or APPROVED and has not
 * ended yet. Needs a substitute to switch it on. The rule itself is created
 * and deleted by the out-of-office sync (@/lib/autoreply/sync): on while the
 * absence runs, off when it ends or is cancelled.
 */
export async function setAbsenceForwarding(args: {
  absenceId: string;
  actorId: string;
  forwardMail: boolean;
}): Promise<void> {
  const { absenceId, actorId, forwardMail } = args;
  const [absence, actor] = await Promise.all([
    prisma.absence.findUnique({ where: { id: absenceId } }),
    prisma.user.findUnique({ where: { id: actorId }, select: { role: true, active: true } }),
  ]);
  if (!absence) throw new AbsenceError("Abwesenheit nicht gefunden.");
  if (!actor?.active || (absence.userId !== actorId && actor.role !== "ADMIN")) {
    throw new AbsenceError("Diese Weiterleitung kann nicht geändert werden.");
  }
  const toKey = utcToDateKey(absence.endDate);
  if (!substituteChangeable({ status: absence.status, toKey, todayKey: berlinDayKey(new Date()) })) {
    throw new AbsenceError("Die Weiterleitung kann nur für offene oder genehmigte Abwesenheiten geändert werden, die noch nicht zu Ende sind.");
  }
  if (forwardMail && !absence.substituteUserId) {
    throw new AbsenceError("Für die Weiterleitung muss eine Vertretung gewählt sein.");
  }
  if (absence.forwardMail === forwardMail) return;

  await prisma.$transaction(async (tx) => {
    const claimed = await tx.absence.updateMany({
      where: { id: absenceId, status: absence.status, forwardMail: absence.forwardMail },
      data: { forwardMail },
    });
    if (claimed.count === 0) {
      throw new AbsenceError("Die Abwesenheit wurde zwischenzeitlich geändert. Bitte die Seite neu laden.");
    }
    await writeAudit(tx, {
      actorUserId: actorId,
      action: "absence.forwarding.change",
      targetType: "Absence",
      targetId: absenceId,
      oldValue: { forwardMail: absence.forwardMail },
      newValue: { forwardMail },
    });
  });
  syncAutoReplyLater(absence.userId);
}

// ── Mutations ─────────────────────────────────────────────────────────────────

/**
 * Validate a paid-hours request (§616 BGB and the like): one working day, a
 * kind that can be taken in hours, a sensible number of hours. Null when the
 * absence is day-based.
 */
async function normaliseHours(
  userId: string,
  type: AbsenceKind,
  fromKey: string,
  toKey: string,
  hours: number | null | undefined,
): Promise<number | null> {
  if (hours == null || hours === 0) return null;
  if (!HOURLY_KINDS.includes(type)) {
    throw new AbsenceError(`${ABSENCE_LABEL[type]} wird in ganzen oder halben Tagen erfasst, nicht in Stunden.`);
  }
  if (fromKey !== toKey) throw new AbsenceError("Stunden gelten für genau einen Tag.");
  if (!(hours > 0 && hours <= 12)) throw new AbsenceError("Bitte zwischen 0,25 und 12 Stunden angeben.");
  if ((await workingDaysForRange(userId, fromKey, toKey)) <= 0) {
    throw new AbsenceError("An diesem Tag ist keine Arbeitszeit vorgesehen.");
  }
  return Math.round(hours * 4) / 4;
}

/**
 * Employee (or admin on their behalf) requests leave or another requestable
 * absence (Sonderurlaub, Fortbildung, …). Stays PENDING until decided.
 *
 * Leave is granted for the future (§7 BUrlG). A day that has already passed
 * can still be booked by agreement, the request then has to say why, and the
 * approver sees it marked as „nachträglich“.
 *
 * Returns the days it consumes and, for leave, what is left to request
 * afterwards (negative = it exceeds the balance; the approver decides).
 */
export async function createAbsenceRequest(args: {
  type: AbsenceKind;
  userId: string;
  requestedById: string;
  fromKey: string;
  toKey: string;
  halfDayStart: boolean;
  halfDayEnd: boolean;
  hours?: number | null;
  note?: string;
  /**
   * Who covers (Vertretung). Required for VACATION under the "required" policy
   * (unless nobody else is eligible), optional otherwise, ignored when the
   * feature is off. Null or empty = nobody.
   */
  substituteUserId?: string | null;
  /**
   * Forward new mail to the substitute while the absence runs (#93). Not given:
   * no. Stored false without a substitute.
   */
  forwardMail?: boolean;
}): Promise<{
  days: number;
  available: number | null;
  availableByYear: { year: number; available: number }[];
  /** The chosen substitute has own (pending or approved) leave in the range. A hint, never an error. */
  substituteAway: boolean;
}> {
  const { type, userId, requestedById, fromKey, toKey, note } = args;
  if (!REQUESTABLE_KINDS.includes(type)) throw new AbsenceError("Diese Abwesenheit wird nicht beantragt.");
  assertSaneRange(fromKey, toKey);
  assertWithinLeaveHorizon(type, toKey);
  await assertMonthsOpen(userId, fromKey, toKey);

  const substituteMode = await substituteModeFor(userId, type);
  const substituteUserId = substituteMode === "off" ? null : args.substituteUserId || null;
  const forwardMail = !!args.forwardMail && !!substituteUserId;
  if (substituteMode !== "off") {
    await assertSubstitute({ mode: substituteMode, absentUserId: userId, substituteUserId });
  }

  if (fromKey < berlinDayKey(new Date()) && (note ?? "").trim().length < 3) {
    throw new AbsenceError(
      "Für zurückliegende Tage bitte unter „Anmerkung“ kurz begründen, warum nachträglich beantragt wird.",
    );
  }

  const hours = await normaliseHours(userId, type, fromKey, toKey, args.hours);
  const halfDayStart = hours ? false : args.halfDayStart;
  const halfDayEnd = hours ? false : args.halfDayEnd;
  const days = hours ? 0 : await workingDaysForRange(userId, fromKey, toKey, { halfDayStart, halfDayEnd });
  if (!hours && days <= 0) {
    throw new AbsenceError(
      "In diesem Zeitraum liegen keine Arbeitstage (nur Wochenende/Feiertage).",
    );
  }
  if (await findOverlap(userId, type, fromKey, toKey)) {
    throw new AbsenceError(overlapMessage(type));
  }

  await prisma.$transaction(async (tx) => {
    const created = await tx.absence.create({
      data: {
        userId,
        type,
        startDate: dateKeyToUtc(fromKey),
        endDate: dateKeyToUtc(toKey),
        halfDayStart,
        halfDayEnd,
        hours,
        workingDaysCount: days,
        status: "PENDING",
        note: note ?? null,
        createdById: requestedById,
        substituteUserId,
        forwardMail,
      },
    });
    await writeAudit(tx, {
      actorUserId: requestedById,
      action: type === "VACATION" ? "absence.vacation.request" : "absence.request",
      targetType: "Absence",
      targetId: created.id,
      newValue: {
        type, from: fromKey, to: toKey, days, hours, halfDayStart, halfDayEnd,
        ...(substituteUserId ? { substituteUserId } : {}),
        ...(forwardMail ? { forwardMail } : {}),
      },
      reason: note ?? null,
    });
  });

  // The request is saved, so each account already counts it as planned.
  const availableByYear: { year: number; available: number }[] = [];
  if (type === "VACATION") {
    for (const part of splitRangeByYear({ fromKey, toKey, halfDayStart, halfDayEnd })) {
      const account = await getVacationAccountWithProjection(userId, part.year);
      availableByYear.push({ year: part.year, available: account.projectedAvailable });
    }
  }
  return {
    days,
    available: availableByYear[0]?.available ?? null,
    availableByYear,
    substituteAway: await substituteAway(substituteUserId, fromKey, toKey),
  };
}

/** Record sick leave. A recorded fact → APPROVED immediately; never deducts vacation. */
export async function recordSick(args: {
  userId: string;
  recordedById: string;
  fromKey: string;
  toKey: string;
  sickNoteOnFile: boolean;
  note?: string;
  /**
   * Who covers. Not given (undefined): the employee's standard substitute, if
   * still eligible. Null or empty: nobody. Optional, never required.
   */
  substituteUserId?: string | null;
  /** Forward new mail to the substitute (#93). Not given: no. Stored false without a substitute. */
  forwardMail?: boolean;
}): Promise<{ overlapsVacation: boolean; substituteAway: boolean }> {
  const { userId, recordedById, fromKey, toKey, sickNoteOnFile, note } = args;
  assertSaneRange(fromKey, toKey);
  await assertMonthsOpen(userId, fromKey, toKey);
  const substituteUserId = await substituteForNewEntry({
    userId,
    type: "SICK",
    explicit: args.substituteUserId === "" ? null : args.substituteUserId,
  });
  const forwardMail = !!args.forwardMail && !!substituteUserId;

  if (await findOverlap(userId, "SICK", fromKey, toKey)) {
    throw new AbsenceError(overlapMessage("SICK"));
  }
  const days = await workingDaysForRange(userId, fromKey, toKey);

  // §9 BUrlG: certified sickness during approved holiday can be credited back,
  // flag it so an admin can review and credit the days (see creditBackSick).
  const overlappingVacation = await prisma.absence.findFirst({
    where: {
      userId,
      type: "VACATION",
      status: "APPROVED",
      startDate: { lte: dateKeyToUtc(toKey) },
      endDate: { gte: dateKeyToUtc(fromKey) },
    },
    select: { id: true },
  });

  await prisma.$transaction(async (tx) => {
    const created = await tx.absence.create({
      data: {
        userId,
        type: "SICK",
        startDate: dateKeyToUtc(fromKey),
        endDate: dateKeyToUtc(toKey),
        workingDaysCount: days,
        status: "APPROVED",
        sickNoteOnFile,
        note: note ?? null,
        createdById: recordedById,
        decidedById: recordedById,
        decidedAt: new Date(),
        substituteUserId,
        forwardMail,
      },
    });
    await writeAudit(tx, {
      actorUserId: recordedById,
      action: "absence.sick.record",
      targetType: "Absence",
      targetId: created.id,
      newValue: {
        from: fromKey, to: toKey, days, sickNoteOnFile, overlapsApprovedVacation: !!overlappingVacation,
        ...(substituteUserId ? { substituteUserId } : {}),
        ...(forwardMail ? { forwardMail } : {}),
      },
      reason: note ?? null,
    });
  });

  tellSubstitute("assigned", { substituteUserId, absentUserId: userId, fromKey, toKey, actorId: recordedById });
  syncAutoReplyLater(userId);
  return { overlapsVacation: !!overlappingVacation, substituteAway: await substituteAway(substituteUserId, fromKey, toKey) };
}

/** Admin approves or rejects a pending vacation request (re-counts working days). */
export async function decideAbsence(args: {
  absenceId: string;
  decidedById: string;
  approve: boolean;
  /**
   * The substitute, set while approving: undefined keeps the one on the
   * request, null clears it, an id sets it. Ignored when rejecting. Approving
   * VACATION needs one under the "required" policy (unless nobody else is
   * eligible).
   */
  substituteUserId?: string | null;
  /**
   * Forward new mail to the substitute (#93), set while approving: undefined
   * keeps the choice on the request. Stored false without a substitute.
   */
  forwardMail?: boolean;
}): Promise<void> {
  const { absenceId, decidedById, approve } = args;

  const absence = await prisma.absence.findUnique({ where: { id: absenceId } });
  if (!absence) throw new AbsenceError("Antrag nicht gefunden.");
  if (absence.status !== "PENDING") throw new AbsenceError("Antrag wurde bereits entschieden.");
  const { selfDecided } = await assertNotOwnDecision(decidedById, absence.userId, (m) => new AbsenceError(m));
  if (approve) await assertMonthsOpen(absence.userId, utcToDateKey(absence.startDate), utcToDateKey(absence.endDate));

  // The substitute the absence has once approved (see the argument above).
  let substituteUserId = absence.substituteUserId;
  if (approve) {
    const mode = await substituteModeFor(absence.userId, absence.type);
    if (mode !== "off") {
      const change = substituteChange(args.substituteUserId);
      if (change.kind === "clear") substituteUserId = null;
      else if (change.kind === "set") substituteUserId = change.userId;
      await assertSubstitute({ mode, absentUserId: absence.userId, substituteUserId });
    }
  }
  const substituteChanged = approve && substituteUserId !== absence.substituteUserId;
  const forwardMail = approve && substituteUserId ? (args.forwardMail ?? absence.forwardMail) : false;
  const forwardChanged = approve && forwardMail !== absence.forwardMail;

  // Recompute the consumed days at decision time so a schedule/holiday change
  // since the request is reflected in the approved figure.
  let days = absence.workingDaysCount;
  if (approve && absence.hours == null) {
    days = await workingDaysForRange(
      absence.userId,
      utcToDateKey(absence.startDate),
      utcToDateKey(absence.endDate),
      { halfDayStart: absence.halfDayStart, halfDayEnd: absence.halfDayEnd },
    );
  }

  await prisma.$transaction(async (tx) => {
    // Atomic claim guarded on PENDING, so two concurrent decisions can't both apply.
    const claimed = await tx.absence.updateMany({
      where: { id: absenceId, status: "PENDING" },
      data: {
        status: approve ? "APPROVED" : "REJECTED",
        workingDaysCount: days,
        decidedById,
        decidedAt: new Date(),
        ...(substituteChanged ? { substituteUserId } : {}),
        ...(forwardChanged ? { forwardMail } : {}),
      },
    });
    if (claimed.count === 0) throw new AbsenceError("Antrag wurde bereits entschieden.");
    await writeAudit(tx, {
      actorUserId: decidedById,
      action: approve ? "absence.approve" : "absence.reject",
      targetType: "Absence",
      targetId: absenceId,
      oldValue: {
        status: absence.status,
        days: absence.workingDaysCount,
        ...(substituteChanged ? { substituteUserId: absence.substituteUserId } : {}),
        ...(forwardChanged ? { forwardMail: absence.forwardMail } : {}),
      },
      newValue: {
        status: approve ? "APPROVED" : "REJECTED",
        days,
        ...(substituteChanged ? { substituteUserId } : {}),
        ...(forwardChanged ? { forwardMail } : {}),
        ...(selfDecided ? { selfDecided } : {}),
      },
    });
  });

  // Only an approved absence tells its substitute; a pending request never does.
  if (approve) {
    syncAutoReplyLater(absence.userId);
    tellSubstitute("assigned", {
      substituteUserId,
      absentUserId: absence.userId,
      fromKey: utcToDateKey(absence.startDate),
      toKey: utcToDateKey(absence.endDate),
      actorId: decidedById,
    });
  }
}

/** Employee withdraws their own still-pending vacation request. */
export async function withdrawAbsence(args: {
  absenceId: string;
  userId: string;
}): Promise<void> {
  const { absenceId, userId } = args;
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.absence.updateMany({
      where: { id: absenceId, userId, status: "PENDING" },
      data: { status: "REJECTED", decidedById: userId, decidedAt: new Date() },
    });
    if (claimed.count === 0) {
      throw new AbsenceError("Antrag kann nicht mehr zurückgezogen werden.");
    }
    await writeAudit(tx, {
      actorUserId: userId,
      action: "absence.withdraw",
      targetType: "Absence",
      targetId: absenceId,
    });
  });
}

/**
 * §9 BUrlG credit-back: an admin credits a certified sick spell that overlaps an
 * approved holiday, reducing that holiday's consumed days by the overlapping
 * working-days so they return to the employee's balance.
 */
export async function creditBackSick(args: {
  sickId: string;
  actorId: string;
}): Promise<void> {
  const { sickId, actorId } = args;
  const sick = await prisma.absence.findUnique({ where: { id: sickId } });
  if (!sick || sick.type !== "SICK") throw new AbsenceError("Krankmeldung nicht gefunden.");
  await assertNotOwnDecision(actorId, sick.userId, (m) => new AbsenceError(m));
  if (!sick.sickNoteOnFile) {
    throw new AbsenceError("Eine Gutschrift setzt eine vorliegende AU-Bescheinigung voraus.");
  }
  if (sick.creditedBackFromVacation) throw new AbsenceError("Bereits gutgeschrieben.");

  const sickFrom = utcToDateKey(sick.startDate);
  const sickTo = utcToDateKey(sick.endDate);

  const vacations = await prisma.absence.findMany({
    where: {
      userId: sick.userId,
      type: "VACATION",
      status: "APPROVED",
      startDate: { lte: sick.endDate },
      endDate: { gte: sick.startDate },
    },
  });
  if (vacations.length === 0) throw new AbsenceError("Kein überschneidender genehmigter Urlaub.");

  // Compute every credit BEFORE opening the transaction: workingDaysForRange
  // uses the root client, so calling it inside an interactive transaction would
  // run on a different pooled connection and see uncommitted state incorrectly.
  const credits = await Promise.all(
    vacations.map(async (vac) => {
      const vacFrom = utcToDateKey(vac.startDate);
      const vacTo = utcToDateKey(vac.endDate);
      const overlapFrom = maxKey(sickFrom, vacFrom);
      const overlapTo = minKey(sickTo, vacTo);
      // Credit exactly what the holiday charged for these days: a boundary day
      // the employee only took as a HALF day was deducted at 0.5, so crediting
      // it back at a full day would hand back half a day too much.
      const credit = await workingDaysForRange(sick.userId, overlapFrom, overlapTo, {
        halfDayStart: vac.halfDayStart && overlapFrom === vacFrom,
        halfDayEnd: vac.halfDayEnd && overlapTo === vacTo,
      });
      return { vac, credit };
    }),
  );

  await prisma.$transaction(async (tx) => {
    // Claim the sick row FIRST, guarded on the flag, so a double-click cannot
    // run the credit twice (this was the one mutation without a claim guard).
    const claimedSick = await tx.absence.updateMany({
      where: { id: sickId, creditedBackFromVacation: false },
      data: { creditedBackFromVacation: true },
    });
    if (claimedSick.count === 0) throw new AbsenceError("Bereits gutgeschrieben.");

    for (const { vac, credit } of credits) {
      const newCount = Math.max(0, round2(vac.workingDaysCount - credit));
      // Guard on the value we read, so a concurrent recount/decision cannot be
      // silently overwritten with a stale figure.
      const claimed = await tx.absence.updateMany({
        where: { id: vac.id, workingDaysCount: vac.workingDaysCount },
        data: { workingDaysCount: newCount },
      });
      if (claimed.count === 0) {
        throw new AbsenceError(
          "Der Urlaubseintrag wurde zwischenzeitlich geändert. Bitte erneut versuchen.",
        );
      }
      await writeAudit(tx, {
        actorUserId: actorId,
        action: "absence.creditback",
        targetType: "Absence",
        targetId: vac.id,
        oldValue: { days: vac.workingDaysCount },
        newValue: { days: newCount, creditedFromSick: sickId, credit },
        reason: "Krankheit während des Urlaubs (§9 BUrlG)",
      });
    }
  });
  // The credited days are leave days no more: the reply may change.
  syncAutoReplyLater(sick.userId);
}

/**
 * Admin records an absence directly for an employee. The admin's entry is the
 * decision, so it is created APPROVED (vacation booked, or sick recorded). A
 * sick spell with the AU on file that falls into approved leave is credited
 * back at once (§9 BUrlG).
 */
export async function adminCreateAbsence(args: {
  userId: string;
  actorId: string;
  type: AbsenceKind;
  fromKey: string;
  toKey: string;
  halfDayStart?: boolean;
  halfDayEnd?: boolean;
  hours?: number | null;
  sickNoteOnFile?: boolean;
  note?: string;
  /**
   * Who covers. Not given (undefined): the employee's standard substitute, if
   * still eligible. Null or empty: nobody. Always optional for admin entries.
   */
  substituteUserId?: string | null;
  /** Forward new mail to the substitute (#93). Not given: no. Stored false without a substitute. */
  forwardMail?: boolean;
}): Promise<string> {
  const { userId, actorId, type, fromKey, toKey } = args;
  assertSaneRange(fromKey, toKey);
  assertWithinLeaveHorizon(type, toKey);
  const { selfDecided } = await assertNotOwnDecision(actorId, userId, (m) => new AbsenceError(m));
  await assertMonthsOpen(userId, fromKey, toKey);
  const substituteUserId = await substituteForNewEntry({
    userId,
    type,
    explicit: args.substituteUserId === "" ? null : args.substituteUserId,
  });
  const forwardMail = !!args.forwardMail && !!substituteUserId;
  if (await findOverlap(userId, type, fromKey, toKey)) {
    throw new AbsenceError(overlapMessage(type));
  }
  const hours = await normaliseHours(userId, type, fromKey, toKey, args.hours);
  const halfDayStart = type !== "SICK" && !hours ? !!args.halfDayStart : false;
  const halfDayEnd = type !== "SICK" && !hours ? !!args.halfDayEnd : false;
  const days = hours ? 0 : await workingDaysForRange(userId, fromKey, toKey, { halfDayStart, halfDayEnd });
  if (type !== "SICK" && !hours && days <= 0) {
    throw new AbsenceError("In diesem Zeitraum liegen keine Arbeitstage.");
  }
  const sickNoteOnFile = type === "SICK" ? !!args.sickNoteOnFile : false;

  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.absence.create({
      data: {
        userId,
        type,
        startDate: dateKeyToUtc(fromKey),
        endDate: dateKeyToUtc(toKey),
        halfDayStart,
        halfDayEnd,
        hours,
        workingDaysCount: days,
        status: "APPROVED",
        sickNoteOnFile,
        note: args.note ?? null,
        createdById: actorId,
        decidedById: actorId,
        decidedAt: new Date(),
        substituteUserId,
        forwardMail,
      },
    });
    await writeAudit(tx, {
      actorUserId: actorId,
      action:
        type === "VACATION"
          ? "absence.admin.vacation"
          : type === "SICK"
            ? "absence.admin.sick"
            : "absence.admin.create",
      targetType: "Absence",
      targetId: row.id,
      newValue: {
        for: userId, type, from: fromKey, to: toKey, days, hours,
        ...(substituteUserId ? { substituteUserId } : {}),
        ...(forwardMail ? { forwardMail } : {}),
        ...(selfDecided ? { selfDecided } : {}),
      },
      reason: args.note ?? null,
    });
    return row;
  });

  tellSubstitute("assigned", { substituteUserId, absentUserId: userId, fromKey, toKey, actorId });
  syncAutoReplyLater(userId);
  if (sickNoteOnFile) await creditSickIfOverlapping(created.id, actorId);
  return created.id;
}

/**
 * §9 BUrlG: certified sick days inside approved leave do not count as leave.
 * Credits them if the spell overlaps approved leave and was not credited yet;
 * does nothing otherwise.
 */
async function creditSickIfOverlapping(sickId: string, actorId: string): Promise<boolean> {
  try {
    await creditBackSick({ sickId, actorId });
    return true;
  } catch (e) {
    if (e instanceof AbsenceError) return false;
    throw e;
  }
}

/**
 * "AU liegt vor" in one step: records that the doctor's note (eAU) is on file
 * and, if the spell falls into approved leave, credits those days back at once
 *, §9 BUrlG makes that credit mandatory, so there is nothing to decide.
 */
export async function confirmSickNote(args: { sickId: string; actorId: string }): Promise<{ credited: boolean }> {
  const { sickId, actorId } = args;
  const sick = await prisma.absence.findUnique({ where: { id: sickId } });
  if (!sick || sick.type !== "SICK") throw new AbsenceError("Krankmeldung nicht gefunden.");
  await assertNotOwnDecision(actorId, sick.userId, (m) => new AbsenceError(m));
  if (!sick.sickNoteOnFile) {
    await prisma.$transaction(async (tx) => {
      const claimed = await tx.absence.updateMany({
        where: { id: sickId, sickNoteOnFile: false },
        data: { sickNoteOnFile: true },
      });
      if (claimed.count === 0) return;
      await writeAudit(tx, {
        actorUserId: actorId,
        action: "absence.sicknote.confirm",
        targetType: "Absence",
        targetId: sickId,
        oldValue: { sickNoteOnFile: false },
        newValue: { sickNoteOnFile: true },
      });
    });
  }
  return { credited: sick.creditedBackFromVacation ? false : await creditSickIfOverlapping(sickId, actorId) };
}

/**
 * Admin sets an employee's contractual leave (days at a 5-day week) and their
 * Schwerbehinderung status. One-off days, reductions and carry-over are
 * per-year bookings (bookLeave), never edits of the contract value.
 */
export async function setEntitlement(args: {
  userId: string;
  actorId: string;
  vacationDaysPerYear: number;
  isSchwerbehindert: boolean;
  schwerbehindertFrom?: string;
  schwerbehindertTo?: string;
}): Promise<void> {
  const { userId, actorId } = args;
  const before = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      vacationDaysPerYear: true,
      isSchwerbehindert: true,
      schwerbehindertFrom: true,
      schwerbehindertTo: true,
    },
  });
  const from = args.schwerbehindertFrom ? dateKeyToUtc(args.schwerbehindertFrom) : null;
  const to = args.schwerbehindertTo ? dateKeyToUtc(args.schwerbehindertTo) : null;

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: {
        vacationDaysPerYear: args.vacationDaysPerYear,
        isSchwerbehindert: args.isSchwerbehindert,
        schwerbehindertFrom: from,
        schwerbehindertTo: to,
      },
    });
    await writeAudit(tx, {
      actorUserId: actorId,
      action: "user.entitlement.update",
      targetType: "User",
      targetId: userId,
      oldValue: {
        vacationDaysPerYear: before.vacationDaysPerYear,
        isSchwerbehindert: before.isSchwerbehindert,
        schwerbehindertFrom: before.schwerbehindertFrom ? utcToDateKey(before.schwerbehindertFrom) : null,
        schwerbehindertTo: before.schwerbehindertTo ? utcToDateKey(before.schwerbehindertTo) : null,
      },
      newValue: {
        vacationDaysPerYear: args.vacationDaysPerYear,
        isSchwerbehindert: args.isSchwerbehindert,
        schwerbehindertFrom: args.schwerbehindertFrom ?? null,
        schwerbehindertTo: args.schwerbehindertTo ?? null,
      },
    });
  });
}

/**
 * Record the statutory "take your leave" notice for a year (Mitwirkungs-
 * obliegenheit, BAG 9 AZR 541/15) with the days it states. Unused leave can
 * only lapse if this was given, concretely and in time, for THAT year, so it
 * is kept per year, and giving it again updates the year's record.
 */
export async function recordLeaveReminder(args: {
  userId: string;
  year: number;
  actorId: string;
}): Promise<VacationAccount> {
  const { userId, year, actorId } = args;
  const account = await getVacationAccount(userId, year);
  await prisma.$transaction(async (tx) => {
    // The days not yet granted: approved leave (also later in the year) is
    // granted; pending requests are not.
    const data = {
      days: account.remaining,
      carryOverDays: account.carryOver,
      sentAt: new Date(),
      sentById: actorId,
    };
    await tx.leaveReminder.upsert({
      where: { userId_year: { userId, year } },
      create: { userId, year, ...data },
      update: data,
    });
    await writeAudit(tx, {
      actorUserId: actorId,
      action: "leave.reminder",
      targetType: "User",
      targetId: userId,
      newValue: { year, days: account.remaining, carryOverDays: account.carryOver },
    });
  });
  return account;
}

// ── Leave bookings ───────────────────────────────────────────────────────────

/** Book days onto a person's leave account for one year (audited). */
export async function bookLeave(args: {
  userId: string;
  year: number;
  kind: LeaveBookingKind;
  days: number;
  note: string;
  actorId: string;
}): Promise<void> {
  const note = args.note.trim();
  if (note.length < 3) throw new AbsenceError("Bitte kurz begründen (mind. 3 Zeichen).");
  if (!(args.year >= 2000 && args.year <= 2100)) throw new AbsenceError("Ungültiges Jahr.");
  const days = signedLeaveDays(args.kind, args.days);
  if (days === 0) throw new AbsenceError("Bitte eine Anzahl Tage angeben (halbe Tage möglich).");
  if (Math.abs(days) > 366) throw new AbsenceError("Das sind zu viele Tage.");
  await assertNotOwnDecision(args.actorId, args.userId, (m) => new AbsenceError(m));
  await prisma.$transaction(async (tx) => {
    const created = await tx.leaveBooking.create({
      data: { userId: args.userId, year: args.year, kind: args.kind, days, note, createdById: args.actorId },
    });
    await writeAudit(tx, {
      actorUserId: args.actorId,
      action: "leave.book",
      targetType: "LeaveBooking",
      targetId: created.id,
      newValue: { for: args.userId, year: args.year, kind: args.kind, days },
      reason: note,
    });
  });
}

/** Cancel a booking by a counter booking (bookings are never edited or deleted). */
export async function reverseLeaveBooking(args: { bookingId: string; note: string; actorId: string }): Promise<void> {
  const note = args.note.trim();
  if (note.length < 3) throw new AbsenceError("Bitte kurz begründen (mind. 3 Zeichen).");
  const existing = await prisma.leaveBooking.findUnique({ where: { id: args.bookingId }, select: { userId: true } });
  if (!existing) throw new AbsenceError("Buchung nicht gefunden.");
  await assertNotOwnDecision(args.actorId, existing.userId, (m) => new AbsenceError(m));
  await prisma.$transaction(async (tx) => {
    const b = await tx.leaveBooking.findUnique({ where: { id: args.bookingId }, include: { reversedBy: true } });
    if (!b) throw new AbsenceError("Buchung nicht gefunden.");
    if (b.reversesId) throw new AbsenceError("Eine Stornobuchung kann nicht storniert werden.");
    if (b.reversedBy) throw new AbsenceError("Diese Buchung ist bereits storniert.");
    const created = await tx.leaveBooking.create({
      data: {
        userId: b.userId,
        year: b.year,
        kind: b.kind,
        days: -b.days,
        note,
        createdById: args.actorId,
        reversesId: b.id,
      },
    });
    await writeAudit(tx, {
      actorUserId: args.actorId,
      action: "leave.reverse",
      targetType: "LeaveBooking",
      targetId: created.id,
      oldValue: { kind: b.kind, days: b.days },
      newValue: { for: b.userId, year: b.year, days: -b.days, reverses: b.id },
      reason: note,
    });
  });
}

// ── Jahresabschluss ──────────────────────────────────────────────────────────

export interface YearEndRow {
  userId: string;
  name: string;
  annual: number;
  carryIn: number;
  otherBookings: number;
  taken: number;
  remaining: number;
  /** What goes into next year (never below 0). */
  carryOut: number;
  reminderGiven: boolean;
  closed: boolean;
}

/** What closing `year` would carry into the next one, per active person. */
export async function previewYearEnd(year: number): Promise<YearEndRow[]> {
  const users = await prisma.user.findMany({
    where: { active: true, anonymizedAt: null },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  const rows: YearEndRow[] = [];
  for (const u of users) {
    const a = await getVacationAccount(u.id, year);
    rows.push({
      userId: u.id,
      name: u.name,
      annual: a.entitlement.annual,
      carryIn: a.carryOver,
      otherBookings: a.otherBookings,
      taken: a.taken,
      remaining: a.remaining,
      carryOut: Math.max(0, a.remaining),
      reminderGiven: !!a.reminder,
      closed: a.closed,
    });
  }
  return rows;
}

const closingNote = (year: number) => `Jahresabschluss ${year}`;

/**
 * Close a year once it has ended: freeze its entitlement (so later contract or
 * schedule edits cannot rewrite it) and carry the remaining days into the next
 * year as a booking. Nothing is forfeited here: statutory leave only lapses if
 * the employee was told in time (EuGH C-684/16, BAG 9 AZR 541/15), forfeiture
 * is a per-person booking after the cutoff. Running it again replaces the
 * carry-over it booked before (by a counter booking), so late changes to the
 * year can be settled.
 */
export async function closeYear(args: { year: number; actorId: string }): Promise<number> {
  const { year, actorId } = args;
  if (berlinDayKey(new Date()) <= `${year}-12-31`) {
    throw new AbsenceError(`Der Jahresabschluss ${year} ist ab dem 1. Januar ${year + 1} möglich.`);
  }
  const rows = await previewYearEnd(year);
  let closed = 0;
  for (const row of rows) {
    const a = await getVacationAccount(row.userId, year);
    const e = a.entitlement;
    await prisma.$transaction(async (tx) => {
      await tx.vacationYear.upsert({
        where: { userId_year: { userId: row.userId, year } },
        create: {
          userId: row.userId,
          year,
          statutoryDays: e.statutory,
          additionalDays: e.additional,
          disabilityBonusDays: e.schwerbehindertBonus,
          teilurlaubReason: e.teilurlaub,
          closedAt: new Date(),
          createdById: actorId,
        },
        update: { closedAt: new Date() },
      });

      // Replace the carry-over an earlier closing of this year booked.
      const earlier = await tx.leaveBooking.findMany({
        where: {
          userId: row.userId,
          year: year + 1,
          kind: "CARRY_OVER",
          note: closingNote(year),
          reversesId: null,
          reversedBy: null,
        },
      });
      for (const b of earlier) {
        await tx.leaveBooking.create({
          data: {
            userId: row.userId,
            year: year + 1,
            kind: "CARRY_OVER",
            days: -b.days,
            note: `${closingNote(year)} (ersetzt)`,
            createdById: actorId,
            reversesId: b.id,
          },
        });
      }
      if (row.carryOut > 0) {
        await tx.leaveBooking.create({
          data: {
            userId: row.userId,
            year: year + 1,
            kind: "CARRY_OVER",
            days: row.carryOut,
            note: closingNote(year),
            createdById: actorId,
          },
        });
      }
      await writeAudit(tx, {
        actorUserId: actorId,
        action: "vacation.rollover",
        targetType: "User",
        targetId: row.userId,
        oldValue: { year, entitlement: e.annual, carryIn: a.carryOver, taken: a.taken },
        newValue: { year: year + 1, carryOver: row.carryOut, reminderDocumented: row.reminderGiven },
        reason: `${closingNote(year)}: ${row.carryOut} Tag(e) übertragen`,
      });
    });
    closed += 1;
  }
  return closed;
}

/**
 * Re-derive the stored day count of approved leave over [fromKey, toKey],
 * after a holiday was added or removed, or a schedule changed. The count is
 * frozen when leave is approved, so without this a later holiday left the
 * leave account charging a day that is now a day off.
 */
export async function recountApprovedVacations(args: {
  userId?: string;
  fromKey: string;
  toKey: string;
  actorId: string;
  reason: string;
}): Promise<number> {
  const rows = await prisma.absence.findMany({
    where: {
      ...(args.userId ? { userId: args.userId } : {}),
      type: "VACATION",
      status: "APPROVED",
      hours: null,
      startDate: { lte: dateKeyToUtc(args.toKey) },
      endDate: { gte: dateKeyToUtc(args.fromKey) },
    },
    select: { userId: true },
    distinct: ["userId"],
  });
  let changed = 0;
  for (const { userId } of rows) {
    const spans = await loadCreditedSickSpans(userId);
    const recounts = await recountCreditedVacations(
      userId,
      [{ fromKey: args.fromKey, toKey: args.toKey }],
      spans,
    );
    if (recounts.length === 0) continue;
    await prisma.$transaction((tx) => applyRecounts(tx, recounts, args.actorId, args.reason));
    changed += recounts.length;
  }
  return changed;
}

// ── Retroactive administrative correction ─────────────────────────────────────
//
// An Absence, unlike a TimeEntry, is a DECISION rather than a punch: it was
// granted or recorded by somebody, and when the facts turn out differently
// ("the holiday was cut short because she fell ill") the decision itself has to
// change. So the row is edited in place, and `correctedBy/At/Reason` plus the
// append-only audit log carry the accountability an immutable version chain
// carries for time entries.

/** One certified sick spell that was credited back against holiday (§9 BUrlG). */
interface CreditedSickSpan {
  id: string;
  fromKey: string;
  toKey: string;
}

/**
 * The certified sick spells whose §9 credit is in force for a user, optionally
 * with one of them replaced by the range it is being MOVED to (or dropped, when
 * `replacement` is null and it is being cancelled).
 */
async function loadCreditedSickSpans(
  userId: string,
  edited?: { id: string; replacement: { fromKey: string; toKey: string } | null },
): Promise<CreditedSickSpan[]> {
  const rows = await prisma.absence.findMany({
    where: {
      userId,
      type: "SICK",
      status: "APPROVED",
      creditedBackFromVacation: true,
    },
    select: { id: true, startDate: true, endDate: true },
  });
  const out: CreditedSickSpan[] = [];
  for (const r of rows) {
    if (edited && r.id === edited.id) {
      if (edited.replacement) {
        out.push({ id: r.id, ...edited.replacement });
      }
      continue;
    }
    out.push({ id: r.id, fromKey: utcToDateKey(r.startDate), toKey: utcToDateKey(r.endDate) });
  }
  return out;
}

/**
 * What a holiday range should be charged to the leave account: its working days
 * MINUS every §9 credit still in force over it.
 *
 * Recomputing the raw range alone would quietly hand back credits that were
 * already granted, shortening a holiday would undo the sick days credited
 * against it. Deriving the charge from the ranges instead of adjusting it in
 * steps means the figure is correct no matter which side moves, and re-running
 * the same edit twice cannot drift.
 */
async function vacationChargeAfterCredits(
  userId: string,
  vac: { fromKey: string; toKey: string; halfDayStart: boolean; halfDayEnd: boolean },
  sickSpans: CreditedSickSpan[],
): Promise<number> {
  const base = await workingDaysForRange(userId, vac.fromKey, vac.toKey, {
    halfDayStart: vac.halfDayStart,
    halfDayEnd: vac.halfDayEnd,
  });
  let credited = 0;
  for (const sick of sickSpans) {
    const overlapFrom = maxKey(sick.fromKey, vac.fromKey);
    const overlapTo = minKey(sick.toKey, vac.toKey);
    if (overlapFrom > overlapTo) continue;
    // Credit exactly what those days were charged, a half-day edge gave back
    // half a day, so it may only take half a day back.
    credited += await workingDaysForRange(userId, overlapFrom, overlapTo, {
      halfDayStart: vac.halfDayStart && overlapFrom === vac.fromKey,
      halfDayEnd: vac.halfDayEnd && overlapTo === vac.toKey,
    });
  }
  return Math.max(0, round2(base - credited));
}

/** A holiday whose charged days have to be recomputed after a sick spell moved. */
interface VacationRecount {
  id: string;
  previousDays: number;
  days: number;
}

/**
 * Recompute every approved holiday a moving/cancelled certified sick spell
 * touches, on either its old or its new range, because a credit can be given
 * on one and taken away on the other.
 */
async function recountCreditedVacations(
  userId: string,
  touched: { fromKey: string; toKey: string }[],
  sickSpans: CreditedSickSpan[],
  /** The row being edited, it is written by the caller, never by a recount. */
  excludeId?: string,
): Promise<VacationRecount[]> {
  if (touched.length === 0) return [];
  const vacations = await prisma.absence.findMany({
    where: {
      userId,
      type: "VACATION",
      status: "APPROVED",
      ...(excludeId ? { id: { not: excludeId } } : {}),
      OR: touched.map((t) => ({
        startDate: { lte: dateKeyToUtc(t.toKey) },
        endDate: { gte: dateKeyToUtc(t.fromKey) },
      })),
    },
  });
  const out: VacationRecount[] = [];
  for (const vac of vacations) {
    const days = await vacationChargeAfterCredits(
      userId,
      {
        fromKey: utcToDateKey(vac.startDate),
        toKey: utcToDateKey(vac.endDate),
        halfDayStart: vac.halfDayStart,
        halfDayEnd: vac.halfDayEnd,
      },
      sickSpans,
    );
    if (days !== vac.workingDaysCount) {
      out.push({ id: vac.id, previousDays: vac.workingDaysCount, days });
    }
  }
  return out;
}

/** Apply recomputed holiday charges, guarded on the value each was read at. */
async function applyRecounts(
  tx: Prisma.TransactionClient,
  recounts: VacationRecount[],
  actorId: string,
  reason: string,
): Promise<void> {
  for (const r of recounts) {
    const claimed = await tx.absence.updateMany({
      where: { id: r.id, workingDaysCount: r.previousDays },
      data: { workingDaysCount: r.days },
    });
    if (claimed.count === 0) {
      throw new AbsenceError(
        "Ein betroffener Urlaubseintrag wurde zwischenzeitlich geändert. Bitte erneut versuchen.",
      );
    }
    await writeAudit(tx, {
      actorUserId: actorId,
      action: "absence.recount",
      targetType: "Absence",
      targetId: r.id,
      oldValue: { days: r.previousDays },
      newValue: { days: r.days },
      reason,
    });
  }
}

export interface AdminUpdateAbsenceArgs {
  absenceId: string;
  actorId: string;
  type: AbsenceKind;
  fromKey: string;
  toKey: string;
  halfDayStart?: boolean;
  halfDayEnd?: boolean;
  sickNoteOnFile?: boolean;
  note?: string;
  /** Why the record is being changed. Required, this is the paper trail. */
  reason: string;
}

/**
 * Admin corrects an absence that is already on file: its type, its dates, its
 * half-day edges, the AU flag, the note.
 *
 * The consumed working days are always recomputed from the new range (and from
 * the §9 credits still in force over it), never carried over, the old figure
 * belongs to the old range and keeping it is how a leave balance silently goes
 * wrong.
 */
export async function adminUpdateAbsence(args: AdminUpdateAbsenceArgs): Promise<void> {
  const { absenceId, actorId, type, fromKey, toKey, reason } = args;
  assertSaneRange(fromKey, toKey);

  const before = await prisma.absence.findUnique({ where: { id: absenceId } });
  if (!before) throw new AbsenceError("Abwesenheit nicht gefunden.");
  await assertNotOwnDecision(actorId, before.userId, (m) => new AbsenceError(m));
  if (before.status !== "PENDING" && before.status !== "APPROVED") {
    throw new AbsenceError(
      "Nur offene oder gebuchte Abwesenheiten können korrigiert werden. Bitte einen neuen Eintrag anlegen.",
    );
  }
  await assertMonthsOpen(before.userId, utcToDateKey(before.startDate), utcToDateKey(before.endDate));
  await assertMonthsOpen(before.userId, fromKey, toKey);
  if (await findOverlap(before.userId, type, fromKey, toKey, absenceId)) {
    throw new AbsenceError(overlapMessage(type, true));
  }

  const halfDayStart = type !== "SICK" ? !!args.halfDayStart : false;
  const halfDayEnd = type !== "SICK" ? !!args.halfDayEnd : false;
  const sickNoteOnFile = type === "SICK" ? !!args.sickNoteOnFile : false;
  // §9 only ever credited a HOLIDAY. Turning a holiday into a sick spell (the
  // ordinary "she was ill, not on leave" correction) therefore also ends any
  // credit that was booked against it, the row is no longer leave to credit.
  // The credit also needs the AU on file (§9: "durch ärztliches Zeugnis
  // nachgewiesen"); removing the AU removes the credit.
  const keepsSickCredit =
    type === "SICK" && before.type === "SICK" && before.creditedBackFromVacation && sickNoteOnFile;

  // Everything is computed BEFORE the transaction opens: workingDaysForRange
  // runs on the root client, so calling it inside an interactive transaction
  // would read from a different pooled connection (see creditBackSick).
  const oldFromKey = utcToDateKey(before.startDate);
  const oldToKey = utcToDateKey(before.endDate);

  // The §9 credits in force AFTER this edit: this row's own credit follows the
  // range it is moving to, or disappears when it stops being a sick spell.
  const sickSpans = await loadCreditedSickSpans(before.userId, {
    id: absenceId,
    replacement: keepsSickCredit ? { fromKey, toKey } : null,
  });

  let days = await workingDaysForRange(
    before.userId,
    fromKey,
    toKey,
    type !== "SICK" ? { halfDayStart, halfDayEnd } : {},
  );
  if (type !== "SICK" && days <= 0) {
    throw new AbsenceError("In diesem Zeitraum liegen keine Arbeitstage.");
  }
  // Only a BOOKED holiday carries §9 credits; a still-pending request is
  // re-counted at approval anyway, and crediting it there would deduct twice.
  if (type === "VACATION" && before.status === "APPROVED") {
    days = await vacationChargeAfterCredits(
      before.userId,
      { fromKey, toKey, halfDayStart, halfDayEnd },
      sickSpans,
    );
  }

  // A credit this row was granting moves with it, or ends, when the row stops
  // being sickness. Either way the holidays on both the old and the new range
  // have to be re-derived, or leave stays deducted for days nobody was on leave.
  const recounts = before.creditedBackFromVacation
    ? await recountCreditedVacations(
        before.userId,
        [
          { fromKey: oldFromKey, toKey: oldToKey },
          { fromKey, toKey },
        ],
        sickSpans,
        absenceId,
      )
    : [];

  await prisma.$transaction(async (tx) => {
    // Guarded on the state that was read, so a concurrent decision or credit is
    // never silently overwritten with a figure derived from stale values.
    const claimed = await tx.absence.updateMany({
      where: {
        id: absenceId,
        status: before.status,
        workingDaysCount: before.workingDaysCount,
        creditedBackFromVacation: before.creditedBackFromVacation,
      },
      data: {
        type,
        startDate: dateKeyToUtc(fromKey),
        endDate: dateKeyToUtc(toKey),
        halfDayStart,
        halfDayEnd,
        workingDaysCount: days,
        // Hours only ever apply to one day of an hourly kind.
        ...(fromKey !== toKey || !HOURLY_KINDS.includes(type) ? { hours: null } : {}),
        sickNoteOnFile,
        creditedBackFromVacation: keepsSickCredit,
        note: args.note ?? null,
        correctedById: actorId,
        correctedAt: new Date(),
        correctionReason: reason,
      },
    });
    if (claimed.count === 0) {
      throw new AbsenceError(
        "Die Abwesenheit wurde zwischenzeitlich geändert. Bitte die Seite neu laden.",
      );
    }
    await applyRecounts(tx, recounts, actorId, reason);
    await writeAudit(tx, {
      actorUserId: actorId,
      action: "absence.admin.correct",
      targetType: "Absence",
      targetId: absenceId,
      oldValue: {
        for: before.userId,
        type: before.type,
        from: oldFromKey,
        to: oldToKey,
        days: before.workingDaysCount,
        halfDayStart: before.halfDayStart,
        halfDayEnd: before.halfDayEnd,
        sickNoteOnFile: before.sickNoteOnFile,
      },
      newValue: {
        for: before.userId,
        type,
        from: fromKey,
        to: toKey,
        days,
        halfDayStart,
        halfDayEnd,
        sickNoteOnFile,
      },
      reason,
    });
  });

  // The reply and the forwarding rule follow the new type and dates.
  syncAutoReplyLater(before.userId);

  // The substitute stays as it is; only an approved absence whose dates moved
  // tells them the new dates.
  if (before.status === "APPROVED" && (fromKey !== oldFromKey || toKey !== oldToKey)) {
    tellSubstitute("changed", {
      substituteUserId: before.substituteUserId,
      absentUserId: before.userId,
      fromKey,
      toKey,
      actorId,
    });
  }

  // AU on file and the spell inside approved leave: §9 credit at once.
  if (type === "SICK" && sickNoteOnFile && !keepsSickCredit) {
    await creditSickIfOverlapping(absenceId, actorId);
  }
}

/**
 * Admin withdraws an absence that is already on file (wrongly entered, or
 * replaced by a different record). The row is kept and marked CANCELLED rather
 * than deleted: it was in force at some point, and the reason it stopped being
 * in force is part of the record.
 */
export async function adminCancelAbsence(args: {
  absenceId: string;
  actorId: string;
  reason: string;
}): Promise<void> {
  const { absenceId, actorId, reason } = args;

  const before = await prisma.absence.findUnique({ where: { id: absenceId } });
  if (!before) throw new AbsenceError("Abwesenheit nicht gefunden.");
  await assertNotOwnDecision(actorId, before.userId, (m) => new AbsenceError(m));
  if (before.status !== "PENDING" && before.status !== "APPROVED") {
    throw new AbsenceError("Diese Abwesenheit ist bereits nicht mehr in Kraft.");
  }
  await assertMonthsOpen(before.userId, utcToDateKey(before.startDate), utcToDateKey(before.endDate));

  // A cancelled sick spell stops crediting the holidays it covered, so those
  // holidays owe their days again (computed outside the transaction, as above).
  const recounts = before.creditedBackFromVacation
    ? await recountCreditedVacations(
        before.userId,
        [{ fromKey: utcToDateKey(before.startDate), toKey: utcToDateKey(before.endDate) }],
        await loadCreditedSickSpans(before.userId, { id: absenceId, replacement: null }),
        absenceId,
      )
    : [];

  await prisma.$transaction(async (tx) => {
    const claimed = await tx.absence.updateMany({
      where: { id: absenceId, status: before.status },
      data: {
        status: "CANCELLED",
        decidedById: actorId,
        decidedAt: new Date(),
        correctedById: actorId,
        correctedAt: new Date(),
        correctionReason: reason,
      },
    });
    if (claimed.count === 0) {
      throw new AbsenceError(
        "Die Abwesenheit wurde zwischenzeitlich geändert. Bitte die Seite neu laden.",
      );
    }
    await applyRecounts(tx, recounts, actorId, reason);
    await writeAudit(tx, {
      actorUserId: actorId,
      action: "absence.admin.cancel",
      targetType: "Absence",
      targetId: absenceId,
      oldValue: {
        for: before.userId,
        type: before.type,
        from: utcToDateKey(before.startDate),
        to: utcToDateKey(before.endDate),
        days: before.workingDaysCount,
        status: before.status,
      },
      newValue: { status: "CANCELLED", days: 0 },
      reason,
    });
  });

  // The reply and the forwarding rule are taken down.
  syncAutoReplyLater(before.userId);

  // An approved absence that has not ended: the substitute no longer has to cover.
  if (before.status === "APPROVED" && utcToDateKey(before.endDate) >= berlinDayKey(new Date())) {
    tellSubstitute("cancelled", {
      substituteUserId: before.substituteUserId,
      absentUserId: before.userId,
      fromKey: utcToDateKey(before.startDate),
      toKey: utcToDateKey(before.endDate),
      actorId,
    });
  }
}

// ── Queries ──────────────────────────────────────────────────────────────────

/**
 * The approved absences covering each day of [fromKey, toKey], for the timesheet.
 *
 * Only APPROVED rows count: a holiday that has been requested but not granted
 * is not yet time off, and crediting it would pay leave the employer has not
 * agreed to. Sick leave is recorded APPROVED, so it is always included.
 */
export async function absenceEffectsForRange(
  userId: string,
  fromKey: string,
  toKey: string,
): Promise<Map<string, AbsenceEffect>> {
  const rows = await prisma.absence.findMany({
    where: {
      userId,
      status: "APPROVED",
      startDate: { lte: dateKeyToUtc(toKey) },
      endDate: { gte: dateKeyToUtc(fromKey) },
    },
    select: {
      type: true,
      startDate: true,
      endDate: true,
      halfDayStart: true,
      halfDayEnd: true,
      hours: true,
    },
  });
  const spans: AbsenceSpan[] = rows.map((a) => ({
    kind: a.type,
    fromKey: utcToDateKey(a.startDate),
    toKey: utcToDateKey(a.endDate),
    halfDayStart: a.halfDayStart,
    halfDayEnd: a.halfDayEnd,
    hours: a.hours,
  }));
  return absenceDayMap(spans, fromKey, toKey);
}

/**
 * Every absence on file for one employee in a year, newest first, the list the
 * admin corrects from. Cancelled and rejected rows are included so a correction
 * that was already made is visible instead of looking like data loss.
 */
export async function getAbsencesForYear(userId: string, year: number) {
  const rows = await prisma.absence.findMany({
    where: {
      userId,
      startDate: { lte: dateKeyToUtc(`${year}-12-31`) },
      endDate: { gte: dateKeyToUtc(`${year}-01-01`) },
    },
    orderBy: [{ startDate: "desc" }],
    include: { substitute: { select: { id: true, name: true } } },
  });
  return withSubstituteAway(rows);
}

/** One person's absences, newest first, with the substitute (id, name) and the "substitute is away" hint. */
export async function getUserAbsences(userId: string, limit = 100) {
  const rows = await prisma.absence.findMany({
    where: { userId },
    orderBy: [{ startDate: "desc" }],
    take: limit,
    include: { substitute: { select: { id: true, name: true } } },
  });
  return withSubstituteAway(rows);
}

export async function getPendingAbsenceCount(): Promise<number> {
  return prisma.absence.count({ where: { type: { not: "SICK" }, status: "PENDING" } });
}

/** Open requests of every requestable kind (leave, Sonderurlaub, …), oldest first. */
export async function getPendingAbsenceRequests() {
  const rows = await prisma.absence.findMany({
    where: { type: { not: "SICK" }, status: "PENDING" },
    orderBy: { startDate: "asc" },
    include: {
      user: { select: { name: true, email: true } },
      substitute: { select: { id: true, name: true } },
    },
  });
  return withSubstituteAway(rows);
}

/** All approved/pending absences overlapping a range, for the team calendar. */
export async function getAbsencesInRange(fromKey: string, toKey: string) {
  return prisma.absence.findMany({
    where: {
      status: { in: ["PENDING", "APPROVED"] },
      startDate: { lte: dateKeyToUtc(toKey) },
      endDate: { gte: dateKeyToUtc(fromKey) },
    },
    include: { user: { select: { name: true } } },
    orderBy: { startDate: "asc" },
  });
}

/**
 * Certified sick spells this year that overlap an approved holiday and have not
 * yet been credited back, the §9 BUrlG review queue for the admin.
 */
export async function getSickCreditCandidates(year: number) {
  const yearStart = dateKeyToUtc(`${year}-01-01`);
  const yearEnd = dateKeyToUtc(`${year}-12-31`);
  const sicks = await prisma.absence.findMany({
    where: {
      type: "SICK",
      status: "APPROVED",
      sickNoteOnFile: true,
      creditedBackFromVacation: false,
      startDate: { lte: yearEnd },
      endDate: { gte: yearStart },
    },
    include: { user: { select: { name: true } } },
    orderBy: { startDate: "desc" },
  });
  const out: typeof sicks = [];
  for (const s of sicks) {
    const overlap = await prisma.absence.findFirst({
      where: {
        userId: s.userId,
        type: "VACATION",
        status: "APPROVED",
        startDate: { lte: s.endDate },
        endDate: { gte: s.startDate },
      },
      select: { id: true },
    });
    if (overlap) out.push(s);
  }
  return out;
}

/** Per-employee vacation/sick overview for the admin dashboard, for one year. */
export async function getStaffVacationOverview(year: number) {
  const users = await prisma.user.findMany({
    where: { active: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true, email: true },
  });
  return Promise.all(
    users.map(async (u) => ({ user: u, account: await getVacationAccount(u.id, year) })),
  );
}

// ── small utils ───────────────────────────────────────────────────────────────

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
function maxKey(a: string, b: string): string {
  return a >= b ? a : b;
}
function minKey(a: string, b: string): string {
  return a <= b ? a : b;
}
