import { prisma } from "@/lib/db";
import { absenceDecided, correctionDecided, leaveNotice } from "@/lib/notify/events";

// The mail notifications of decisions and notices now live in the notification
// layer (@/lib/notify): they are catalogue kinds with preferences, an inbox item
// and the same rules as before (no mail with sick-leave details, none to
// inactive or anonymised accounts, none when an admin decided their own
// request). These functions stay as thin entry points for callers that only
// have an id. None of them throws.

/** The person's vacation / absence request was approved or rejected. */
export async function notifyAbsenceDecision(absenceId: string): Promise<void> {
  const a = await prisma.absence.findUnique({ where: { id: absenceId }, select: { decidedById: true } });
  if (a?.decidedById) await absenceDecided(absenceId, a.decidedById);
}

/** The person's correction request was approved or rejected. */
export async function notifyCorrectionDecision(correctionId: string): Promise<void> {
  const c = await prisma.correctionRequest.findUnique({ where: { id: correctionId }, select: { decidedById: true } });
  if (c?.decidedById) await correctionDecided(correctionId, c.decidedById);
}

/** The take-your-leave notice was recorded; the mail carries the PDF letter. */
export async function notifyLeaveNotice(userId: string, year: number, actorId: string): Promise<void> {
  await leaveNotice(userId, year, actorId);
}
