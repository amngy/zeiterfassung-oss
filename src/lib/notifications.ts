import { BRAND } from "@/config/brand";
import { prisma } from "@/lib/db";
import { mailEnabled, mailLinkOrigin } from "@/lib/mail/runtime";
import { sendMail } from "@/lib/mail/send";
import {
  absenceDecisionMail,
  correctionDecisionMail,
  leaveNoticeMail,
  mailSettingsChangedMail,
} from "@/lib/mail/templates";
import { leaveNoticeLetter } from "@/lib/exports/leave-notice";
import { ABSENCE_LABEL, isAbsenceKind } from "@/lib/time/absence-kinds";
import { berlinDayKey, formatClock, formatDayKey, formatDays } from "@/lib/time";

// Mail notifications for decisions and notices. Each function is called after
// the action's database change has committed (from `after()`), loads what it
// needs by id, and does nothing unless mail is on and the person is an active,
// non-anonymised account with an address. None of them throws.
//
// Absences of type SICK and CHILD_SICK never produce a mail: sick-leave
// details stay in the app.

const NO_MAIL_TYPES = new Set(["SICK", "CHILD_SICK"]);

interface Recipient {
  id: string;
  name: string;
  email: string;
  active: boolean;
  anonymizedAt: Date | null;
}

function mayMail(user: Recipient | null | undefined): user is Recipient {
  return !!user && user.active && !user.anonymizedAt && user.email.trim().length > 0;
}

const RECIPIENT = { id: true, name: true, email: true, active: true, anonymizedAt: true } as const;

function dayLabel(date: Date): string {
  return formatDayKey(date.toISOString().slice(0, 10));
}

/** The person's vacation / absence request was approved or rejected. */
export async function notifyAbsenceDecision(absenceId: string): Promise<void> {
  try {
    if (!(await mailEnabled())) return;
    const a = await prisma.absence.findUnique({
      where: { id: absenceId },
      include: { user: { select: RECIPIENT } },
    });
    if (!a || (a.status !== "APPROVED" && a.status !== "REJECTED")) return;
    if (NO_MAIL_TYPES.has(a.type) || !isAbsenceKind(a.type)) return;
    if (!mayMail(a.user)) return;
    // An administrator deciding their own request does not need a mail about it.
    if (a.decidedById === a.userId) return;

    const approved = a.status === "APPROVED";
    const first = dayLabel(a.startDate);
    const last = dayLabel(a.endDate);
    const mail = absenceDecisionMail({
      appName: BRAND.appName,
      name: a.user.name,
      approved,
      typeLabel: ABSENCE_LABEL[a.type],
      period: first === last ? first : `${first} bis ${last}`,
      days: a.hours == null ? formatDays(a.workingDaysCount) : null,
      link: `${await mailLinkOrigin()}/abwesenheit`,
    });
    await sendMail({ to: a.user.email, ...mail });
  } catch (e) {
    console.error("notifications: absence decision mail failed", e);
  }
}

/** The person's correction request was approved or rejected (with the decision note). */
export async function notifyCorrectionDecision(correctionId: string): Promise<void> {
  try {
    if (!(await mailEnabled())) return;
    const c = await prisma.correctionRequest.findUnique({
      where: { id: correctionId },
      include: { user: { select: RECIPIENT } },
    });
    if (!c || (c.status !== "APPROVED" && c.status !== "REJECTED")) return;
    if (!mayMail(c.user)) return;
    if (c.decidedById === c.userId) return;

    let summary = "Korrektur eines Zeiteintrags";
    if (c.proposedStart && c.proposedEnd && c.proposedType) {
      const kind = c.proposedType === "BREAK" ? "Pause" : "Arbeit";
      summary = `${formatDayKey(berlinDayKey(c.proposedStart))}, ${formatClock(c.proposedStart)} bis ${formatClock(c.proposedEnd)} Uhr (${kind})`;
    }
    const mail = correctionDecisionMail({
      appName: BRAND.appName,
      name: c.user.name,
      approved: c.status === "APPROVED",
      summary,
      decisionNote: c.decisionNote?.trim() || null,
      link: `${await mailLinkOrigin()}/zeiten`,
    });
    await sendMail({ to: c.user.email, ...mail });
  } catch (e) {
    console.error("notifications: correction decision mail failed", e);
  }
}

/** The take-your-leave notice, mailed as the same PDF letter the admin can download. */
export async function notifyLeaveNotice(userId: string, year: number): Promise<void> {
  try {
    if (!(await mailEnabled())) return;
    const user = await prisma.user.findUnique({ where: { id: userId }, select: RECIPIENT });
    if (!mayMail(user)) return;
    const letter = await leaveNoticeLetter(userId, year);
    if (!letter) return;
    const mail = leaveNoticeMail({ appName: BRAND.appName, name: user.name, year });
    await sendMail({
      to: user.email,
      ...mail,
      attachments: [{ filename: letter.filename, content: letter.bytes, contentType: "application/pdf" }],
    });
  } catch (e) {
    console.error("notifications: leave notice mail failed", e);
  }
}

/**
 * The mail settings were changed: tell the OTHER active administrators. Changing
 * the SMTP server is the one setting that lets someone read future reset and
 * invitation mails. Sent through the new settings; names no server or password.
 */
export async function notifyMailSettingsChanged(actorId: string): Promise<void> {
  try {
    if (!(await mailEnabled())) return;
    const [actor, admins] = await Promise.all([
      prisma.user.findUnique({ where: { id: actorId }, select: { name: true } }),
      prisma.user.findMany({
        where: { role: "ADMIN", active: true, anonymizedAt: null, id: { not: actorId } },
        select: RECIPIENT,
      }),
    ]);
    const link = `${await mailLinkOrigin()}/admin/e-mail`;
    for (const admin of admins) {
      if (!mayMail(admin)) continue;
      const mail = mailSettingsChangedMail({
        appName: BRAND.appName,
        name: admin.name,
        actorName: actor?.name ?? "einer Administration",
        link,
      });
      await sendMail({ to: admin.email, ...mail });
    }
  } catch (e) {
    console.error("notifications: mail settings notice failed", e);
  }
}
