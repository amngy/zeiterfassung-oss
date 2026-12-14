// Admin user-management data layer. Creating accounts, editing the
// identity / region / status flags, setting effective-dated work schedules,
// resetting passwords and (de)activating accounts. Every mutation is written to
// the append-only audit trail; password values are NEVER logged.
//
// Accounts are deactivated, never hard-deleted (retention duties), see the
// DSGVO layer (@/lib/dsgvo) for anonymisation after the retention period.

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { hashPassword, verifyPassword } from "@/lib/password";
import { UNUSABLE_PASSWORD_HASH, hasUsablePassword } from "@/lib/account-token-format";
import { autoBreakExemptToday, getAutoBreakExemptions, setAutoBreakExemption } from "@/lib/settings";
import { recountApprovedVacations } from "@/lib/absences";
import { notifySubstituteUnavailable, releaseSubstitute, type ReleasedSubstitution } from "@/lib/substitutes";
import { releaseAutoReply, syncAutoReplyLater } from "@/lib/autoreply/trigger";
import { closedMonthSinceMessage, MonthClosingError } from "@/lib/month-closing";
import { PERSONNEL_NUMBER, PERSONNEL_NUMBER_MESSAGE } from "@/lib/exports/payroll/validate";
import { berlinDayKey, versionOn, weeklyTargetHours, type Versioned, type WeekdayHours } from "@/lib/time";

/** Thrown for expected, user-facing guard violations (turned into messages). */
export class UserError extends Error {}

function dateKeyToUtc(dayKey: string): Date {
  return new Date(`${dayKey}T00:00:00.000Z`);
}
function utcToKey(date: Date | null): string {
  return date ? berlinDayKey(date, "UTC") : "";
}

function scheduleToHours(s: {
  hoursMon: number; hoursTue: number; hoursWed: number; hoursThu: number;
  hoursFri: number; hoursSat: number; hoursSun: number;
}): WeekdayHours {
  return {
    mon: s.hoursMon, tue: s.hoursTue, wed: s.hoursWed, thu: s.hoursThu,
    fri: s.hoursFri, sat: s.hoursSat, sun: s.hoursSun,
  };
}

/**
 * The Personalnummer as stored: trimmed, null when blank. Anything outside
 * 1–20 letters/digits is refused here as well as in the form schema, because it
 * is written into delimiter-separated payroll files (and the database has a
 * CHECK for the same rule).
 */
function cleanPersonnelNumber(raw: string | undefined): string | null {
  const value = (raw ?? "").trim();
  if (value === "") return null;
  if (!PERSONNEL_NUMBER.test(value)) throw new UserError(PERSONNEL_NUMBER_MESSAGE);
  return value;
}

/** Refuse a Personalnummer another account already has. */
async function assertPersonnelNumberFree(
  tx: Prisma.TransactionClient,
  personnelNumber: string | null,
  exceptUserId?: string,
): Promise<void> {
  if (personnelNumber === null) return;
  const other = await tx.user.findFirst({
    where: { personnelNumber, ...(exceptUserId ? { id: { not: exceptUserId } } : {}) },
    select: { id: true },
  });
  if (other) throw new UserError("Diese Personalnummer wird bereits verwendet.");
}

// ── Queries ──────────────────────────────────────────────────────────────────

export interface UserListRow {
  id: string;
  name: string;
  email: string;
  role: "EMPLOYEE" | "ADMIN";
  active: boolean;
  isMinijob: boolean;
  exemptFromTimeRecording: boolean;
  exemptFromAutoBreak: boolean;
  bundesland: string | null;
  personnelNumber: string | null;
  /** Sum of the currently-effective schedule's weekday hours. */
  weeklyHours: number;
  vacationDaysPerYear: number;
}

/** All accounts with their current weekly target, for the admin list. */
export async function listUsersWithDetails(): Promise<UserListRow[]> {
  const todayKey = berlinDayKey(new Date());
  const users = await prisma.user.findMany({
    orderBy: [{ active: "desc" }, { name: "asc" }],
    select: {
      id: true, name: true, email: true, role: true, active: true,
      isMinijob: true, exemptFromTimeRecording: true,
      bundesland: true,
      personnelNumber: true,
      vacationDaysPerYear: true,
      schedules: { orderBy: { effectiveFrom: "asc" } },
    },
  });
  const exempt = await autoBreakExemptToday(users.map((u) => u.id));
  return users.map((u) => {
    // The schedule in effect today: greatest effectiveFrom that is ≤ today.
    const effective = [...u.schedules]
      .reverse()
      .find((s) => utcToKey(s.effectiveFrom) <= todayKey) ?? u.schedules.at(-1);
    return {
      id: u.id, name: u.name, email: u.email, role: u.role, active: u.active,
      isMinijob: u.isMinijob, exemptFromTimeRecording: u.exemptFromTimeRecording,
      exemptFromAutoBreak: exempt.has(u.id),
      bundesland: u.bundesland,
      personnelNumber: u.personnelNumber,
      weeklyHours: effective ? weeklyTargetHours(scheduleToHours(effective)) : 0,
      vacationDaysPerYear: u.vacationDaysPerYear,
    };
  });
}

export interface UserDetail {
  id: string;
  name: string;
  email: string;
  role: "EMPLOYEE" | "ADMIN";
  active: boolean;
  bundesland: string;
  birthDate: string;
  employmentStart: string;
  employmentEnd: string;
  isMinijob: boolean;
  exemptFromTimeRecording: boolean;
  /** Payroll export (#20): "" when none is set. */
  personnelNumber: string;
  paidHourly: boolean;
  excludeFromPayrollExport: boolean;
  /** Exempt from the automatic break today. */
  exemptFromAutoBreak: boolean;
  /** Every change of the exemption, oldest first. */
  autoBreakExemptions: Versioned<boolean>[];
  /** Contractual leave at a 5-day week. */
  vacationDaysPerYear: number;
  isSchwerbehindert: boolean;
  schwerbehindertFrom: string;
  schwerbehindertTo: string;
  anonymizedAt: Date | null;
  twoFactorEnabled: boolean;
  /** The account can sign in with a password (false while an invitation is pending). */
  hasPassword: boolean;
  /** A terminal PIN is set (#11); when PIN punching is blocked after wrong PINs. */
  kioskPinSet: boolean;
  kioskPinBlockedUntil: Date | null;
  schedules: {
    id: string;
    effectiveFrom: string;
    hours: WeekdayHours;
    weekly: number;
    note: string | null;
  }[];
}

/** Full profile + schedule history for the per-employee admin page. */
export async function getUserDetail(userId: string): Promise<UserDetail | null> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    include: { schedules: { orderBy: { effectiveFrom: "desc" } } },
  });
  if (!u) return null;
  const exemptions = await getAutoBreakExemptions(u.id);
  return {
    id: u.id, name: u.name, email: u.email, role: u.role, active: u.active,
    bundesland: u.bundesland ?? "",
    birthDate: utcToKey(u.birthDate),
    employmentStart: utcToKey(u.employmentStart),
    employmentEnd: utcToKey(u.employmentEnd),
    isMinijob: u.isMinijob,
    exemptFromTimeRecording: u.exemptFromTimeRecording,
    personnelNumber: u.personnelNumber ?? "",
    paidHourly: u.paidHourly,
    excludeFromPayrollExport: u.excludeFromPayrollExport,
    exemptFromAutoBreak: versionOn(exemptions, berlinDayKey(new Date())) ?? false,
    autoBreakExemptions: exemptions,
    vacationDaysPerYear: u.vacationDaysPerYear,
    isSchwerbehindert: u.isSchwerbehindert,
    schwerbehindertFrom: utcToKey(u.schwerbehindertFrom),
    schwerbehindertTo: utcToKey(u.schwerbehindertTo),
    anonymizedAt: u.anonymizedAt,
    twoFactorEnabled: !!u.totpEnabledAt,
    hasPassword: hasUsablePassword(u),
    kioskPinSet: !!u.kioskPinHash,
    kioskPinBlockedUntil: u.kioskPinBlockedUntil,
    schedules: u.schedules.map((s) => {
      const hours = scheduleToHours(s);
      return {
        id: s.id,
        effectiveFrom: utcToKey(s.effectiveFrom),
        hours,
        weekly: weeklyTargetHours(hours),
        note: s.note,
      };
    }),
  };
}

// ── Mutations ──────────────────────────────────────────────────────────────────

export interface CreateUserArgs {
  actorId: string;
  name: string;
  email: string;
  /** Left out: the account has no password yet and is invited by mail. */
  password?: string;
  role: "EMPLOYEE" | "ADMIN";
  bundesland?: string;
  birthDate?: string;
  employmentStart?: string;
  employmentEnd?: string;
  isMinijob: boolean;
  exemptFromTimeRecording: boolean;
  exemptFromAutoBreak: boolean;
  /** Payroll export (#20); blank or left out = none. Checked against 1–20 letters/digits. */
  personnelNumber?: string;
  paidHourly: boolean;
  excludeFromPayrollExport: boolean;
  vacationDaysPerYear: number;
  schedule: WeekdayHours;
}

/** Create an account and its first work schedule (effective from employment start, else today). */
export async function createUser(args: CreateUserArgs): Promise<string> {
  const passwordHash = args.password ? await hashPassword(args.password) : UNUSABLE_PASSWORD_HASH;
  const effectiveFromKey = args.employmentStart || berlinDayKey(new Date());
  const personnelNumber = cleanPersonnelNumber(args.personnelNumber);
  try {
    return await prisma.$transaction(async (tx) => {
      await assertPersonnelNumberFree(tx, personnelNumber);
      const user = await tx.user.create({
        data: {
          name: args.name,
          email: args.email,
          passwordHash,
          role: args.role,
          bundesland: args.bundesland ?? null,
          birthDate: args.birthDate ? dateKeyToUtc(args.birthDate) : null,
          employmentStart: args.employmentStart ? dateKeyToUtc(args.employmentStart) : null,
          employmentEnd: args.employmentEnd ? dateKeyToUtc(args.employmentEnd) : null,
          isMinijob: args.isMinijob,
          exemptFromTimeRecording: args.exemptFromTimeRecording,
          personnelNumber,
          paidHourly: args.paidHourly,
          excludeFromPayrollExport: args.excludeFromPayrollExport,
          vacationDaysPerYear: args.vacationDaysPerYear,
        },
      });
      if (args.exemptFromAutoBreak) {
        await setAutoBreakExemption(user.id, true, effectiveFromKey, args.actorId, tx);
      }
      await tx.workSchedule.create({
        data: {
          userId: user.id,
          effectiveFrom: dateKeyToUtc(effectiveFromKey),
          hoursMon: args.schedule.mon, hoursTue: args.schedule.tue,
          hoursWed: args.schedule.wed, hoursThu: args.schedule.thu,
          hoursFri: args.schedule.fri, hoursSat: args.schedule.sat,
          hoursSun: args.schedule.sun,
        },
      });
      await writeAudit(tx, {
        actorUserId: args.actorId,
        action: "user.create",
        targetType: "User",
        targetId: user.id,
        newValue: {
          name: args.name, email: args.email, role: args.role,
          bundesland: args.bundesland ?? null,
          personnelNumber,
          paidHourly: args.paidHourly,
          excludeFromPayrollExport: args.excludeFromPayrollExport,
          weeklyHours: weeklyTargetHours(args.schedule),
          ...(args.password ? {} : { withoutPassword: true }),
        },
      });
      return user.id;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new UserError(uniqueViolationMessage(e));
    if (e instanceof MonthClosingError) throw new UserError(e.message);
    throw e;
  }
}

export interface UpdateUserArgs {
  actorId: string;
  userId: string;
  name: string;
  email: string;
  role: "EMPLOYEE" | "ADMIN";
  bundesland?: string;
  birthDate?: string;
  employmentStart?: string;
  employmentEnd?: string;
  isMinijob: boolean;
  exemptFromTimeRecording: boolean;
  exemptFromAutoBreak: boolean;
  /** Payroll export (#20); blank or left out = none. Checked against 1–20 letters/digits. */
  personnelNumber?: string;
  paidHourly: boolean;
  excludeFromPayrollExport: boolean;
  /** Day a CHANGED exemption takes effect (date-effective, default today). */
  exemptFromAutoBreakFrom?: string;
}

/** Update an account's identity / region / status flags (not its schedule or entitlement). */
export async function updateUserProfile(args: UpdateUserArgs): Promise<void> {
  const personnelNumber = cleanPersonnelNumber(args.personnelNumber);
  try {
    await prisma.$transaction(async (tx) => {
      // Taken unconditionally, before anything is read: whether this edit
      // removes an admin is only knowable after reading the current role, and
      // by then an interleaving transaction could already have read the same
      // "there is another admin" answer. Profile edits are rare admin actions,
      // so serialising all of them costs nothing. See lockAdminGuard.
      await lockAdminGuard(tx);

      const before = await tx.user.findUnique({
        where: { id: args.userId },
        select: {
          name: true, email: true, role: true, active: true, bundesland: true,
          birthDate: true, employmentStart: true, employmentEnd: true,
          isMinijob: true, exemptFromTimeRecording: true,
          personnelNumber: true, paidHourly: true, excludeFromPayrollExport: true,
        },
      });
      if (!before) throw new UserError("Konto nicht gefunden.");
      await assertPersonnelNumberFree(tx, personnelNumber, args.userId);
      const exemptions = await getAutoBreakExemptions(args.userId, tx);
      const today = berlinDayKey(new Date());
      const exemptBefore = versionOn(exemptions, today) ?? false;

      // Don't allow demoting the last remaining active admin to EMPLOYEE.
      if (before.role === "ADMIN" && args.role === "EMPLOYEE") {
        await assertNotLastAdmin(tx, args.userId);
      }

      await tx.user.update({
        where: { id: args.userId },
        data: {
          name: args.name,
          email: args.email,
          role: args.role,
          bundesland: args.bundesland ?? null,
          birthDate: args.birthDate ? dateKeyToUtc(args.birthDate) : null,
          employmentStart: args.employmentStart ? dateKeyToUtc(args.employmentStart) : null,
          employmentEnd: args.employmentEnd ? dateKeyToUtc(args.employmentEnd) : null,
          isMinijob: args.isMinijob,
          exemptFromTimeRecording: args.exemptFromTimeRecording,
          personnelNumber,
          paidHourly: args.paidHourly,
          excludeFromPayrollExport: args.excludeFromPayrollExport,
        },
      });
      // The exemption changes how hours are rated, so it is date-effective:
      // a change applies from its day, earlier days keep the old rating.
      const exemptFrom = args.exemptFromAutoBreakFrom || today;
      if (args.exemptFromAutoBreak !== exemptBefore || args.exemptFromAutoBreakFrom) {
        await setAutoBreakExemption(args.userId, args.exemptFromAutoBreak, exemptFrom, args.actorId, tx);
      }
      await writeAudit(tx, {
        actorUserId: args.actorId,
        action: "user.update",
        targetType: "User",
        targetId: args.userId,
        oldValue: {
          name: before.name, email: before.email, role: before.role,
          bundesland: before.bundesland,
          isMinijob: before.isMinijob,
          exemptFromTimeRecording: before.exemptFromTimeRecording,
          personnelNumber: before.personnelNumber,
          paidHourly: before.paidHourly,
          excludeFromPayrollExport: before.excludeFromPayrollExport,
          exemptFromAutoBreak: exemptBefore,
        },
        newValue: {
          name: args.name, email: args.email, role: args.role,
          bundesland: args.bundesland ?? null,
          isMinijob: args.isMinijob,
          exemptFromTimeRecording: args.exemptFromTimeRecording,
          personnelNumber,
          paidHourly: args.paidHourly,
          excludeFromPayrollExport: args.excludeFromPayrollExport,
          exemptFromAutoBreak: args.exemptFromAutoBreak,
          ...(args.exemptFromAutoBreak !== exemptBefore ? { exemptFromAutoBreakFrom: exemptFrom } : {}),
        },
      });
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new UserError(uniqueViolationMessage(e));
    if (e instanceof MonthClosingError) throw new UserError(e.message);
    throw e;
  }
}

/**
 * Record a NEW effective-dated work schedule. Past schedules are kept so prior
 * periods are never silently recomputed (the calc layer picks the row in effect
 * on each date). Replacing the same effectiveFrom updates that row.
 */
export async function setUserSchedule(args: {
  actorId: string;
  userId: string;
  effectiveFrom: string;
  hours: WeekdayHours;
  note?: string;
}): Promise<void> {
  const { actorId, userId, effectiveFrom, hours, note } = args;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!user) throw new UserError("Konto nicht gefunden.");
  // A schedule changes the Soll of every day from its date on.
  const closed = await closedMonthSinceMessage(prisma, effectiveFrom, userId);
  if (closed) throw new UserError(closed);

  await prisma.$transaction(async (tx) => {
    const existing = await tx.workSchedule.findFirst({
      where: { userId, effectiveFrom: dateKeyToUtc(effectiveFrom) },
    });
    const data = {
      hoursMon: hours.mon, hoursTue: hours.tue, hoursWed: hours.wed, hoursThu: hours.thu,
      hoursFri: hours.fri, hoursSat: hours.sat, hoursSun: hours.sun,
      note: note ?? null,
    };
    if (existing) {
      await tx.workSchedule.update({ where: { id: existing.id }, data });
    } else {
      await tx.workSchedule.create({
        data: { userId, effectiveFrom: dateKeyToUtc(effectiveFrom), ...data },
      });
    }
    await writeAudit(tx, {
      actorUserId: actorId,
      action: existing ? "user.schedule.update" : "user.schedule.add",
      targetType: "User",
      targetId: userId,
      oldValue: existing
        ? {
            effectiveFrom,
            hours: {
              mon: existing.hoursMon, tue: existing.hoursTue, wed: existing.hoursWed,
              thu: existing.hoursThu, fri: existing.hoursFri, sat: existing.hoursSat,
              sun: existing.hoursSun,
            },
          }
        : undefined,
      newValue: {
        effectiveFrom,
        hours: {
          mon: hours.mon, tue: hours.tue, wed: hours.wed, thu: hours.thu,
          fri: hours.fri, sat: hours.sat, sun: hours.sun,
        },
        weekly: weeklyTargetHours(hours),
      },
      reason: note ?? null,
    });
  });

  // Leave already approved from this day on was counted on the old working
  // days; count it again on the new ones.
  await recountApprovedVacations({
    userId,
    fromKey: effectiveFrom,
    toKey: "9999-12-31",
    actorId,
    reason: `Arbeitszeit ab ${effectiveFrom} geändert`,
  });
}

/** Activate or deactivate an account (never a hard delete). */
export async function setUserActive(args: {
  actorId: string;
  userId: string;
  active: boolean;
}): Promise<void> {
  const { actorId, userId, active } = args;
  let released: ReleasedSubstitution[] = [];

  // The mailbox is cleaned BEFORE the account changes (#93): switch the
  // out-of-office reply off and delete the forwarding rule. A failing mail
  // system never holds up the deactivation (the admins are told instead).
  if (!active) await releaseAutoReply(userId, actorId, false);

  await prisma.$transaction(async (tx) => {
    // Read, guard and write all inside one serialised transaction, see
    // lockAdminGuard for why the guard is worthless outside it.
    await lockAdminGuard(tx);

    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { active: true, role: true },
    });
    if (!user) throw new UserError("Konto nicht gefunden.");
    if (user.active === active) return; // no-op

    if (!active && user.role === "ADMIN") await assertNotLastAdmin(tx, userId);

    await tx.user.update({ where: { id: userId }, data: { active } });
    await writeAudit(tx, {
      actorUserId: actorId,
      action: active ? "user.activate" : "user.deactivate",
      targetType: "User",
      targetId: userId,
      oldValue: { active: user.active },
      newValue: { active },
    });
    // A deactivated person can no longer cover: take them out of substitutions
    // that have not ended and out of standard substitutes.
    if (!active) released = await releaseSubstitute(tx, { userId, actorId, includeEnded: false });
  });

  // After the commit: the people they covered for are asked to choose anew.
  notifySubstituteUnavailable(released, actorId);
  // A reactivated person gets their reply back when one is due.
  if (active) syncAutoReplyLater(userId, "reactivate");
}

/** Admin resets an employee's password. The value itself is never audited. */
export async function resetUserPassword(args: {
  actorId: string;
  userId: string;
  password: string;
}): Promise<void> {
  const { actorId, userId, password } = args;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!user) throw new UserError("Konto nicht gefunden.");
  const passwordHash = await hashPassword(password);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      // Raising sessionVersion ends every session of this account.
      data: { passwordHash, failedLoginAttempts: 0, lockedUntil: null, sessionVersion: { increment: 1 } },
    });
    // A pending invitation or reset link must not overwrite this password later.
    await tx.accountToken.deleteMany({ where: { userId } });
    await writeAudit(tx, {
      actorUserId: actorId,
      action: "user.password.reset",
      targetType: "User",
      targetId: userId,
    });
  });
}

/** Self-service password change: verifies the current password first. */
export async function changeOwnPassword(args: {
  userId: string;
  currentPassword: string;
  newPassword: string;
}): Promise<void> {
  const { userId, currentPassword, newPassword } = args;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { passwordHash: true },
  });
  if (!user) throw new UserError("Konto nicht gefunden.");
  if (!(await verifyPassword(user.passwordHash, currentPassword))) {
    throw new UserError("Das aktuelle Passwort ist nicht korrekt.");
  }
  const passwordHash = await hashPassword(newPassword);
  await prisma.$transaction(async (tx) => {
    // Ends every session of this account, the one making the change included.
    await tx.user.update({ where: { id: userId }, data: { passwordHash, sessionVersion: { increment: 1 } } });
    await tx.accountToken.deleteMany({ where: { userId } });
    await writeAudit(tx, {
      actorUserId: userId,
      action: "user.password.change",
      targetType: "User",
      targetId: userId,
    });
  });
}

// ── helpers ────────────────────────────────────────────────────────────────────

/**
 * Constant key for the transaction-level advisory lock that serialises every
 * operation which can remove an active administrator.
 *
 * Single-bigint form of pg_advisory_xact_lock: a different key space from the
 * two-integer form of the per-user clock lock in @/lib/clock, so the two never
 * collide. A BigInt literal so Prisma binds it as int8.
 */
const ADMIN_GUARD_LOCK_KEY = 2026073001n;

/**
 * Take the admin guard lock for the rest of the current transaction.
 *
 * WHY: `assertNotLastAdmin` is a check-then-act guard. Without serialisation
 * two concurrent admin sessions each COUNT one other active admin and each
 * commit, leaving ZERO active administrators: a production lockout recoverable
 * only with direct database access. READ COMMITTED does not prevent it, and no
 * index can express "at least one row must exist".
 *
 * pg_advisory_xact_lock takes a mutex on a constant key and releases it at
 * COMMIT or ROLLBACK. Every transaction that can demote, deactivate or
 * anonymise an administrator must take it BEFORE reading the admin count, and
 * must count with the same `tx` client.
 *
 * Exported because `anonymizeUser` in src/lib/dsgvo.ts needs the same lock.
 */
export async function lockAdminGuard(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ADMIN_GUARD_LOCK_KEY})`;
}

/**
 * Guard: there must always remain at least one other ACTIVE admin.
 *
 * Only sound when called with a transaction client whose transaction already
 * holds {@link lockAdminGuard}, otherwise see the race described there.
 */
export async function assertNotLastAdmin(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  const others = await tx.user.count({
    where: { role: "ADMIN", active: true, id: { not: userId } },
  });
  if (others === 0) {
    throw new UserError("Das letzte aktive Administrationskonto kann nicht entfernt werden.");
  }
}

/** Which unique field was hit: the Personalnummer (race past the check above) or the e-mail. */
function uniqueViolationMessage(e: unknown): string {
  const detail = e instanceof Error ? `${e.message} ${JSON.stringify((e as { meta?: unknown }).meta ?? {})}` : "";
  return /personnelNumber/i.test(detail)
    ? "Diese Personalnummer wird bereits verwendet."
    : "Diese E-Mail-Adresse wird bereits verwendet.";
}

function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}
