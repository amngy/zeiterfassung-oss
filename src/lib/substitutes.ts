// Substitute (Vertretung) data layer: who can cover, whether a choice is valid
// and required, the "substitute is away themselves" hint, the default
// substitute of an employee, and what happens to substitutions when the
// substitute is deactivated or anonymised.
//
// The rules themselves are pure and live in @/lib/substitute-rules. A
// substitute is only ever a person from the same installation; nothing here
// stores or returns the absence TYPE next to a substitute (the substitute may
// be covering sick leave, which is health data).

import type { Prisma } from "@/generated/prisma/client";
import { AbsenceError } from "@/lib/absence-error";
import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { syncAutoReplyLater } from "@/lib/autoreply/trigger";
import { afterResponse } from "@/lib/notify/after";
import { substituteNotice } from "@/lib/notify/events";
import { getAppSettings } from "@/lib/settings";
import {
  substituteError,
  substituteMode,
  type SubstituteMode,
} from "@/lib/substitute-rules";
import { berlinDayKey } from "@/lib/time";
import type { AbsenceKind } from "@/lib/time/types";

type Db = typeof prisma | Prisma.TransactionClient;

function dayToUtc(dayKey: string): Date {
  return new Date(`${dayKey}T00:00:00.000Z`);
}
function utcToDay(date: Date): string {
  return berlinDayKey(date, "UTC");
}

/** A person who can be picked as substitute. */
export interface SubstituteOption {
  id: string;
  name: string;
}

/**
 * The picker list: every active, not anonymised colleague except
 * `forUserId`, ordered by name. Id and name only.
 */
export async function eligibleSubstitutes(forUserId: string, db: Db = prisma): Promise<SubstituteOption[]> {
  return db.user.findMany({
    where: { active: true, anonymizedAt: null, id: { not: forUserId } },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: { id: true, name: true },
  });
}

/** The mode (required, optional, off) the form and the server apply to `type` for this person. */
export async function substituteModeFor(userId: string, type: AbsenceKind): Promise<SubstituteMode> {
  const [settings, count] = await Promise.all([
    getAppSettings(),
    prisma.user.count({ where: { active: true, anonymizedAt: null, id: { not: userId } } }),
  ]);
  return substituteMode(settings.substitutePolicy, type, count);
}

/**
 * Throws an AbsenceError (German message) unless `substituteUserId` is
 * acceptable for `absentUserId` under `mode`: it must exist, be active, not be
 * anonymised and not be the absent person; and it must be given when the mode
 * is "required". Nobody chosen (null/undefined) is fine in every other mode.
 */
export async function assertSubstitute(args: {
  mode: SubstituteMode;
  absentUserId: string;
  substituteUserId: string | null | undefined;
}): Promise<void> {
  const { mode, absentUserId, substituteUserId } = args;
  const row = substituteUserId
    ? await prisma.user.findUnique({
        where: { id: substituteUserId },
        select: { id: true, active: true, anonymizedAt: true },
      })
    : null;
  const message = substituteError({
    mode,
    absentUserId,
    substituteUserId,
    candidate: row ? { id: row.id, active: row.active, anonymized: !!row.anonymizedAt } : null,
  });
  if (message) throw new AbsenceError(message);
}

/**
 * The employee's standard substitute, but only while that person is still
 * eligible (active, not anonymised, not themselves). Null otherwise.
 */
export async function defaultSubstituteOf(userId: string): Promise<string | null> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      defaultSubstitute: { select: { id: true, active: true, anonymizedAt: true } },
    },
  });
  const d = u?.defaultSubstitute;
  return d && d.active && !d.anonymizedAt && d.id !== userId ? d.id : null;
}

/**
 * The substitute to store for a new entry that was not asked for explicitly
 * (sick leave, admin entries): `explicit` when given (validated), otherwise the
 * employee's standard substitute if still eligible. Null when the feature is
 * switched off. Never required.
 */
export async function substituteForNewEntry(args: {
  userId: string;
  type: AbsenceKind;
  explicit?: string | null;
}): Promise<string | null> {
  const mode = await substituteModeFor(args.userId, args.type);
  if (mode === "off") return null;
  if (args.explicit) {
    await assertSubstitute({ mode: "optional", absentUserId: args.userId, substituteUserId: args.explicit });
    return args.explicit;
  }
  // An explicit empty choice (null) means "nobody"; only "not given" falls back.
  if (args.explicit === null) return null;
  return defaultSubstituteOf(args.userId);
}

/**
 * Whether the substitute has an approved or pending absence of their own
 * overlapping [fromKey, toKey]. A hint for the form and the approver, never a
 * reason to refuse. `excludeAbsenceId` leaves out the absence being covered.
 */
export async function substituteAway(
  substituteUserId: string | null | undefined,
  fromKey: string,
  toKey: string,
  excludeAbsenceId?: string,
): Promise<boolean> {
  if (!substituteUserId) return false;
  const hit = await prisma.absence.findFirst({
    where: {
      userId: substituteUserId,
      status: { in: ["PENDING", "APPROVED"] },
      startDate: { lte: dayToUtc(toKey) },
      endDate: { gte: dayToUtc(fromKey) },
      ...(excludeAbsenceId ? { id: { not: excludeAbsenceId } } : {}),
    },
    select: { id: true },
  });
  return !!hit;
}

/** The substitute of an absence as the UI shows it. */
export interface SubstituteView {
  id: string;
  name: string;
}

/**
 * Adds `substituteAway` to rows that carry a substitute and their dates, for
 * lists (pending requests, upcoming absences). Rows without a substitute, or
 * that have already ended, get false.
 */
export async function withSubstituteAway<T extends { id: string; substituteUserId: string | null; startDate: Date; endDate: Date }>(
  rows: T[],
): Promise<(T & { substituteAway: boolean })[]> {
  const today = berlinDayKey(new Date());
  return Promise.all(
    rows.map(async (r) => ({
      ...r,
      substituteAway:
        r.substituteUserId && utcToDay(r.endDate) >= today
          ? await substituteAway(r.substituteUserId, utcToDay(r.startDate), utcToDay(r.endDate), r.id)
          : false,
    })),
  );
}

/** An absence a person covers: dates and the absent person's name only, never the type. */
export interface CoveredAbsence {
  absenceId: string;
  absentUserId: string;
  absentName: string;
  fromKey: string;
  toKey: string;
}

/**
 * Current and upcoming APPROVED absences this person covers, soonest first,
 * for a "Meine Vertretungen" list. Deliberately selects no type, note or
 * sick-note field: the substitute may be covering sick leave.
 */
export async function getCoveredAbsences(substituteUserId: string): Promise<CoveredAbsence[]> {
  const rows = await prisma.absence.findMany({
    where: {
      substituteUserId,
      status: "APPROVED",
      endDate: { gte: dayToUtc(berlinDayKey(new Date())) },
      user: { active: true, anonymizedAt: null },
    },
    orderBy: [{ startDate: "asc" }, { id: "asc" }],
    select: { id: true, startDate: true, endDate: true, user: { select: { id: true, name: true } } },
  });
  return rows.map((r) => ({
    absenceId: r.id,
    absentUserId: r.user.id,
    absentName: r.user.name,
    fromKey: utcToDay(r.startDate),
    toKey: utcToDay(r.endDate),
  }));
}

/**
 * Save (or clear, with null) the employee's standard substitute, used to
 * pre-fill requests and for sick leave. Validated like any substitute. Audited.
 */
export async function setDefaultSubstitute(args: {
  userId: string;
  substituteUserId: string | null;
  actorId?: string;
}): Promise<void> {
  const { userId, substituteUserId } = args;
  const mode = (await getAppSettings()).substitutePolicy.vacation === "off" ? "off" : "optional";
  await assertSubstitute({ mode, absentUserId: userId, substituteUserId });
  const before = await prisma.user.findUnique({ where: { id: userId }, select: { defaultSubstituteId: true } });
  if (!before) throw new AbsenceError("Konto nicht gefunden.");
  if (before.defaultSubstituteId === substituteUserId) return;
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { defaultSubstituteId: substituteUserId } });
    await writeAudit(tx, {
      actorUserId: args.actorId ?? userId,
      action: "user.substitute.default",
      targetType: "User",
      targetId: userId,
      oldValue: { substituteUserId: before.defaultSubstituteId },
      newValue: { substituteUserId },
    });
  });
}

/** An absence that lost its substitute because the substitute left. */
export interface ReleasedSubstitution {
  absenceId: string;
  absentUserId: string;
  fromKey: string;
  toKey: string;
  /** Not ended yet: the absent person is told. */
  ongoing: boolean;
}

/**
 * Called inside the transaction that deactivates or anonymises `userId`: takes
 * them out of every substitution that has not ended (all of them when
 * `includeEnded`, used for anonymisation) and out of every standard
 * substitute. Each cleared absence is audited. Returns the cleared absences;
 * pass them to `notifySubstituteUnavailable` once the transaction has
 * committed.
 */
export async function releaseSubstitute(
  tx: Prisma.TransactionClient,
  args: { userId: string; actorId: string; includeEnded: boolean },
): Promise<ReleasedSubstitution[]> {
  const todayKey = berlinDayKey(new Date());
  const rows = await tx.absence.findMany({
    where: {
      substituteUserId: args.userId,
      ...(args.includeEnded ? {} : { endDate: { gte: dayToUtc(todayKey) } }),
    },
    select: { id: true, userId: true, startDate: true, endDate: true, status: true },
  });
  const released: ReleasedSubstitution[] = [];
  for (const r of rows) {
    // No substitute, so nothing to forward to either.
    await tx.absence.update({ where: { id: r.id }, data: { substituteUserId: null, forwardMail: false } });
    await writeAudit(tx, {
      actorUserId: args.actorId,
      action: "absence.substitute.change",
      targetType: "Absence",
      targetId: r.id,
      oldValue: { substituteUserId: args.userId },
      newValue: { substituteUserId: null },
      reason: "Vertretung nicht mehr verfügbar",
    });
    const toKey = utcToDay(r.endDate);
    released.push({
      absenceId: r.id,
      absentUserId: r.userId,
      fromKey: utcToDay(r.startDate),
      toKey,
      ongoing: toKey >= todayKey && (r.status === "PENDING" || r.status === "APPROVED"),
    });
  }
  await tx.user.updateMany({ where: { defaultSubstituteId: args.userId }, data: { defaultSubstituteId: null } });
  return released;
}

/**
 * After the commit: tell each absent employee whose substitute left (and whose
 * absence has not ended) to pick a new one. Safe to call outside a request
 * (then nobody is told).
 */
export function notifySubstituteUnavailable(released: ReleasedSubstitution[], actorId: string): void {
  for (const r of released) {
    if (!r.ongoing) continue;
    // The reply loses the name, and the forwarding rule goes.
    syncAutoReplyLater(r.absentUserId);
    afterResponse(() =>
      substituteNotice({
        event: "unavailable",
        recipientId: r.absentUserId,
        fromKey: r.fromKey,
        toKey: r.toKey,
        actorId,
      }),
    );
  }
}
