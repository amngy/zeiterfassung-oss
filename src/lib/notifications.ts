import { BRAND } from "@/config/brand";
import { prisma } from "@/lib/db";
import { mailEnabled, mailLinkOrigin } from "@/lib/mail/runtime";
import { sendMail } from "@/lib/mail/send";
import { mailSettingsChangedMail } from "@/lib/mail/templates";
import { absenceDecided, correctionDecided, leaveNotice } from "@/lib/notify/events";

// The mail notifications of decisions and notices now live in the notification
// layer (@/lib/notify): they are catalogue kinds with preferences, an inbox item
// and the same rules as before (no mail with sick-leave details, none to
// inactive or anonymised accounts, none when an admin decided their own
// request). These functions stay as thin entry points for callers that only
// have an id. None of them throws.

/** The person's vacation / absence request was approved or rejected. */
export async function notifyAbsenceDecision(absenceId: string): Promise<void> {
  try {
    const a = await prisma.absence.findUnique({ where: { id: absenceId }, select: { decidedById: true } });
    if (a?.decidedById) await absenceDecided(absenceId, a.decidedById);
  } catch (e) {
    console.error("notifications: absence decision failed", (e as { code?: string }).code ?? "");
  }
}

/** The person's correction request was approved or rejected. */
export async function notifyCorrectionDecision(correctionId: string): Promise<void> {
  try {
    const c = await prisma.correctionRequest.findUnique({ where: { id: correctionId }, select: { decidedById: true } });
    if (c?.decidedById) await correctionDecided(correctionId, c.decidedById);
  } catch (e) {
    console.error("notifications: correction decision failed", (e as { code?: string }).code ?? "");
  }
}

/** The take-your-leave notice was recorded; the mail carries the PDF letter. */
export async function notifyLeaveNotice(userId: string, year: number, actorId: string): Promise<void> {
  await leaveNotice(userId, year, actorId);
}

// A security notice, not a preference: every other admin hears that the mail
// settings changed, whatever they chose in the notification layer.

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
