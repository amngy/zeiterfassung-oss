import { createHash } from "node:crypto";
import { Prisma, type ClockChannel, type ClockEventKind } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { RESOLVE_OPEN_AFTER_MS } from "@/lib/corrections";
import { afterResponse } from "@/lib/notify/after";

// ── Punches: clock in/out, break start/end ──────────────────────────────────
//
// Tamper evidence: a TimeEntry is "logged" once it is CLOSED. Clocking out
// (setting `end` from null → now) COMPLETES an in-progress record; it does not
// alter a logged time. Changing a closed start/end goes through the
// correction/approval model and is versioned and audited. An end time is never
// guessed or auto-filled.
//
// Every successful punch also writes one ClockEvent in the same transaction
// (channel and a coarse device label). The entry cannot carry that itself: its
// start and end are two punches that may come from two devices.
//
// Integrity guards:
//  - At most one open ACTIVE entry per (user, type), enforced by a DB partial
//    unique index (migration 20260616120000_one_open_entry_per_type). Racing
//    double clock-ins cannot create two open shifts; the unique violation
//    surfaces as a friendly "already clocked in" message.
//  - Clock-out / end-break use updateMany(..., end: null), so the write only
//    flips null→now and never overwrites an end another request already set.
//  - EVERY punch runs inside `withClockLock`, a per-user transaction-level
//    advisory lock. The two guards above protect a SINGLE row each, not the
//    invariant across two rows: "a BREAK only exists inside an open WORK
//    session". Without the lock:
//
//        startBreak: sees an open WORK  ─┐
//        clockOut:   sees no open BREAK ─┤ both checks pass
//        clockOut:   closes the WORK    ─┤
//        startBreak: inserts the BREAK  ─┘
//
//    The employee would be clocked OUT and permanently "on a break". With the
//    lock, whichever action arrives second sees the first one's result and
//    returns its normal message.

export interface ClockResult {
  ok: boolean;
  error?: string;
}

/** How a punch arrived. The server clock, never the client's, sets the time. */
export interface PunchContext {
  channel: ClockChannel;
  deviceLabel: string | null;
  /** The on-site terminal: its QR code was scanned (QR) or it took a PIN (KIOSK). */
  terminalId?: string | null;
}

const ok: ClockResult = { ok: true };
const fail = (error: string): ClockResult => ({ ok: false, error });

function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

/**
 * Namespace for the two-integer form of pg_advisory_xact_lock. Postgres keeps
 * that form in a different key space from the single-bigint form used by the
 * admin guard in @/lib/users, so the two locks can never collide.
 */
const CLOCK_LOCK_NAMESPACE = 20260730;

/**
 * Map a cuid to the signed 32-bit key the advisory lock takes. A hash collision
 * only means two unrelated employees briefly serialise against each other, it
 * can never produce a wrong result.
 */
function userLockKey(userId: string): number {
  return createHash("sha256").update(userId).digest().readInt32BE(0);
}

/** Take this user's clock lock inside `tx`. Anonymisation takes it as well. */
export async function lockClock(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(${CLOCK_LOCK_NAMESPACE}::int, ${userLockKey(userId)}::int)
  `;
}

/**
 * Run `body` in a transaction that holds this user's clock lock. The lock is
 * released by Postgres at COMMIT/ROLLBACK, so there is no release path to miss.
 *
 * The account is re-checked under the lock: the caller's session check ran
 * before it, and anonymisation takes the same lock, so a punch that was already
 * in flight can neither land after the account was closed nor write a device
 * label behind the anonymisation that just cleared them.
 */
function withClockLock(
  userId: string,
  body: (tx: Prisma.TransactionClient) => Promise<ClockResult>,
): Promise<ClockResult> {
  return prisma.$transaction(async (tx) => {
    await lockClock(tx, userId);
    const user = await tx.user.findUnique({ where: { id: userId }, select: { active: true } });
    if (!user?.active) return fail("Ihr Konto ist nicht aktiv.");
    return body(tx);
  });
}

function recordEvent(
  tx: Prisma.TransactionClient,
  args: { userId: string; kind: ClockEventKind; at: Date; timeEntryId: string; ctx: PunchContext },
): Promise<unknown> {
  return tx.clockEvent.create({
    data: {
      userId: args.userId,
      kind: args.kind,
      at: args.at,
      channel: args.ctx.channel,
      deviceLabel: args.ctx.deviceLabel,
      terminalId: args.ctx.terminalId ?? null,
      timeEntryId: args.timeEntryId,
    },
  });
}

const STALE_MESSAGE =
  "Der offene Eintrag läuft seit über 16 Stunden (vermutlich vergessenes Ausstempeln). " +
  "Bitte das tatsächliche Ende über „Offenen Eintrag abschließen“ nachtragen.";

/**
 * Complete the user's open entry of `type` at `at`. Returns the entry id, null
 * when there is none, or "stale" when it has run past the 16-hour limit: punching
 * then would book days of phantom time, so the real end must be stated instead.
 * Only ever fills a null end (see the guards above).
 */
async function closeOpen(
  tx: Prisma.TransactionClient,
  userId: string,
  type: "WORK" | "BREAK",
  at: Date,
): Promise<string | null | "stale"> {
  const open = await tx.timeEntry.findFirst({
    where: { userId, status: "ACTIVE", type, end: null },
    select: { id: true, start: true },
  });
  if (!open) return null;
  if (at.getTime() - open.start.getTime() > RESOLVE_OPEN_AFTER_MS) return "stale";
  // The full predicate again, not just the id: an admin may supersede the row
  // between the read and this write (those paths do not take the clock lock),
  // and the UPDATE re-evaluates its WHERE after waiting for that row lock.
  const res = await tx.timeEntry.updateMany({
    where: { id: open.id, userId, status: "ACTIVE", type, end: null },
    data: { end: at },
  });
  return res.count === 1 ? open.id : null;
}

/** Begin a work session. The DB unique index refuses a second open WORK. */
async function clockInNow(userId: string, ctx: PunchContext): Promise<ClockResult> {
  try {
    return await withClockLock(userId, async (tx) => {
      const at = new Date();
      const entry = await tx.timeEntry.create({
        data: { userId, type: "WORK", start: at, source: "CLOCK", createdById: userId },
        select: { id: true },
      });
      await recordEvent(tx, { userId, kind: "CLOCK_IN", at, timeEntryId: entry.id, ctx });
      return ok;
    });
  } catch (e) {
    if (isUniqueViolation(e)) return fail("Sie sind bereits eingestempelt.");
    throw e;
  }
}

/** End the current work session. Requires no break to be running. */
function clockOutNow(userId: string, ctx: PunchContext): Promise<ClockResult> {
  return withClockLock(userId, async (tx) => {
    const openBreak = await tx.timeEntry.findFirst({
      where: { userId, status: "ACTIVE", type: "BREAK", end: null },
      select: { id: true },
    });
    if (openBreak) return fail("Bitte zuerst die Pause beenden.");

    const at = new Date();
    const entryId = await closeOpen(tx, userId, "WORK", at);
    if (!entryId) return fail("Sie sind nicht eingestempelt.");
    if (entryId === "stale") return fail(STALE_MESSAGE);
    await recordEvent(tx, { userId, kind: "CLOCK_OUT", at, timeEntryId: entryId, ctx });
    return ok;
  });
}

/** Start a break within the current work session. */
async function startBreakNow(userId: string, ctx: PunchContext): Promise<ClockResult> {
  try {
    return await withClockLock(userId, async (tx) => {
      const openWork = await tx.timeEntry.findFirst({
        where: { userId, status: "ACTIVE", type: "WORK", end: null },
        select: { id: true },
      });
      if (!openWork) {
        return fail("Sie müssen eingestempelt sein, um eine Pause zu starten.");
      }

      const at = new Date();
      const entry = await tx.timeEntry.create({
        data: { userId, type: "BREAK", start: at, source: "CLOCK", createdById: userId },
        select: { id: true },
      });
      await recordEvent(tx, { userId, kind: "BREAK_START", at, timeEntryId: entry.id, ctx });
      return ok;
    });
  } catch (e) {
    if (isUniqueViolation(e)) return fail("Es läuft bereits eine Pause.");
    throw e;
  }
}

/** End the current break. */
function endBreakNow(userId: string, ctx: PunchContext): Promise<ClockResult> {
  return withClockLock(userId, async (tx) => {
    const at = new Date();
    const entryId = await closeOpen(tx, userId, "BREAK", at);
    if (!entryId) return fail("Es läuft keine Pause.");
    if (entryId === "stale") return fail(STALE_MESSAGE);
    await recordEvent(tx, { userId, kind: "BREAK_END", at, timeEntryId: entryId, ctx });
    return ok;
  });
}

/**
 * A punch that went through tells the admins who opted in (#84), after the
 * response and so after the commit. The notification never affects the punch.
 */
function announced(
  event: ClockEventKind,
  punch: (userId: string, ctx: PunchContext) => Promise<ClockResult>,
): (userId: string, ctx: PunchContext) => Promise<ClockResult> {
  return async (userId, ctx) => {
    const result = await punch(userId, ctx);
    if (result.ok) afterResponse(async () => (await import("@/lib/notify/emit")).notifyPunch(userId, event));
    return result;
  };
}

export const clockIn = announced("CLOCK_IN", clockInNow);
export const clockOut = announced("CLOCK_OUT", clockOutNow);
export const startBreak = announced("BREAK_START", startBreakNow);
export const endBreak = announced("BREAK_END", endBreakNow);

/**
 * Channel, terminal and device label → "QR-Code · Eingang · iPhone · Safari",
 * for display.
 */
export function describePunch(e: {
  channel: ClockChannel;
  deviceLabel: string | null;
  terminal?: { label: string } | null;
}): string {
  const channel: Record<ClockChannel, string> = {
    WEB: "Browser",
    KIOSK: "Terminal",
    NFC: "NFC-Tag",
    QR: "QR-Code",
  };
  return [channel[e.channel], e.terminal?.label, e.deviceLabel].filter(Boolean).join(" · ");
}
