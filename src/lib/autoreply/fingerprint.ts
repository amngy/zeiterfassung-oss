// The fingerprint of a reply (#93): what the app remembers about what it wrote,
// so the next reconcile can tell its own reply from one the employee set by
// hand. A hash of status, window, texts and audience, never the text itself.
// The text is compared as plain text with the whitespace collapsed, because
// Exchange wraps the HTML it stores and Gmail only keeps plain text.

import { createHash } from "node:crypto";
import { htmlToText } from "@/lib/autoreply/templates";
import type { AutoReplyProviderKind, CurrentReply, ScheduledReply } from "@/lib/autoreply/types";

const flat = (text: string) => text.replace(/\s+/g, " ").trim();

function hash(parts: unknown): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

/** Gmail stores one plain-text body; Graph and the fake keep both HTML texts. */
function singleBody(kind: AutoReplyProviderKind): boolean {
  return kind === "google";
}

/** The fingerprint of a reply as the app writes it. */
export function replyFingerprint(kind: AutoReplyProviderKind, reply: ScheduledReply): string {
  return singleBody(kind)
    ? hash(["scheduled", reply.startUtc.toISOString(), reply.endUtc.toISOString(), flat(reply.plainText), reply.externalAudience])
    : hash([
        "scheduled",
        reply.startUtc.toISOString(),
        reply.endUtc.toISOString(),
        flat(htmlToText(reply.internalHtml)),
        flat(htmlToText(reply.externalHtml)),
        reply.externalAudience,
      ]);
}

/** The same fingerprint computed from what the mailbox returns; null when it is not a scheduled reply. */
export function currentFingerprint(kind: AutoReplyProviderKind, current: CurrentReply): string | null {
  if (current.status !== "scheduled" || !current.startUtc || !current.endUtc) return null;
  const audience = current.externalAudience ?? "all";
  return singleBody(kind)
    ? hash(["scheduled", current.startUtc.toISOString(), current.endUtc.toISOString(), flat(current.plainText ?? ""), audience])
    : hash([
        "scheduled",
        current.startUtc.toISOString(),
        current.endUtc.toISOString(),
        flat(htmlToText(current.internalHtml ?? "")),
        flat(htmlToText(current.externalHtml ?? "")),
        audience,
      ]);
}

/**
 * A mailbox whose reply does nothing: off, or scheduled and already over. The
 * app may write over it. A reply that is always on, or running or waiting for
 * its start, is somebody's and is only touched when it is the app's own.
 */
export function isInert(current: CurrentReply, now: Date): boolean {
  if (current.status === "disabled") return true;
  return current.status === "scheduled" && !!current.endUtc && current.endUtc.getTime() <= now.getTime();
}

/** The mailbox holds exactly what the app wrote last. */
export function matchesFingerprint(kind: AutoReplyProviderKind, current: CurrentReply, fingerprint: string | null): boolean {
  return fingerprint !== null && currentFingerprint(kind, current) === fingerprint;
}
