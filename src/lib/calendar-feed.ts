import { createHash } from "node:crypto";
import { addDaysToKey, parseDayKey } from "@/lib/time";

// ── Calendar feed and read API: what leaves the application (#26) ───────────
//
// Absence types include sickness, care and maternity protection: health data.
// The feed goes to calendar providers (Outlook, Google), so it is built from a
// deliberately small input: a name and a period per event, and a label that is
// only ever "abwesend" or, if the operator allows it, "Urlaub". The type, the
// note, the sick-note flag, hours and status never get this far: callers pass
// them to `absenceLabel` and nothing else, and `FeedSpell` has no field for
// them. Everything here is pure (data in, string out).

export type FeedLabel = "Urlaub" | "abwesend";

/** The one place that decides what an event is called. */
export function absenceLabel(type: string, labelVacation: boolean): FeedLabel {
  return labelVacation && type === "VACATION" ? "Urlaub" : "abwesend";
}

/** One absence as the feed may see it: whose, which days (inclusive), label. */
export interface FeedSpell {
  userId: string;
  name: string;
  /** First day, "YYYY-MM-DD". */
  start: string;
  /** Last day (inclusive), "YYYY-MM-DD". */
  end: string;
  label: FeedLabel;
}

/**
 * Per person, merge spells with the same label that overlap or touch (the next
 * starts on or before the day after the previous ends). Otherwise the boundary
 * between two events would reveal that the type changed there. Half days are
 * not marked, so a half day counts as a whole day.
 */
export function mergeSpells(spells: readonly FeedSpell[]): FeedSpell[] {
  const sorted = [...spells].sort(
    (a, b) =>
      a.userId.localeCompare(b.userId) ||
      a.label.localeCompare(b.label) ||
      a.start.localeCompare(b.start) ||
      a.end.localeCompare(b.end),
  );
  const out: FeedSpell[] = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && last.userId === s.userId && last.label === s.label && s.start <= addDaysToKey(last.end, 1)) {
      if (s.end > last.end) last.end = s.end;
    } else {
      out.push({ ...s });
    }
  }
  // Stable, readable order: by start, then name.
  return out.sort(
    (a, b) => a.start.localeCompare(b.start) || a.name.localeCompare(b.name, "de") || a.userId.localeCompare(b.userId),
  );
}

// ── Window ──────────────────────────────────────────────────────────────────

export const FEED_DAYS_BACK = 30;

/** The same day one year later; 29 February becomes 28 February. */
export function addYearToKey(dayKey: string): string {
  const [y, m, d] = parseDayKey(dayKey);
  const t = new Date(Date.UTC(y + 1, m - 1, d));
  if (t.getUTCMonth() !== m - 1) t.setUTCDate(0);
  return t.toISOString().slice(0, 10);
}

/** 30 days back to 12 months ahead, from today's day key. */
export function feedWindow(todayKey: string): { from: string; to: string } {
  return { from: addDaysToKey(todayKey, -FEED_DAYS_BACK), to: addYearToKey(todayKey) };
}

// ── iCalendar (RFC 5545) ────────────────────────────────────────────────────

const CRLF = "\r\n";
const UID_NAMESPACE = "zeiterfassung:calendar-feed:v1";

/** Escape a TEXT value: backslash, semicolon, comma and line breaks. */
export function escapeIcsText(value: string): string {
  return (
    value
      // Control characters other than the line breaks handled below do not
      // belong in a calendar line.
      .replace(/[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/g, "")
      .replace(/\\/g, "\\\\")
      .replace(/;/g, "\\;")
      .replace(/,/g, "\\,")
      .replace(/\r\n|\r|\n/g, "\\n")
  );
}

/**
 * Fold a content line at 75 octets (RFC 5545 3.1): continuation lines start
 * with one space, which counts towards their 75. Never splits a UTF-8
 * sequence, so umlauts stay intact.
 */
export function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = "";
  let bytes = 0;
  let limit = 75;
  for (const ch of line) {
    const n = encoder.encode(ch).length;
    if (bytes + n > limit) {
      parts.push(current);
      current = "";
      bytes = 0;
      limit = 74;
    }
    current += ch;
    bytes += n;
  }
  parts.push(current);
  return parts.join(CRLF + " ");
}

/** "20261231" from "2026-12-31". */
function basicDate(dayKey: string): string {
  return dayKey.replace(/-/g, "");
}

function stamp(at: Date): string {
  return at.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

/** A stable event id that is not a database id: hash(namespace, user, start, label). */
export function eventUid(spell: Pick<FeedSpell, "userId" | "start" | "label">): string {
  const hash = createHash("sha256")
    .update(`${UID_NAMESPACE}:${spell.userId}:${spell.start}:${spell.label}`)
    .digest("hex")
    .slice(0, 32);
  return `${hash}@zeiterfassung`;
}

export interface IcsOptions {
  calendarName: string;
  now: Date;
}

/** The whole calendar as iCalendar text (CRLF line endings, folded lines). */
export function buildIcs(spells: readonly FeedSpell[], options: IcsOptions): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Zeiterfassung//Abwesenheiten//DE",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(options.calendarName)}`,
  ];
  const dtstamp = stamp(options.now);
  for (const s of mergeSpells(spells)) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${eventUid(s)}`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART;VALUE=DATE:${basicDate(s.start)}`,
      // DTEND of an all-day event is exclusive: the day after the last day.
      `DTEND;VALUE=DATE:${basicDate(addDaysToKey(s.end, 1))}`,
      `SUMMARY:${escapeIcsText(`${s.name} (${s.label})`)}`,
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldIcsLine).join(CRLF) + CRLF;
}

// ── Read API ────────────────────────────────────────────────────────────────

export const API_MAX_DAYS = 366;

export interface ApiAbsence {
  name: string;
  start: string;
  end: string;
  label: FeedLabel;
}

/** The JSON body of GET /api/v1/absences: the same merged spells as the feed. */
export function buildApiPayload(spells: readonly FeedSpell[], from: string, to: string) {
  return {
    from,
    to,
    absences: mergeSpells(spells).map(
      (s): ApiAbsence => ({ name: s.name, start: s.start, end: s.end, label: s.label }),
    ),
  };
}

function isRealDay(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = parseDayKey(value);
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === value;
}

export type RangeResult = { ok: true; from: string; to: string } | { ok: false; error: string };

/** Strict `from`/`to` validation for the API: real days, from <= to, at most 366 days. */
export function validateApiRange(from: string | null, to: string | null): RangeResult {
  if (!isRealDay(from) || !isRealDay(to)) {
    return { ok: false, error: "from und to müssen als Datum JJJJ-MM-TT angegeben werden." };
  }
  if (from > to) return { ok: false, error: "from darf nicht nach to liegen." };
  if (to > addDaysToKey(from, API_MAX_DAYS - 1)) {
    return { ok: false, error: `Der Zeitraum darf höchstens ${API_MAX_DAYS} Tage umfassen.` };
  }
  return { ok: true, from, to };
}
