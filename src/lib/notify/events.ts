// The personal events (#84): one function per place an action tells the person
// it is about. Each loads what it needs by id after the change has committed,
// and passes only small facts on as `params`. All of them never throw.

import { prisma } from "@/lib/db";
import { notify } from "@/lib/notify/emit";

async function guarded(task: () => Promise<void>): Promise<void> {
  try {
    await task();
  } catch (e) {
    console.error("notify: event failed", (e as { code?: string }).code ?? "");
  }
}

/** A vacation or absence request was approved or rejected. */
export function absenceDecided(absenceId: string, actorId: string): Promise<void> {
  return guarded(async () => {
    const a = await prisma.absence.findUnique({
      where: { id: absenceId },
      select: { userId: true, status: true },
    });
    if (!a || (a.status !== "APPROVED" && a.status !== "REJECTED")) return;
    await notify({ kind: "absence.decided", userId: a.userId, targetType: "Absence", targetId: absenceId, actorId });
  });
}

/** An admin cancelled, entered or corrected an absence. */
export function absenceChangedByAdmin(
  kind: "absence.cancelled" | "absence.changed_by_admin",
  absenceId: string,
  actorId: string,
  change?: "recorded" | "corrected",
): Promise<void> {
  return guarded(async () => {
    const a = await prisma.absence.findUnique({ where: { id: absenceId }, select: { userId: true } });
    if (!a) return;
    await notify({
      kind,
      userId: a.userId,
      targetType: "Absence",
      targetId: absenceId,
      actorId,
      ...(change ? { params: { change } } : {}),
    });
  });
}

/** A correction request was approved or rejected. */
export function correctionDecided(correctionId: string, actorId: string): Promise<void> {
  return guarded(async () => {
    const c = await prisma.correctionRequest.findUnique({
      where: { id: correctionId },
      select: { userId: true, status: true },
    });
    if (!c || (c.status !== "APPROVED" && c.status !== "REJECTED")) return;
    await notify({
      kind: "correction.decided",
      userId: c.userId,
      targetType: "CorrectionRequest",
      targetId: correctionId,
      actorId,
    });
  });
}

/** An admin changed, removed or backfilled time entries. One item per person. */
export function entryChangedByAdmin(args: {
  userId: string;
  actorId: string;
  change: "corrected" | "removed" | "batch" | "batch_reverted";
  fromKey: string;
  toKey?: string;
}): Promise<void> {
  return guarded(async () => {
    const toKey = args.toKey ?? args.fromKey;
    await notify({
      kind: "entry.changed_by_admin",
      userId: args.userId,
      targetType: "User",
      targetId: args.userId,
      actorId: args.actorId,
      params:
        toKey === args.fromKey
          ? { change: args.change, day: args.fromKey }
          : { change: args.change, from: args.fromKey, to: toKey },
    });
  });
}

/** An admin booked or reversed days on a leave account. */
export function leaveBooked(args: {
  userId: string;
  year: number;
  actorId: string;
  change: "book" | "reverse";
}): Promise<void> {
  return guarded(async () => {
    await notify({
      kind: "leave.booked",
      userId: args.userId,
      targetType: "User",
      targetId: args.userId,
      actorId: args.actorId,
      params: { year: args.year, change: args.change },
    });
  });
}

/** The leave of a booking being reversed: the person and year come from the booking. */
export function leaveReversed(bookingId: string, actorId: string): Promise<void> {
  return guarded(async () => {
    const b = await prisma.leaveBooking.findUnique({ where: { id: bookingId }, select: { userId: true, year: true } });
    if (b) await leaveBooked({ userId: b.userId, year: b.year, actorId, change: "reverse" });
  });
}

/** The take-your-leave notice was recorded. Mandatory: it cannot be switched off. */
export function leaveNotice(userId: string, year: number, actorId: string): Promise<void> {
  return guarded(async () => {
    await notify({
      kind: "leave.notice",
      userId,
      targetType: "User",
      targetId: userId,
      actorId,
      params: { year },
    });
  });
}

/** What happened to a substitution (see `absence.substitute` in the catalogue). */
export type SubstituteEvent = "assigned" | "changed" | "removed" | "cancelled" | "unavailable";

/**
 * A substitution (Vertretung) changed. `recipientId` is the substitute for
 * assigned, changed, removed and cancelled (`absentUserId` is the absent
 * person, whose name is looked up when the text is rendered) and the absent
 * person for unavailable. Only the event, the dates and that id travel as
 * params: never the absence type, note or sick-note flag (the substitute may be
 * covering sick leave), and the notification does not point at the absence row.
 */
export function substituteNotice(args: {
  event: SubstituteEvent;
  recipientId: string;
  absentUserId?: string;
  fromKey: string;
  toKey: string;
  actorId?: string | null;
}): Promise<void> {
  return guarded(async () => {
    await notify({
      kind: "absence.substitute",
      userId: args.recipientId,
      actorId: args.actorId ?? null,
      params: {
        event: args.event,
        from: args.fromKey,
        to: args.toKey,
        ...(args.absentUserId && args.event !== "unavailable" ? { person: args.absentUserId } : {}),
      },
    });
  });
}
