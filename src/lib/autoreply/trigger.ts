// How the rest of the app reaches the out-of-office sync (#93), without a
// static import: the sync pulls in the absence, user and notification layers,
// and those call back here. Loaded when needed, after the response.

import { afterResponse } from "@/lib/notify/after";

/** Reconcile one employee's mailbox once the response has gone out. Never throws. */
export function syncAutoReplyLater(userId: string, reason: "absence" | "profile" | "reactivate" = "absence"): void {
  afterResponse(async () => (await import("@/lib/autoreply/sync")).syncAutoReply(userId, { reason }));
}

/** Reconcile everybody (a policy or provider change) once the response has gone out. */
export function syncAllAutoRepliesLater(): void {
  afterResponse(async () => (await import("@/lib/autoreply/sync")).syncAllDue(new Date(), { reason: "policy" }));
}

/**
 * Before an account is deactivated or anonymised: switch the reply off and
 * delete the forwarding rule, then drop the state rows. Awaited by the caller
 * so the mailbox is clean before the rows go; a failing mail system never
 * fails the deactivation (the admins are told instead).
 */
export async function releaseAutoReply(userId: string, actorId: string | null, anonymize: boolean): Promise<void> {
  try {
    await (await import("@/lib/autoreply/sync")).releaseUser(userId, { actorId, anonymize });
  } catch (e) {
    console.error("autoreply: release failed", (e as { code?: string }).code ?? "");
  }
}
