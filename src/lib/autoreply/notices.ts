// The notifications of the out-of-office feature (#93), on top of the catalogue
// (#84). Dates and ids only: never the absence type, the reply text or a
// mailbox. Each one is deduplicated, so a retry or a second cron run never says
// the same thing twice. None of them throws.

import { notify, notifyAdmins } from "@/lib/notify/emit";

export interface BlockDates {
  /** First and last day of absence, "YYYY-MM-DD". */
  from: string;
  to: string;
}

/** After the third failed attempt: the reply could not be set. */
export function noticeFailed(userId: string, dates: BlockDates): Promise<void> {
  return notify({
    kind: "autoreply.failed",
    userId,
    params: { from: dates.from, to: dates.to },
    dedupeKey: `autoreply.failed:${userId}:${dates.from}`,
  });
}

/** The substitute's address is not in an allowed domain: no rule was created. Tells the employee and the admins once. */
export async function noticeForwardBlocked(userId: string, substituteId: string, dates: BlockDates): Promise<void> {
  await notify({
    kind: "autoreply.forward_blocked",
    userId,
    params: { from: dates.from, to: dates.to },
    dedupeKey: `autoreply.forward_blocked:${userId}:${dates.from}:${substituteId}`,
  });
  await notifyAdmins({
    kind: "autoreply.admin",
    params: { event: "forward_blocked", person: userId, from: dates.from, to: dates.to },
    dedupeKey: `autoreply.admin.forward_blocked:${userId}:${dates.from}:${substituteId}`,
  });
}

/** A forwarding rule could not be deleted (three failures): it is still in the mailbox. Tells the admins. */
export function noticeForwardDeleteFailed(userId: string, ruleId: string): Promise<void> {
  return notifyAdmins({
    kind: "autoreply.admin",
    params: { event: "forward_delete_failed", person: userId },
    dedupeKey: `autoreply.admin.forward_delete_failed:${userId}:${ruleId}`,
  });
}

/** Deactivation or anonymisation could not clean the mailbox. Tells the admins. */
export function noticeReleaseFailed(userId: string, at: string): Promise<void> {
  return notifyAdmins({
    kind: "autoreply.admin",
    params: { event: "release_failed", person: userId },
    dedupeKey: `autoreply.admin.release_failed:${userId}:${at}`,
  });
}

/** No provider is set: the working day before leave starts, the employee is asked to set the reply by hand. */
export function noticeReminder(userId: string, dates: BlockDates & { back: string }): Promise<void> {
  return notify({
    kind: "autoreply.reminder",
    userId,
    params: { from: dates.from, to: dates.to, back: dates.back },
    dedupeKey: `autoreply.reminder:${userId}:${dates.from}`,
  });
}
