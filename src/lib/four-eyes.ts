// Four-eyes for an administrator's OWN time and absences.
//
// As soon as another administrator can act (active, second factor set up), an
// admin may not approve, book or directly change their own entries — that is
// what a second pair of eyes is for. A company with a single admin has nobody
// else, so it stays possible there, and the audit row records that it was a
// self-approval.

import { prisma } from "@/lib/db";

export const OWN_DECISION_MESSAGE =
  "Über eigene Zeiten und Abwesenheiten entscheidet eine andere Administratorin oder ein anderer Administrator.";

/** Admins other than `actorId` who could take the decision instead. */
export async function otherActingAdmins(actorId: string): Promise<number> {
  return prisma.user.count({
    where: { role: "ADMIN", active: true, totpEnabledAt: { not: null }, id: { not: actorId } },
  });
}

/**
 * Refuse a decision about one's own record when someone else could take it.
 * Returns whether it is a (permitted) self-decision, for the audit row.
 */
export async function assertNotOwnDecision(
  actorId: string,
  subjectUserId: string,
  fail: (message: string) => Error,
): Promise<{ selfDecided: boolean }> {
  if (actorId !== subjectUserId) return { selfDecided: false };
  if ((await otherActingAdmins(actorId)) > 0) throw fail(OWN_DECISION_MESSAGE);
  return { selfDecided: true };
}
