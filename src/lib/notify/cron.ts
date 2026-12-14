// One run of the scheduled job (#84): create due reminders, reconcile the
// out-of-office replies and forwarding rules (#93), retry mails that
// failed or were never sent, send the daily digest once a day, and prune read
// items. Safe to run twice at once: reminders are deduplicated by a unique
// key, an immediate mail is claimed row by row, and the digest of a day is
// claimed by inserting that day's marker row (the second insert fails).

import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { syncAllDue, type SyncAllResult } from "@/lib/autoreply/sync";
import { sendDigests, sendImmediate } from "@/lib/notify/deliver";
import { READ_KEEP_DAYS } from "@/lib/notify/inbox";
import { createReminders, type ReminderResult } from "@/lib/notify/reminders";
import { digestDayKey, digestDue } from "@/lib/notify/schedule";
import { getAppSettings } from "@/lib/settings";

export const CRON_LAST_RUN_KEY = "notificationCronLastRun";
const DIGEST_KEY_PREFIX = "notificationDigest:";

export interface CronResult {
  reminders: ReminderResult;
  retried: number;
  digestSent: number | null;
  pruned: number;
  /** The out-of-office reply and forwarding reconcile (#93). */
  autoReply: SyncAllResult;
}

/** Claim the digest of today. True for exactly one caller per day. */
async function claimDigest(now: Date): Promise<boolean> {
  try {
    await prisma.setting.create({ data: { key: `${DIGEST_KEY_PREFIX}${digestDayKey(now)}`, value: { at: now.toISOString() } } });
    return true;
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return false;
    throw e;
  }
}

export async function runCron(now: Date = new Date()): Promise<CronResult> {
  const { notificationPolicy: policy } = await getAppSettings();

  const reminders = await createReminders(now, policy);
  // Reply and rule changes that came due with time. One failure must not stop the rest.
  let autoReply: SyncAllResult = { checked: 0, changed: 0, manual: 0, errors: 0, waiting: 0, reminders: 0 };
  try {
    autoReply = await syncAllDue(now);
  } catch (e) {
    console.error("cron: autoreply failed", (e as { code?: string }).code ?? "");
  }
  const retried = await sendImmediate({ retry: true, now });

  let digestSent: number | null = null;
  if (digestDue(now, policy.digestHour) && (await claimDigest(now))) {
    digestSent = await sendDigests(now);
  }

  const cutoff = new Date(now.getTime() - READ_KEEP_DAYS * 86_400_000);
  const pruned = (await prisma.notification.deleteMany({ where: { readAt: { not: null }, createdAt: { lt: cutoff } } })).count;
  // Yesterday's digest markers have done their job.
  await prisma.setting.deleteMany({
    where: { key: { startsWith: DIGEST_KEY_PREFIX, lt: `${DIGEST_KEY_PREFIX}${digestDayKey(new Date(now.getTime() - 7 * 86_400_000))}` } },
  });

  const value: Prisma.InputJsonValue = { at: now.toISOString() };
  await prisma.setting.upsert({
    where: { key: CRON_LAST_RUN_KEY },
    create: { key: CRON_LAST_RUN_KEY, value },
    update: { value },
  });
  return { reminders, retried, digestSent, pruned, autoReply };
}

/** When the scheduled job last ran, or null if it never has. */
export async function cronLastRun(): Promise<Date | null> {
  const row = await prisma.setting.findUnique({ where: { key: CRON_LAST_RUN_KEY } });
  const at = (row?.value as { at?: unknown } | null)?.at;
  return typeof at === "string" ? new Date(at) : null;
}

/** The scheduler should call at least every few minutes; an hour of silence means it is not running. */
export function cronStale(lastRun: Date | null, now: Date = new Date()): boolean {
  return lastRun === null || now.getTime() - lastRun.getTime() > 60 * 60_000;
}
