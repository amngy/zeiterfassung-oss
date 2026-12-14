// The words of the Mein Konto card for the out-of-office reply (#93): the state
// line and the forwarding line, built from the employee's preview. Server-side
// only (it formats dates); the card itself is a client component.

import { EXTERNAL_AUDIENCES } from "@/lib/autoreply/types";
import { narrowerAudience } from "@/lib/autoreply/policy";
import type { AutoReplyPreview } from "@/lib/autoreply/queries";
import { AUDIENCE_LABEL, LANGUAGE_LABEL } from "@/lib/autoreply/labels";
import { formatDayKey } from "@/lib/time/format";
import { berlinDayKey } from "@/lib/time/tz";
import type { AutoReplyCardProps } from "./autoreply-card";

export type StateTone = "neutral" | "warning" | "danger" | "lime";

/** What the employee sees about the reply right now. */
export function replyStateLine(p: AutoReplyPreview): { text: string; tone: StateTone } {
  const state = p.state;
  const block = p.block;
  switch (state.kind) {
    case "MANUAL":
      return { text: "Sie haben die Notiz selbst geändert – die App greift nicht ein.", tone: "warning" };
    case "ERROR":
      return {
        text: `Die Eintragung ist fehlgeschlagen${state.lastErrorCode ? ` (Fehlercode ${state.lastErrorCode})` : ""}. Die App versucht es erneut.`,
        tone: "danger",
      };
    case "ACTIVE":
      return {
        text: state.endUtc
          ? `Die Notiz ist aktiv, Rückkehr am ${formatDayKey(berlinDayKey(state.endUtc))}.`
          : "Die Notiz ist aktiv.",
        tone: "lime",
      };
    case "SCHEDULED":
      return {
        text: state.startUtc
          ? `Die Notiz ist geplant ab ${formatDayKey(berlinDayKey(state.startUtc))}.`
          : "Die Notiz ist geplant.",
        tone: "neutral",
      };
    default:
      if (!p.effective.enabled) return { text: "Die Notiz ist ausgeschaltet.", tone: "neutral" };
      if (block) {
        return {
          text: `Nächste Notiz: ${formatDayKey(block.fromKey)} bis ${formatDayKey(block.toKey)}.`,
          tone: "neutral",
        };
      }
      return { text: "Derzeit ist keine Abwesenheit mit Notiz geplant.", tone: "neutral" };
  }
}

/** The forwarding of the next absence, in one line, or null when none applies. */
export function forwardingLine(p: AutoReplyPreview): string | null {
  const f = p.forward;
  if (!f || !f.requested) return null;
  switch (f.blockedBy) {
    case "policy":
      return "Die Weiterleitung an die Vertretung ist vom Admin nicht erlaubt.";
    case "provider":
      return "Der Mailanbieter unterstützt keine Weiterleitung. Die Vertretung wird nicht eingetragen.";
    case "domain":
      return "Die Adresse der Vertretung liegt nicht in einer erlaubten Domain. Es wird nicht weitergeleitet.";
    default:
      return f.target ? `Während der nächsten Abwesenheit werden E-Mails an ${f.target} weitergeleitet.` : null;
  }
}

/** The props of the Mein Konto card, from the employee's preview. */
export function autoReplyCardProps(p: AutoReplyPreview): AutoReplyCardProps {
  const audienceOptions = EXTERNAL_AUDIENCES.filter((a) => narrowerAudience(a, p.policy.maxExternalAudience) === a).map((a) => ({
    value: a,
    label: AUDIENCE_LABEL[a],
  }));
  const text = p.text && p.block ? p.text : null;
  return {
    enabled: p.effective.enabled,
    language: p.profile.language ?? "",
    externalAudience: p.profile.externalAudience ?? "",
    substituteNote: p.profile.substituteNote ?? "",
    languageDefault: `Standard der Firma: ${LANGUAGE_LABEL[p.policy.defaultLanguage]}`,
    audienceDefault: `Standard der Firma: ${AUDIENCE_LABEL[p.policy.maxExternalAudience]}`,
    audienceOptions,
    state: replyStateLine(p),
    forwarding: forwardingLine(p),
    preview: text
      ? {
          subject: text.subject,
          internal: text.internal,
          external: p.effective.audience === "none" ? null : text.external,
          note: p.effective.enabled
            ? "Der Text der nächsten Notiz, so wie er ins Postfach geschrieben wird."
            : "So sähe der Text aus, wenn Sie die Notiz einschalten.",
        }
      : null,
  };
}
