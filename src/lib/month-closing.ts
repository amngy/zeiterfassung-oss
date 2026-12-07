// Monatsabschluss (#16). Once a person's month has gone to payroll, an admin
// closes it; from then on nothing that changes that month's figures is
// accepted — time corrections, backfills, absences — for anyone, admins
// included, until the month is re-opened with a reason. Both steps are audited.
//
// Punching is not checked: only a month that has ended can be closed, and a
// punch always lands in the running month.

import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { berlinDayKey } from "@/lib/time";
import { formatMonth } from "@/lib/time/format";

type Db = PrismaClient | Prisma.TransactionClient;

export class MonthClosingError extends Error {}

const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;

/** "YYYY-MM" → the first of that month as the @db.Date value Prisma stores. */
const monthDate = (monthKey: string) => new Date(`${monthKey}-01T00:00:00Z`);

/** "YYYY-MM" keys of every month the inclusive day range touches. */
export function monthKeysBetween(fromKey: string, toKey: string): string[] {
  const out: string[] = [];
  let [y, m] = fromKey.slice(0, 7).split("-").map(Number) as [number, number];
  const last = toKey.slice(0, 7);
  for (let key = fromKey.slice(0, 7); key <= last; ) {
    out.push(key);
    m += 1;
    if (m > 12) [y, m] = [y + 1, 1];
    key = `${y}-${String(m).padStart(2, "0")}`;
  }
  return out;
}

/**
 * Why a change touching `from`–`to` must be refused for this person, or null.
 * Day keys are inclusive; a Date `to` is an entry's (exclusive) end, so an end
 * at midnight does not reach into the next month. Callers throw the message as
 * their own error type, so their forms show it like any other refusal.
 */
export async function closedMonthMessage(
  db: Db,
  userId: string,
  from: string | Date,
  to: string | Date | null,
): Promise<string | null> {
  const fromKey = typeof from === "string" ? from : berlinDayKey(from);
  const lastKey = to === null ? fromKey : typeof to === "string" ? to : berlinDayKey(new Date(to.getTime() - 1));
  const toKey = lastKey < fromKey ? fromKey : lastKey;
  const hit = await db.monthClosing.findFirst({
    where: { userId, month: { in: monthKeysBetween(fromKey, toKey).map(monthDate) } },
    orderBy: { month: "asc" },
    select: { month: true },
  });
  if (!hit) return null;
  return `${formatMonth(hit.month.toISOString().slice(0, 10))} ist abgeschlossen. Änderungen sind erst möglich, wenn die Verwaltung den Monat wieder öffnet.`;
}

/**
 * Why a change that takes effect from `fromKey` ON (a rule version, a work
 * schedule) must be refused, or null: it would re-rate every month from that
 * day, so none of them may be closed — for `userId`, or for anyone when the
 * change applies to everybody.
 */
export async function closedMonthSinceMessage(
  db: Db,
  fromKey: string,
  userId?: string,
): Promise<string | null> {
  const hit = await db.monthClosing.findFirst({
    where: { ...(userId ? { userId } : {}), month: { gte: monthDate(fromKey.slice(0, 7)) } },
    orderBy: { month: "asc" },
    select: { month: true },
  });
  return hit ? closedForMessage(hit.month, !userId) : null;
}

/** The same for a change to particular days that applies to everybody (holidays). */
export async function closedMonthOnDaysMessage(db: Db, dayKeys: string[]): Promise<string | null> {
  const months = [...new Set(dayKeys.map((k) => k.slice(0, 7)))].map(monthDate);
  if (months.length === 0) return null;
  const hit = await db.monthClosing.findFirst({
    where: { month: { in: months } },
    orderBy: { month: "asc" },
    select: { month: true },
  });
  return hit ? closedForMessage(hit.month, true) : null;
}

function closedForMessage(month: Date, anyone: boolean): string {
  const label = formatMonth(month.toISOString().slice(0, 10));
  return anyone
    ? `${label} ist für mindestens eine Person abgeschlossen. Die Änderung ist erst möglich, wenn die Verwaltung den Monat wieder öffnet.`
    : `${label} ist abgeschlossen. Änderungen sind erst möglich, wenn die Verwaltung den Monat wieder öffnet.`;
}

/**
 * Close `monthKey` for the given people, or for every active person when
 * `userIds` is null. Already closed months are left as they are. Returns how
 * many were closed now.
 */
export async function closeMonth(args: {
  monthKey: string;
  userIds: string[] | null;
  actorId: string;
  asOf?: Date;
}): Promise<number> {
  const { monthKey, actorId } = args;
  if (!MONTH_KEY.test(monthKey)) throw new MonthClosingError("Ungültiger Monat.");
  if (monthKey >= berlinDayKey(args.asOf ?? new Date()).slice(0, 7)) {
    throw new MonthClosingError("Nur abgelaufene Monate können abgeschlossen werden.");
  }
  const month = monthDate(monthKey);
  const users = await prisma.user.findMany({
    where: args.userIds ? { id: { in: args.userIds } } : { active: true },
    select: { id: true, monthClosings: { where: { month }, select: { id: true } } },
  });
  const open = users.filter((u) => u.monthClosings.length === 0).map((u) => u.id);
  if (open.length === 0) return 0;

  return prisma.$transaction(async (tx) => {
    const { count } = await tx.monthClosing.createMany({
      data: open.map((userId) => ({ userId, month, closedById: actorId })),
      skipDuplicates: true,
    });
    for (const userId of open) {
      await writeAudit(tx, {
        actorUserId: actorId,
        action: "month.close",
        targetType: "User",
        targetId: userId,
        newValue: { month: monthKey },
      });
    }
    return count;
  });
}

/** Re-open a person's closed month. The reason is mandatory and audited. */
export async function reopenMonth(args: {
  userId: string;
  monthKey: string;
  actorId: string;
  reason: string;
}): Promise<void> {
  const { userId, monthKey, actorId } = args;
  const reason = args.reason.trim();
  if (!MONTH_KEY.test(monthKey)) throw new MonthClosingError("Ungültiger Monat.");
  if (reason.length < 3) throw new MonthClosingError("Bitte einen nachvollziehbaren Grund angeben (mind. 3 Zeichen).");
  if (reason.length > 500) throw new MonthClosingError("Höchstens 500 Zeichen.");

  await prisma.$transaction(async (tx) => {
    const row = await tx.monthClosing.findUnique({
      where: { userId_month: { userId, month: monthDate(monthKey) } },
    });
    if (!row) throw new MonthClosingError("Dieser Monat ist nicht abgeschlossen.");
    await tx.monthClosing.delete({ where: { id: row.id } });
    await writeAudit(tx, {
      actorUserId: actorId,
      action: "month.reopen",
      targetType: "User",
      targetId: userId,
      oldValue: { month: monthKey, closedAt: row.closedAt.toISOString(), closedById: row.closedById },
      reason,
    });
  });
}

/** The closing of one person's month, with who closed it, or null when open. */
export async function getMonthClosing(
  userId: string,
  monthKey: string,
): Promise<{ closedAt: Date; closedBy: string | null } | null> {
  const row = await prisma.monthClosing.findUnique({
    where: { userId_month: { userId, month: monthDate(monthKey) } },
    select: { closedAt: true, closedById: true },
  });
  if (!row) return null;
  const by = row.closedById
    ? await prisma.user.findUnique({ where: { id: row.closedById }, select: { name: true } })
    : null;
  return { closedAt: row.closedAt, closedBy: by?.name ?? null };
}
