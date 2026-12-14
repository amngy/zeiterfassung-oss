// The database side of the plan (#93): loads an employee's approved absences and
// builds the working-day predicate from their schedules and the holidays of
// their region, with the same functions leave counting uses (so a holiday or a
// day the person never works is a day off here exactly as it is for leave).

import { prisma } from "@/lib/db";
import { loadSchedules } from "@/lib/absences";
import { holidayMapForRange, resolveRegion } from "@/lib/holidays";
import { planAutoReply, type PlanAbsence, type PlannedBlock } from "@/lib/autoreply/plan";
import type { AutoReplyPolicy } from "@/lib/autoreply/policy";
import { getAppSettings } from "@/lib/settings";
import { addDaysToKey, berlinDayKey, vacationDayFraction, weekdayOfKey } from "@/lib/time";
import type { AbsenceKind } from "@/lib/time/types";

/** Longest span (days) the holiday map is loaded for; absences far beyond it are not planned anyway. */
const MAX_SPAN_DAYS = 900;

function utcToKey(date: Date): string {
  return berlinDayKey(date, "UTC");
}

/** Approved absences of the kinds that matter, ending today or later. */
export async function loadPlanAbsences(userId: string, todayKey: string, types: readonly AbsenceKind[]): Promise<PlanAbsence[]> {
  const rows = await prisma.absence.findMany({
    where: {
      userId,
      status: "APPROVED",
      type: { in: [...types] },
      hours: null,
      // Yesterday's end can still be a running reply (it ends at the next working day).
      endDate: { gte: new Date(`${addDaysToKey(todayKey, -10)}T00:00:00.000Z`) },
    },
    orderBy: [{ startDate: "asc" }, { id: "asc" }],
    select: {
      id: true,
      type: true,
      status: true,
      startDate: true,
      endDate: true,
      halfDayStart: true,
      halfDayEnd: true,
      hours: true,
      substituteUserId: true,
      forwardMail: true,
    },
  });
  return rows.map((r) => ({
    id: r.id,
    type: r.type as AbsenceKind,
    status: r.status,
    fromKey: utcToKey(r.startDate),
    toKey: utcToKey(r.endDate),
    halfDayStart: r.halfDayStart,
    halfDayEnd: r.halfDayEnd,
    hours: r.hours,
    substituteUserId: r.substituteUserId,
    forwardMail: r.forwardMail,
  }));
}

/**
 * A "does this person work on this day" predicate for [fromKey, toKey]: the
 * contracted hours of the schedule in effect, minus holidays of their region.
 * A person without any schedule works Monday to Friday.
 */
export async function workingDayPredicate(userId: string, fromKey: string, toKey: string): Promise<(dayKey: string) => boolean> {
  const [settings, user, schedules] = await Promise.all([
    getAppSettings(),
    prisma.user.findUnique({ where: { id: userId }, select: { bundesland: true } }),
    loadSchedules(userId),
  ]);
  const region = resolveRegion(user?.bundesland, settings);
  const holidays = await holidayMapForRange(region, fromKey, toKey);
  if (schedules.length === 0) {
    return (k) => {
      const wd = weekdayOfKey(k);
      return wd !== "sat" && wd !== "sun" && holidays.get(k) !== "FULL";
    };
  }
  return (k) => vacationDayFraction(schedules, k, holidays) > 0;
}

export interface PlanForUser {
  block: PlannedBlock | null;
  /** The next working day after `dayKey` for this person; for reminders. */
  isWorkingDay: (dayKey: string) => boolean;
}

/** The block the mailbox of `userId` should show at `now`, or null. */
export async function planForUser(
  userId: string,
  now: Date,
  policy: Pick<AutoReplyPolicy, "types" | "vacationWording" | "lookAheadDays">,
): Promise<PlanForUser> {
  const todayKey = berlinDayKey(now);
  const absences = await loadPlanAbsences(userId, todayKey, policy.types);
  const last = absences.reduce((m, a) => (a.toKey > m ? a.toKey : m), todayKey);
  const fromKey = addDaysToKey(todayKey, -10);
  const span = Math.min(MAX_SPAN_DAYS, Math.max(0, Math.round((Date.parse(`${last}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / 86_400_000)) + 70);
  const isWorkingDay = await workingDayPredicate(userId, fromKey, addDaysToKey(fromKey, span));
  const block = planAutoReply(absences, {
    now,
    types: policy.types,
    vacationWording: policy.vacationWording,
    lookAheadDays: policy.lookAheadDays,
    isWorkingDay,
  });
  return { block, isWorkingDay };
}
