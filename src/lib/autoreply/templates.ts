// The text of the out-of-office reply (#93). Pure: two templates ("vacation"
// and "neutral"), each in German and English, each for colleagues (internal)
// and for everybody else (external). The admin may override any of the eight
// texts. Placeholders are filled from a short list of values; there is NO
// placeholder for the absence type, a note or the sick-note flag, so none of
// them can end up in a mailbox.
//
// Every value is HTML-escaped; no user-provided HTML ever passes through. A
// line containing a placeholder whose value is empty is dropped (a reply
// without a substitute simply has no substitute line).

import type { PlannedBlock } from "@/lib/autoreply/plan";
import type { ReplyLanguage, TemplateName, TemplateOverrides, TemplateText } from "@/lib/autoreply/policy";
import type { ExternalAudience, ScheduledReply } from "@/lib/autoreply/types";

export const PLACEHOLDERS = ["name", "bis", "zurueck", "vertretung", "vertretungEmail"] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];

/** Shown on the settings page next to the template fields. */
export const PLACEHOLDER_HELP: Record<Placeholder, string> = {
  name: "Name der Mitarbeiterin oder des Mitarbeiters",
  bis: "letzter Abwesenheitstag",
  zurueck: "Tag der Rückkehr",
  vertretung: "Name der Vertretung",
  vertretungEmail: "E-Mail-Adresse der Vertretung",
};

type Lang = "de" | "en";

export const DEFAULT_TEMPLATES: Record<TemplateName, Record<Lang, TemplateText>> = {
  vacation: {
    de: {
      internal: [
        "Guten Tag,",
        "ich bin bis einschließlich {bis} im Urlaub und ab {zurueck} wieder erreichbar.",
        "In dringenden Fällen wenden Sie sich bitte an {vertretung} ({vertretungEmail}).",
        "Viele Grüße",
        "{name}",
      ].join("\n"),
      external: [
        "Guten Tag,",
        "ich bin bis einschließlich {bis} im Urlaub und ab {zurueck} wieder erreichbar.",
        "In dringenden Fällen wenden Sie sich bitte an {vertretung} ({vertretungEmail}).",
        "Viele Grüße",
        "{name}",
      ].join("\n"),
    },
    en: {
      internal: [
        "Hello,",
        "I am on leave until {bis} (inclusive) and will be back on {zurueck}.",
        "In urgent cases please contact {vertretung} ({vertretungEmail}).",
        "Kind regards",
        "{name}",
      ].join("\n"),
      external: [
        "Hello,",
        "I am on leave until {bis} (inclusive) and will be back on {zurueck}.",
        "In urgent cases please contact {vertretung} ({vertretungEmail}).",
        "Kind regards",
        "{name}",
      ].join("\n"),
    },
  },
  neutral: {
    de: {
      internal: [
        "Guten Tag,",
        "ich bin bis einschließlich {bis} nicht erreichbar und ab {zurueck} wieder für Sie da.",
        "In dringenden Fällen wenden Sie sich bitte an {vertretung} ({vertretungEmail}).",
        "Viele Grüße",
        "{name}",
      ].join("\n"),
      external: [
        "Guten Tag,",
        "ich bin bis einschließlich {bis} nicht erreichbar und ab {zurueck} wieder für Sie da.",
        "In dringenden Fällen wenden Sie sich bitte an {vertretung} ({vertretungEmail}).",
        "Viele Grüße",
        "{name}",
      ].join("\n"),
    },
    en: {
      internal: [
        "Hello,",
        "I am not available until {bis} (inclusive) and will be back on {zurueck}.",
        "In urgent cases please contact {vertretung} ({vertretungEmail}).",
        "Kind regards",
        "{name}",
      ].join("\n"),
      external: [
        "Hello,",
        "I am not available until {bis} (inclusive) and will be back on {zurueck}.",
        "In urgent cases please contact {vertretung} ({vertretungEmail}).",
        "Kind regards",
        "{name}",
      ].join("\n"),
    },
  },
};

/** The text of one template: the admin's override, else the built-in default. */
export function templateText(
  overrides: TemplateOverrides | null | undefined,
  name: TemplateName,
  lang: Lang,
  field: keyof TemplateText,
): string {
  return overrides?.[name]?.[lang]?.[field]?.trim() || DEFAULT_TEMPLATES[name][lang][field];
}

// ── Dates ────────────────────────────────────────────────────────────────────

const MONTHS_EN = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "24.12.2026" (German) or "24 December 2026" (English) from a day key. */
export function formatReplyDate(dayKey: string, lang: Lang): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!m) return "";
  const [, y, mo, d] = m;
  if (lang === "de") return `${d}.${mo}.${y}`;
  return `${Number(d)} ${MONTHS_EN[Number(mo) - 1] ?? ""} ${y}`;
}

// ── Rendering ────────────────────────────────────────────────────────────────

export type PlaceholderValues = Record<Placeholder, string>;

/**
 * Fills the placeholders and returns the lines. A line that holds a placeholder
 * with an empty value is dropped; an unknown `{word}` stays as typed.
 */
export function renderLines(template: string, values: PlaceholderValues): string[] {
  const lines: string[] = [];
  for (const raw of template.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    let dropped = false;
    const filled = line.replace(/\{(\w+)\}/g, (whole, key: string) => {
      if (!(PLACEHOLDERS as readonly string[]).includes(key)) return whole;
      const value = values[key as Placeholder].trim();
      if (!value) dropped = true;
      return value;
    });
    if (!dropped) lines.push(filled);
  }
  return lines;
}

const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]!);
}

/** One `<p>` per line, every character escaped. */
export function linesToHtml(lines: readonly string[]): string {
  return lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("");
}

/** What the person is called and who covers; the only personal values in a reply. */
export interface ReplyPeople {
  name: string;
  substitute: { name: string; email: string } | null;
  /** One extra line (e.g. a team mailbox), appended to every text. */
  note: string | null;
}

export interface ReplyTexts {
  subject: string;
  internalHtml: string;
  externalHtml: string;
  plainTextInternal: string;
  plainTextExternal: string;
}

export function replySubject(language: ReplyLanguage): string {
  return language === "de" ? "Abwesenheitsnotiz" : language === "en" ? "Out of office" : "Abwesenheitsnotiz / Out of office";
}

function valuesFor(block: Pick<PlannedBlock, "lastDayKey" | "returnDayKey">, people: ReplyPeople, lang: Lang): PlaceholderValues {
  return {
    name: people.name,
    bis: formatReplyDate(block.lastDayKey, lang),
    zurueck: formatReplyDate(block.returnDayKey, lang),
    vertretung: people.substitute?.name ?? "",
    vertretungEmail: people.substitute?.email ?? "",
  };
}

/** Lines of one field (internal or external) in the languages asked for. Languages are separated by an empty line. */
function groups(
  block: Pick<PlannedBlock, "neutral" | "lastDayKey" | "returnDayKey">,
  people: ReplyPeople,
  language: ReplyLanguage,
  overrides: TemplateOverrides | null | undefined,
  field: keyof TemplateText,
): string[][] {
  const name: TemplateName = block.neutral ? "neutral" : "vacation";
  const langs: Lang[] = language === "both" ? ["de", "en"] : [language];
  const note = people.note?.replace(/\s+/g, " ").trim();
  return langs.map((lang) => {
    const lines = renderLines(templateText(overrides, name, lang, field), valuesFor(block, people, lang));
    if (note) lines.push(note);
    return lines;
  });
}

/** The three renderings of one field. */
function renderField(groupLines: string[][]): { html: string; text: string } {
  const html = groupLines.map((g) => linesToHtml(g)).join('<p><br></p>');
  const text = groupLines.map((g) => g.join("\n")).join("\n\n");
  return { html, text };
}

/**
 * The texts of a reply for a block. Never includes the absence type, a note of
 * the absence or the sick-note flag: `block` has none of them and the
 * placeholders offer none.
 */
export function buildReplyTexts(args: {
  block: Pick<PlannedBlock, "neutral" | "lastDayKey" | "returnDayKey">;
  people: ReplyPeople;
  language: ReplyLanguage;
  overrides?: TemplateOverrides | null;
}): ReplyTexts {
  const { block, people, language, overrides } = args;
  const internal = renderField(groups(block, people, language, overrides, "internal"));
  const external = renderField(groups(block, people, language, overrides, "external"));
  return {
    subject: replySubject(language),
    internalHtml: internal.html,
    externalHtml: external.html,
    plainTextInternal: internal.text,
    plainTextExternal: external.text,
  };
}

/** The reply to write: dates from the block, texts from the templates. */
export function buildScheduledReply(args: {
  block: PlannedBlock;
  people: ReplyPeople;
  language: ReplyLanguage;
  audience: ExternalAudience;
  overrides?: TemplateOverrides | null;
}): ScheduledReply {
  const t = buildReplyTexts(args);
  return {
    startUtc: args.block.startUtc,
    endUtc: args.block.endUtc,
    subject: t.subject,
    internalHtml: t.internalHtml,
    externalHtml: t.externalHtml,
    // One body for all (Gmail): the internal text when only colleagues get it.
    plainText: args.audience === "none" ? t.plainTextInternal : t.plainTextExternal,
    externalAudience: args.audience,
  };
}

/** HTML to readable text, for previews and for comparing what a mailbox returns with what was written. */
export function htmlToText(html: string): string {
  return html
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, "\n")
    .replace(/<(style|script|head|title)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t\r\f\v]+/g, " ")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n");
}
