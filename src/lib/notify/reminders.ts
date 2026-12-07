// The reminders the cron run creates (#84). Each one is deduplicated per kind,
// target and Berlin day (`dedupeKey`, unique per person), so a repeated or
// overlapping run creates nothing twice. The live warnings on the pages stay.

import { prisma } from "@/lib/db";
import { findMinijobRecordingIssues } from "@/lib/minijob-deadline";
import { findRemoteReviewFlags } from "@/lib/punch-review";
import { notify, notifyAdmins } from "@/lib/notify/emit";
import { overdueCutoff } from "@/lib/notify/schedule";
import type { NotificationPolicy } from "@/lib/settings";
import { addDaysToKey, berlinDayKey, berlinDayRange } from "@/lib/time";

export interface ReminderResult {
  openEntries: number;
  minijob: number;
  overdue: number;
  remoteReview: number;
}

/** Work entries still open: from an earlier day, or running longer than the threshold. */
async function openEntries(now: Date, today: string, policy: NotificationPolicy): Promise<number> {
  const startOfToday = berlinDayRange(today).start;
  const tooLong = new Date(now.getTime() - policy.openEntryHours * 3_600_000);
  const rows = await prisma.timeEntry.findMany({
    where: {
      type: "WORK",
      status: "ACTIVE",
      end: null,
      OR: [{ start: { lt: startOfToday } }, { start: { lt: tooLong } }],
      user: { active: true, anonymizedAt: null },
    },
    select: { id: true, userId: true, start: true },
    take: 500,
  });
  for (const e of rows) {
    await notify({
      kind: "reminder.open_entry",
      userId: e.userId,
      targetType: "TimeEntry",
      targetId: e.id,
      params: { day: berlinDayKey(e.start) },
      dedupeKey: `reminder.open_entry:${e.id}:${today}`,
    });
  }
  return rows.length;
}

/** MiLoG § 17: Minijob entries whose end is still missing, one reminder per person and one for the admins. */
async function minijob(now: Date, today: string): Promise<number> {
  const issues = await findMinijobRecordingIssues({ fromKey: addDaysToKey(today, -60), toKey: today, asOf: now });
  // Today's running entry is not a problem yet.
  const missing = issues.filter((i) => i.end === null && i.dayKey < today && (i.state === "open" || i.state === "overdue"));
  if (missing.length === 0) return 0;
  const perUser = new Map<string, number>();
  for (const i of missing) perUser.set(i.userId, (perUser.get(i.userId) ?? 0) + 1);
  for (const [userId, count] of perUser) {
    await notify({
      kind: "reminder.minijob",
      userId,
      params: { count },
      dedupeKey: `reminder.minijob:${userId}:${today}`,
    });
  }
  await notifyAdmins({
    kind: "reminder.minijob.admin",
    params: { count: missing.length, people: perUser.size },
    dedupeKey: `reminder.minijob.admin::${today}`,
  });
  return missing.length;
}

/** Requests that have waited longer than the threshold, for the admins. */
async function overdue(now: Date, today: string, policy: NotificationPolicy): Promise<number> {
  const cutoff = overdueCutoff(now, policy.overdueDays);
  const [absences, corrections] = await Promise.all([
    prisma.absence.count({ where: { status: "PENDING", createdAt: { lt: cutoff } } }),
    prisma.correctionRequest.count({ where: { status: "PENDING", createdAt: { lt: cutoff } } }),
  ]);
  if (absences + corrections === 0) return 0;
  await notifyAdmins({
    kind: "reminder.request_overdue",
    params: { absences, corrections },
    dedupeKey: `reminder.request_overdue::${today}`,
  });
  return absences + corrections;
}

/** Remote clock-outs that still wait for an admin's review. */
async function remoteReview(now: Date, today: string): Promise<number> {
  const flags = await findRemoteReviewFlags({ fromKey: addDaysToKey(today, -30), toKey: today, asOf: now });
  const open = flags.filter((f) => !f.reviewedAt).length;
  if (open === 0) return 0;
  await notifyAdmins({
    kind: "reminder.remote_punch_review",
    params: { count: open },
    dedupeKey: `reminder.remote_punch_review::${today}`,
  });
  return open;
}

export async function createReminders(now: Date, policy: NotificationPolicy): Promise<ReminderResult> {
  const today = berlinDayKey(now);
  // One failing source must not stop the others.
  const run = async (name: string, task: () => Promise<number>): Promise<number> => {
    try {
      return await task();
    } catch (e) {
      console.error(`notify: reminders ${name} failed`, (e as { code?: string }).code ?? "");
      return 0;
    }
  };
  return {
    openEntries: await run("open entries", () => openEntries(now, today, policy)),
    minijob: await run("minijob", () => minijob(now, today)),
    overdue: await run("overdue", () => overdue(now, today, policy)),
    remoteReview: await run("remote review", () => remoteReview(now, today)),
  };
}
