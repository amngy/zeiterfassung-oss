// Creating notifications (#84). Everything here runs after the change has
// committed, never throws, and logs codes only: a notification can be lost, but
// it must not fail the action that caused it, nor leak a name into a log.

import type { EmailDelivery, Prisma, Role } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { KINDS, kindDef, RESOLVING_ACTIONS, wantsAnything, type Preference } from "@/lib/notify/catalogue";
import { sendImmediate } from "@/lib/notify/deliver";
import { cronConfigured, mailOn } from "@/lib/notify/mail-env";
import { effectivePreferences } from "@/lib/notify/preferences";

const ACTIONABLE_KINDS = KINDS.filter((k) => k.actionable).map((k) => k.key);

function logFailure(what: string, e: unknown): void {
  console.error(`notify: ${what} failed`, (e as { code?: string }).code ?? "");
}

export interface NotifyEvent {
  kind: string;
  /** The recipient. */
  userId: string;
  targetType?: string;
  targetId?: string;
  /** Who caused it; nobody is told about their own action. */
  actorId?: string | null;
  /** Small, non-sensitive facts (dates, a year, a count). Never free text. */
  params?: Prisma.InputJsonValue;
  /** Reminders: makes a repeated run a no-op. */
  dedupeKey?: string;
}

interface Recipient {
  id: string;
  role: Role;
  active: boolean;
  anonymizedAt: Date | null;
  email: string;
}

/** How the mail of a notification goes out, given the person's choice and the setup. */
async function mailMode(pref: Preference, who: { email: string }): Promise<EmailDelivery> {
  if (pref.email === "OFF" || !(await mailOn()) || !who.email.trim()) return "OFF";
  // Without the cron endpoint nothing would ever send a digest.
  if (pref.email === "DIGEST" && !cronConfigured()) return "IMMEDIATE";
  return pref.email;
}

function isDuplicate(e: unknown): boolean {
  return (e as { code?: string }).code === "P2002";
}

/** Create the rows for `recipients` and mail the immediate ones. Returns the ids created. */
async function create(
  recipients: Recipient[],
  prefs: Map<string, Preference>,
  base: Omit<Prisma.NotificationUncheckedCreateInput, "userId" | "email" | "inApp" | "readAt">,
): Promise<string[]> {
  const created: string[] = [];
  for (const who of recipients) {
    const pref = prefs.get(who.id);
    if (!pref || !wantsAnything(pref)) continue;
    const email = await mailMode(pref, who);
    if (!pref.inApp && email === "OFF") continue;
    try {
      const row = await prisma.notification.create({
        // Hidden items count as read, so they age out like the others.
        data: { ...base, userId: who.id, inApp: pref.inApp, readAt: pref.inApp ? null : new Date(), email },
        select: { id: true, email: true },
      });
      if (row.email === "IMMEDIATE") created.push(row.id);
    } catch (e) {
      if (!isDuplicate(e)) logFailure("create", e);
    }
  }
  return created;
}

/** A personal notification: for the person an action is about. */
export async function notify(event: NotifyEvent): Promise<void> {
  try {
    const def = kindDef(event.kind);
    if (!def) return;
    // Nobody is told about what they did themselves (an admin deciding their
    // own request), except a mandatory notice, which must reach them anyway.
    if (event.actorId && event.actorId === event.userId && !def.mandatory) return;
    const who = await prisma.user.findUnique({
      where: { id: event.userId },
      select: { id: true, role: true, active: true, anonymizedAt: true, email: true },
    });
    if (!who || !who.active || who.anonymizedAt) return;
    const prefs = await effectivePreferences([who], event.kind);
    const ids = await create([who], prefs, {
      kind: event.kind,
      targetType: event.targetType ?? null,
      targetId: event.targetId ?? null,
      actorId: event.actorId ?? null,
      params: event.params,
      dedupeKey: event.dedupeKey ?? null,
    });
    if (ids.length) await sendImmediate({ ids });
  } catch (e) {
    logFailure("notify", e);
  }
}

/** Active admins who can act (second factor set up), optionally without one of them. */
export async function activeAdmins(exceptId?: string | null): Promise<Recipient[]> {
  return prisma.user.findMany({
    where: {
      role: "ADMIN",
      active: true,
      anonymizedAt: null,
      totpEnabledAt: { not: null },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true, role: true, active: true, anonymizedAt: true, email: true },
  });
}

/** A notification for every admin who subscribed to `kind`, except the actor. */
export async function notifyAdmins(event: Omit<NotifyEvent, "userId"> & { auditLogId?: string }): Promise<void> {
  try {
    if (!kindDef(event.kind)) return;
    const admins = await activeAdmins(event.actorId);
    const prefs = await effectivePreferences(admins, event.kind);
    // One dedupe key per admin is the same key: the constraint is (userId, key).
    const ids = await create(admins, prefs, {
      kind: event.kind,
      targetType: event.targetType ?? null,
      targetId: event.targetId ?? null,
      auditLogId: event.auditLogId ?? null,
      actorId: event.actorId ?? null,
      params: event.params,
      dedupeKey: event.dedupeKey ?? null,
    });
    if (ids.length) await sendImmediate({ ids });
  } catch (e) {
    logFailure("notifyAdmins", e);
  }
}

/**
 * Activity notification for one audit row (every audited action can be one).
 * Called after the action's response; an audit row that rolled back is not
 * found and nothing is sent.
 */
export async function notifyActivity(auditLogId: string): Promise<void> {
  try {
    const row = await prisma.auditLog.findUnique({
      where: { id: auditLogId },
      select: { action: true, actorUserId: true, targetType: true, targetId: true },
    });
    if (!row) return;
    await notifyAdmins({
      kind: row.action,
      actorId: row.actorUserId,
      targetType: row.targetType,
      targetId: row.targetId ?? undefined,
      auditLogId,
    });
    if (RESOLVING_ACTIONS.has(row.action) && row.targetId) await resolveFor(row.targetType, row.targetId);
  } catch (e) {
    logFailure("activity", e);
  }
}

/** A punch, for the admins who opted in. */
export async function notifyPunch(userId: string, event: string): Promise<void> {
  await notifyAdmins({ kind: "punch", actorId: userId, targetType: "User", targetId: userId, params: { event } });
}

/** An actionable item needs no more action: mark it done for everybody. */
export async function resolveFor(targetType: string, targetId: string): Promise<void> {
  try {
    await prisma.notification.updateMany({
      where: { targetType, targetId, resolvedAt: null, kind: { in: ACTIONABLE_KINDS } },
      data: { resolvedAt: new Date() },
    });
  } catch (e) {
    logFailure("resolve", e);
  }
}
