"use server";

import { revalidatePath } from "next/cache";
import { fromZonedTime, formatInTimeZone } from "date-fns-tz";
import { requireActiveUser } from "@/lib/session";
import { prisma } from "@/lib/db";
import { berlinDayKey, BUSINESS_TZ } from "@/lib/time";
import { afterResponse } from "@/lib/notify/after";
import { entryChangedByAdmin } from "@/lib/notify/events";
import { adminCorrectEntry, adminRemoveEntry, CorrectionError } from "@/lib/corrections";
import { closeMonth, MonthClosingError, reopenMonth } from "@/lib/month-closing";

export interface EntryEditState {
  ok?: boolean;
  error?: string;
  /** Echoed so the list can show the result next to the right entry. */
  entryId?: string;
}

/**
 * Parse a Berlin wall-clock "YYYY-MM-DDTHH:mm" into an instant, rejecting times
 * that don't exist or are ambiguous because of the DST switch. Same round-trip
 * check the employee correction form uses, an admin override may skip the
 * approval queue and the period lock, but it may not invent a wall-clock time
 * that never happened.
 */
function berlinInstant(local: string, label: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) {
    throw new CorrectionError(`${label}: bitte Datum und Uhrzeit angeben.`);
  }
  const instant = fromZonedTime(local, BUSINESS_TZ);
  if (formatInTimeZone(instant, BUSINESS_TZ, "yyyy-MM-dd'T'HH:mm") !== local) {
    throw new CorrectionError(
      `${label}: Diese Uhrzeit existiert an diesem Tag wegen der Zeitumstellung nicht oder ist mehrdeutig.`,
    );
  }
  return instant;
}

/**
 * Admin overrides a recorded time directly: no request, no approval, and not
 * bound by the period lock (correctionPolicy.lockAfterDays), which only stops
 * EMPLOYEES from changing a settled month. The escape hatch for times that are
 * simply wrong, e.g. a mistyped backfill or a forgotten clock-out.
 *
 * The audit trail still applies:
 *  - the original row is marked SUPERSEDED and the new version points back at
 *    it, so the previous value stays readable;
 *  - a reason is mandatory and goes to the AuditLog under `timeentry.correct`
 *    with the old and the new interval.
 */
export async function adminCorrectEntryAction(
  _prev: EntryEditState | undefined,
  formData: FormData,
): Promise<EntryEditState> {
  const admin = await requireActiveUser();
  if (admin.role !== "ADMIN") return { error: "Nicht berechtigt." };

  const entryId = String(formData.get("entryId") ?? "").trim();
  const subjectUserId = String(formData.get("subjectUserId") ?? "").trim();
  const reason = String(formData.get("reason") ?? "").trim();

  if (!entryId || !subjectUserId) return { error: "Kein Eintrag ausgewählt." };
  // The kind of an entry is what it is; only its times (and, for a work time,
  // whether it had a break) can be corrected.
  const entry = await prisma.timeEntry.findUnique({ where: { id: entryId }, select: { type: true, userId: true } });
  if (!entry) return { error: "Der Eintrag existiert nicht." };
  const type = entry.type;
  const noBreak = type === "WORK" ? formData.get("noBreak") === "on" : undefined;
  if (reason.length < 3) {
    return { entryId, error: "Bitte einen nachvollziehbaren Grund angeben (mind. 3 Zeichen)." };
  }
  if (reason.length > 500) return { entryId, error: "Höchstens 500 Zeichen." };

  let day = "";
  try {
    const start = berlinInstant(String(formData.get("start") ?? "").trim(), "Beginn");
    const end = berlinInstant(String(formData.get("end") ?? "").trim(), "Ende");
    if (end.getTime() <= start.getTime()) {
      return { entryId, error: "Das Ende muss nach dem Beginn liegen." };
    }

    await adminCorrectEntry({
      subjectUserId,
      proposed: { type, start, end, timeEntryId: entryId, noBreak },
      actorId: admin.id,
      reason,
    });
    day = berlinDayKey(start);
  } catch (e) {
    if (e instanceof CorrectionError) return { entryId, error: e.message };
    throw e;
  }
  afterResponse(() =>
    entryChangedByAdmin({ userId: entry.userId, actorId: admin.id, change: "corrected", fromKey: day }),
  );

  revalidatePath("/admin/zeiten");
  revalidatePath("/admin/protokoll");
  revalidatePath("/zeiten");
  revalidatePath("/dashboard");
  return { ok: true, entryId };
}

/**
 * Take a recorded time out of the reckoning ("löschen" in the UI).
 *
 * Its own action because duplicate entries block each other: every correction
 * of one collides with its twins, so the surplus rows have to go. The row is
 * kept and marked as replaced; the reason goes into the audit log.
 */
export async function adminRemoveEntryAction(
  _prev: EntryEditState | undefined,
  formData: FormData,
): Promise<EntryEditState> {
  const admin = await requireActiveUser();
  if (admin.role !== "ADMIN") return { error: "Nicht berechtigt." };

  const entryId = String(formData.get("entryId") ?? "").trim();
  const reason = String(formData.get("reason") ?? "").trim();
  if (!entryId) return { error: "Kein Eintrag ausgewählt." };

  const entry = await prisma.timeEntry.findUnique({ where: { id: entryId }, select: { userId: true, start: true } });
  try {
    await adminRemoveEntry({ entryId, actorId: admin.id, reason });
  } catch (e) {
    if (e instanceof CorrectionError) return { entryId, error: e.message };
    throw e;
  }
  if (entry) {
    afterResponse(() =>
      entryChangedByAdmin({
        userId: entry.userId,
        actorId: admin.id,
        change: "removed",
        fromKey: berlinDayKey(entry.start),
      }),
    );
  }

  revalidatePath("/admin/zeiten");
  revalidatePath("/admin/protokoll");
  revalidatePath("/zeiten");
  revalidatePath("/dashboard");
  return { ok: true, entryId };
}

export interface MonthClosingState {
  ok?: boolean;
  error?: string;
}

function revalidateMonth() {
  revalidatePath("/admin/zeiten");
  revalidatePath("/admin/protokoll");
  revalidatePath("/zeiten");
}

/** Close a month for one person, or with scope "all" for every active person (#16). */
export async function closeMonthAction(
  _prev: MonthClosingState | undefined,
  formData: FormData,
): Promise<MonthClosingState> {
  const admin = await requireActiveUser();
  if (admin.role !== "ADMIN") return { error: "Nicht berechtigt." };
  const monthKey = String(formData.get("monat") ?? "");
  const userId = String(formData.get("userId") ?? "");
  const all = formData.get("scope") === "all";
  if (!all && !userId) return { error: "Keine Person ausgewählt." };
  try {
    await closeMonth({ monthKey, userIds: all ? null : [userId], actorId: admin.id });
  } catch (e) {
    if (e instanceof MonthClosingError) return { error: e.message };
    throw e;
  }
  revalidateMonth();
  return { ok: true };
}

/** Re-open one person's closed month; the reason is mandatory and audited. */
export async function reopenMonthAction(
  _prev: MonthClosingState | undefined,
  formData: FormData,
): Promise<MonthClosingState> {
  const admin = await requireActiveUser();
  if (admin.role !== "ADMIN") return { error: "Nicht berechtigt." };
  try {
    await reopenMonth({
      userId: String(formData.get("userId") ?? ""),
      monthKey: String(formData.get("monat") ?? ""),
      actorId: admin.id,
      reason: String(formData.get("reason") ?? ""),
    });
  } catch (e) {
    if (e instanceof MonthClosingError) return { error: e.message };
    throw e;
  }
  revalidateMonth();
  return { ok: true };
}
