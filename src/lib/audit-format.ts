// Human-friendly presentation of audit-log entries for the admin "Protokoll"
// view. Pure (no DB, no React), so it is unit-testable and all German and
// timezone formatting stays in one place.
//
// The trail stores technical action keys ("user.deactivate") and raw JSON
// snapshots. This module translates every known action into a German label
// and category, and each payload into a short summary of what changed.

import {
  berlinDayKey,
  formatClock,
  formatDayKey,
  formatDays,
} from "@/lib/time";
import { ABSENCE_LABEL, isAbsenceKind } from "@/lib/time/absence-kinds";
import { getPayrollTarget } from "@/lib/exports/payroll/registry";
import { isPayrollTargetId } from "@/lib/exports/payroll/settings";
import { LEAVE_BOOKING_LABEL, type LeaveBookingKind } from "@/lib/time/leave-bookings";

/** Minimal shape the view-model builder needs from an audit row. */
export interface AuditRowInput {
  id: string;
  createdAt: Date;
  action: string;
  actorName: string | null;
  subjectName: string | null;
  oldValue: unknown;
  newValue: unknown;
  reason: string | null;
}

/**
 * A fully pre-formatted log row, ready to hand to a client component. Every
 * field is a plain string (or null) so it serializes cleanly and all
 * date/timezone formatting stays on the server.
 */
export interface AuditRowView {
  id: string;
  dateLabel: string; // "Mo, 16.06.2026"
  timeLabel: string; // "08:30"
  category: AuditCategory;
  categoryLabel: string;
  actionLabel: string;
  tone: BadgeTone;
  actorName: string;
  subjectName: string | null;
  detail: AuditDetail;
  reason: string | null;
}

/** Build the display view-model for one audit row. */
export function toAuditRowView(row: AuditRowInput): AuditRowView {
  const { label, category } = describeAction(row.action);
  const meta = CATEGORY_META[category];
  return {
    id: row.id,
    dateLabel: formatDayKey(berlinDayKey(row.createdAt)),
    timeLabel: formatClock(row.createdAt),
    category,
    categoryLabel: meta.label,
    actionLabel: label,
    tone: DESTRUCTIVE.has(row.action) ? "danger" : meta.tone,
    actorName: row.actorName ?? "System",
    subjectName: row.subjectName,
    detail: summarizeDetail(row.action, row.oldValue, row.newValue),
    reason: row.reason,
  };
}

// ── Categories ───────────────────────────────────────────────────────────────

export type AuditCategory =
  | "zeit"
  | "korrektur"
  | "abwesenheit"
  | "konto"
  | "feiertag"
  | "einstellung"
  | "system";

// Kept in sync with the tones supported by <Badge>.
export type BadgeTone =
  | "neutral"
  | "teal"
  | "lime"
  | "warning"
  | "danger"
  | "info";

export interface CategoryMeta {
  label: string;
  tone: BadgeTone;
}

export const CATEGORY_META: Record<AuditCategory, CategoryMeta> = {
  zeit: { label: "Zeiterfassung", tone: "teal" },
  korrektur: { label: "Korrekturen", tone: "info" },
  abwesenheit: { label: "Abwesenheiten", tone: "lime" },
  konto: { label: "Konten", tone: "warning" },
  feiertag: { label: "Feiertage", tone: "info" },
  einstellung: { label: "Einstellungen", tone: "neutral" },
  system: { label: "System", tone: "neutral" },
};

// Actions whose outcome is a removal / deactivation / rejection. These are
// tinted red regardless of their category, so a scan of the log surfaces them.
const DESTRUCTIVE = new Set<string>([
  "correction.reject",
  "absence.reject",
  "absence.admin.cancel",
  "leave.reverse",
  "timeentry.batch-revert",
  "timeentry.bulk_no_break_revert",
  "user.deactivate",
  "user.anonymize",
  "user.2fa.disable",
  "user.2fa.reset",
  "user.pin.remove",
  "sso.unlinked",
  "sso.refused",
  "holiday.delete",
  "retention.purge",
  "token.calendar.revoke",
  "token.api.revoke",
]);

// ── Action → friendly label + category ───────────────────────────────────────

interface ActionMeta {
  label: string;
  category: AuditCategory;
}

const ACTIONS: Record<string, ActionMeta> = {
  // Zeiterfassung
  "timeentry.create": { label: "Eintrag angelegt", category: "zeit" },
  "timeentry.correct": { label: "Eintrag korrigiert", category: "zeit" },
  "timeentry.break-remove": { label: "Pause entfernt (laut Angabe)", category: "zeit" },
  "timeentry.remove": { label: "Eintrag aus der Wertung genommen", category: "zeit" },
  "timeentry.resolve-open": { label: "Offenen Eintrag abgeschlossen", category: "zeit" },
  "timeentry.batch-apply": { label: "Zeiten nachgetragen", category: "zeit" },
  "timeentry.batch-create": { label: "Eintrag nachgetragen", category: "zeit" },
  "timeentry.batch-revert": { label: "Nachtrag zurückgenommen", category: "zeit" },
  "timeentry.bulk_no_break": { label: "Keine Pause bestätigt (Sammelaktion)", category: "zeit" },
  "timeentry.bulk_no_break_revert": { label: "Keine Pause bestätigt, zurückgenommen (Sammelaktion)", category: "zeit" },
  "punch.review": { label: "Stempelung von unterwegs geprüft", category: "zeit" },

  // Korrekturen
  "correction.submit": { label: "Korrektur beantragt", category: "korrektur" },
  "correction.approve": { label: "Korrektur genehmigt", category: "korrektur" },
  "correction.reject": { label: "Korrektur abgelehnt", category: "korrektur" },

  // Abwesenheiten
  "absence.vacation.request": { label: "Urlaub beantragt", category: "abwesenheit" },
  "absence.request": { label: "Abwesenheit beantragt", category: "abwesenheit" },
  "absence.sick.record": { label: "Krankmeldung erfasst", category: "abwesenheit" },
  "absence.approve": { label: "Abwesenheit genehmigt", category: "abwesenheit" },
  "absence.reject": { label: "Abwesenheit abgelehnt", category: "abwesenheit" },
  "absence.withdraw": { label: "Abwesenheit zurückgezogen", category: "abwesenheit" },
  "absence.creditback": { label: "Urlaub gutgeschrieben (§ 9 BUrlG)", category: "abwesenheit" },
  "absence.sicknote.confirm": { label: "AU vermerkt", category: "abwesenheit" },
  "absence.admin.vacation": { label: "Urlaub eingetragen (Verwaltung)", category: "abwesenheit" },
  "absence.admin.sick": { label: "Krankheit eingetragen (Verwaltung)", category: "abwesenheit" },
  "absence.admin.create": { label: "Abwesenheit eingetragen (Verwaltung)", category: "abwesenheit" },
  "absence.admin.correct": { label: "Abwesenheit korrigiert (Verwaltung)", category: "abwesenheit" },
  "absence.admin.cancel": { label: "Abwesenheit storniert (Verwaltung)", category: "abwesenheit" },
  "absence.substitute.change": { label: "Vertretung geändert", category: "abwesenheit" },
  "absence.forwarding.change": { label: "Weiterleitung geändert", category: "abwesenheit" },
  "autoreply.profile": { label: "Abwesenheitsnotiz eingestellt", category: "abwesenheit" },
  "autoreply.set": { label: "Abwesenheitsnotiz gesetzt", category: "abwesenheit" },
  "autoreply.clear": { label: "Abwesenheitsnotiz entfernt", category: "abwesenheit" },
  "autoreply.manual": { label: "Abwesenheitsnotiz von Hand gesetzt (nicht überschrieben)", category: "abwesenheit" },
  "autoreply.forward.set": { label: "E-Mail-Weiterleitung eingerichtet", category: "abwesenheit" },
  "autoreply.forward.clear": { label: "E-Mail-Weiterleitung entfernt", category: "abwesenheit" },
  "absence.recount": { label: "Urlaubstage neu berechnet", category: "abwesenheit" },
  "user.entitlement.update": { label: "Urlaubsanspruch geändert", category: "abwesenheit" },
  "user.carryover.remind": { label: "Urlaubshinweis versendet", category: "abwesenheit" },
  "leave.reminder": { label: "Urlaubshinweis dokumentiert", category: "abwesenheit" },
  "leave.book": { label: "Urlaubskonto gebucht", category: "abwesenheit" },
  "leave.reverse": { label: "Urlaubsbuchung storniert", category: "abwesenheit" },
  "vacation.rollover": { label: "Jahresabschluss Urlaub", category: "abwesenheit" },

  // Konten
  "user.create": { label: "Konto angelegt", category: "konto" },
  "user.update": { label: "Stammdaten geändert", category: "konto" },
  "user.schedule.add": { label: "Arbeitszeitmodell hinzugefügt", category: "konto" },
  "user.schedule.update": { label: "Arbeitszeitmodell geändert", category: "konto" },
  "user.activate": { label: "Konto aktiviert", category: "konto" },
  "user.deactivate": { label: "Konto deaktiviert", category: "konto" },
  "user.password.reset": { label: "Passwort zurückgesetzt", category: "konto" },
  "user.password.reset.request": { label: "Passwort-Link angefordert", category: "konto" },
  "user.password.reset.self": { label: "Passwort über Link neu gesetzt", category: "konto" },
  "user.invite.sent": { label: "Einladung versendet", category: "konto" },
  "user.invite.accepted": { label: "Einladung angenommen", category: "konto" },
  "user.password.change": { label: "Passwort geändert", category: "konto" },
  "user.substitute.default": { label: "Standardvertretung geändert", category: "konto" },
  "user.anonymize": { label: "Konto anonymisiert (DSGVO)", category: "konto" },
  "user.2fa.enable": { label: "Zwei-Faktor-Anmeldung eingerichtet", category: "konto" },
  "user.2fa.device": { label: "Zwei-Faktor: neues Gerät eingerichtet", category: "konto" },
  "user.2fa.disable": { label: "Zwei-Faktor-Anmeldung abgeschaltet", category: "konto" },
  "user.2fa.reset": { label: "Zwei-Faktor-Anmeldung zurückgesetzt", category: "konto" },
  "user.2fa.recovery.use": { label: "Anmeldung mit Wiederherstellungscode", category: "konto" },
  "user.2fa.recovery.renew": { label: "Wiederherstellungscodes neu erzeugt", category: "konto" },
  "user.pin.set": { label: "Terminal-PIN vergeben", category: "konto" },
  "user.pin.remove": { label: "Terminal-PIN entfernt", category: "konto" },
  "sso.login": { label: "Anmeldung per Single Sign-on", category: "konto" },
  "sso.linked": { label: "Single-Sign-on-Konto verknüpft", category: "konto" },
  "sso.unlinked": { label: "Single-Sign-on-Verknüpfung gelöst", category: "konto" },
  "sso.refused": { label: "Single-Sign-on-Anmeldung abgelehnt", category: "konto" },

  // Feiertage
  "holiday.seed": { label: "Feiertage importiert", category: "feiertag" },
  "holiday.gifted.add": { label: "Sonderfrei hinzugefügt", category: "feiertag" },
  "holiday.delete": { label: "Feiertag entfernt", category: "feiertag" },

  // Einstellungen
  "settings.general": { label: "Einstellungen · Allgemein", category: "einstellung" },
  "settings.rounding": { label: "Einstellungen · Rundung", category: "einstellung" },
  "settings.breakPolicy": { label: "Einstellungen · Pausenautomatik", category: "einstellung" },
  "settings.ruleProfile": { label: "Einstellungen · Regelprofil", category: "einstellung" },
  "settings.minorRuleProfile": { label: "Einstellungen · Jugendregelprofil", category: "einstellung" },
  "settings.correctionPolicy": { label: "Einstellungen · Korrekturregeln", category: "einstellung" },
  "settings.punchPolicy": { label: "Einstellungen · Stempeln", category: "einstellung" },
  "settings.overtimeLimits": { label: "Einstellungen · Grenzen Arbeitszeitkonto", category: "einstellung" },
  "settings.ssoPolicy": { label: "Einstellungen · Anmeldung", category: "einstellung" },
  "settings.calendarFeed": { label: "Einstellungen · Kalender-Abo", category: "einstellung" },
  "settings.notificationPolicy": { label: "Einstellungen · Benachrichtigungen", category: "einstellung" },
  "settings.substitutePolicy": { label: "Einstellungen · Vertretung", category: "einstellung" },
  "settings.autoReplyPolicy": { label: "Einstellungen · Abwesenheitsnotiz", category: "einstellung" },
  "settings.autoReplyTransport": { label: "Einstellungen · Abwesenheitsnotiz: Verbindung", category: "einstellung" },
  "settings.autoReplyTest": { label: "Einstellungen · Abwesenheitsnotiz: Verbindung getestet", category: "einstellung" },
  "settings.payrollExport": { label: "Einstellungen · Lohnexport", category: "einstellung" },
  "token.calendar.create": { label: "Kalender-Abo eingerichtet", category: "konto" },
  "token.calendar.rotate": { label: "Kalender-Abo erneuert", category: "konto" },
  "token.calendar.revoke": { label: "Kalender-Abo entfernt", category: "konto" },
  "token.api.create": { label: "API-Token erstellt", category: "einstellung" },
  "token.api.revoke": { label: "API-Token widerrufen", category: "einstellung" },
  "overtime.start": { label: "Arbeitszeitkonto eingerichtet", category: "zeit" },
  "overtime.book": { label: "Arbeitszeitkonto gebucht", category: "zeit" },
  "overtime.reverse": { label: "Buchung im Arbeitszeitkonto storniert", category: "zeit" },
  "overtime.carry-forward": { label: "Saldovortrag im Arbeitszeitkonto", category: "system" },
  "month.close": { label: "Monat abgeschlossen", category: "zeit" },
  "month.reopen": { label: "Monat wieder geöffnet", category: "zeit" },
  "payroll.export": { label: "Lohnexport erzeugt", category: "zeit" },

  // Terminals (QR-Code am Eingang)
  "terminal.create": { label: "Terminal angelegt", category: "einstellung" },
  "terminal.pair-code": { label: "Kopplungslink für Terminal erzeugt", category: "einstellung" },
  "terminal.pair": { label: "Terminal gekoppelt", category: "einstellung" },
  "terminal.activate": { label: "Terminal aktiviert", category: "einstellung" },
  "terminal.deactivate": { label: "Terminal deaktiviert", category: "einstellung" },
  "terminal.pin.on": { label: "Stempeln mit PIN am Terminal eingeschaltet", category: "einstellung" },
  "terminal.pin.off": { label: "Stempeln mit PIN am Terminal ausgeschaltet", category: "einstellung" },

  // System
  "retention.purge": { label: "Abgelaufene Daten gelöscht (Aufbewahrung)", category: "system" },
};

/** Every audit action key the app knows (the notification catalogue builds on it). */
export const ACTION_KEYS: readonly string[] = Object.keys(ACTIONS);

/** Turn a raw dotted action key into a readable "Foo · Bar" fallback label. */
function prettifyAction(action: string): string {
  return action
    .split(".")
    .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join(" · ");
}

/** Friendly label + category for an action key, with graceful fallbacks. */
export function describeAction(action: string): ActionMeta {
  const known = ACTIONS[action];
  if (known) return known;
  if (action.startsWith("settings."))
    return { label: prettifyAction(action), category: "einstellung" };
  return { label: prettifyAction(action), category: "system" };
}

// ── Small value helpers (Prisma JSON columns are typed `unknown`) ─────────────

function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}
function asStr(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}
function asNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function asBool(v: unknown): boolean | null {
  return typeof v === "boolean" ? v : null;
}

// ── German label helpers ─────────────────────────────────────────────────────

const ROLE_DE: Record<string, string> = {
  ADMIN: "Administrator:in",
  EMPLOYEE: "Mitarbeiter:in",
};
const STATUS_DE: Record<string, string> = {
  PENDING: "beantragt",
  APPROVED: "genehmigt",
  REJECTED: "abgelehnt",
  WITHDRAWN: "zurückgezogen",
  CANCELLED: "storniert",
};
const FRACTION_DE: Record<string, string> = {
  FULL: "ganzer Tag",
  HALF: "halber Tag",
};
const BUNDESLAND_DE: Record<string, string> = {
  BW: "Baden-Württemberg",
  BY: "Bayern",
  BE: "Berlin",
  BB: "Brandenburg",
  HB: "Bremen",
  HH: "Hamburg",
  HE: "Hessen",
  MV: "Mecklenburg-Vorpommern",
  NI: "Niedersachsen",
  NW: "Nordrhein-Westfalen",
  RP: "Rheinland-Pfalz",
  SL: "Saarland",
  SN: "Sachsen",
  ST: "Sachsen-Anhalt",
  SH: "Schleswig-Holstein",
  TH: "Thüringen",
};
const WEEKDAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const WEEKDAY_DE = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

/** "16.06.2026", day key without the weekday prefix ("Mo, "). */
function shortDate(dayKey: string): string {
  return formatDayKey(dayKey).slice(4);
}

/** A German date range from two day keys: "15.06.2026–19.06.2026". */
function dateRange(from: string | null, to: string | null): string | null {
  if (!from) return null;
  if (!to || to === from) return shortDate(from);
  return `${shortDate(from)}–${shortDate(to)}`;
}

/** Plain number in German notation (37.5 → "37,5", 40 → "40"). */
function numDe(n: number): string {
  return Number.isInteger(n) ? String(n) : String(n).replace(".", ",");
}

function boolDe(v: unknown): string {
  const b = asBool(v);
  return b === null ? "—" : b ? "Ja" : "Nein";
}

/** A day count with the correct singular/plural noun: "1 Tag", "5 Tage". */
function daysLabel(n: number): string {
  return `${formatDays(n)} ${n === 1 ? "Tag" : "Tage"}`;
}

/** "vor 01.01.2022 · 120 Zeiteinträge, 3 Abwesenheiten, …", counts only. */
function retentionText(v: unknown): string | undefined {
  const o = asObj(v);
  const cutoff = o && asStr(o.cutoff);
  if (!o || !cutoff) return undefined;
  const parts = (
    [
      ["timeEntries", "Zeiteinträge"],
      ["clockEvents", "Stempelereignisse"],
      ["corrections", "Korrekturanträge"],
      ["absences", "Abwesenheiten"],
      ["vacationYears", "Urlaubskontoeinträge"],
      ["auditEntries", "Protokolleinträge"],
      ["notifications", "Benachrichtigungen"],
    ] as const
  ).map(([k, label]) => `${asNum(o[k]) ?? 0} ${label}`);
  const devices = asNum(o.deviceLabels);
  if (devices) parts.push(`${devices} Gerätetypen entfernt`);
  return `vor ${shortDate(cutoff)} · ${parts.join(", ")}`;
}

// ── Change summary ───────────────────────────────────────────────────────────

/**
 * A rendered description of what an entry changed. `from`/`to` produce a
 * struck-through "before → after" pair; `text` is a single descriptive line.
 * An empty object means "nothing worth showing" (the label + reason suffice).
 */
export interface AuditDetail {
  from?: string;
  to?: string;
  text?: string;
}

/** Render a {type,start,end} time-entry snapshot as "Arbeit 16.06.2026 08:00–17:00". */
function entryLabel(v: unknown): string | undefined {
  const o = asObj(v);
  const startS = o && asStr(o.start);
  if (!o || !startS) return undefined;
  const start = new Date(startS);
  const endS = asStr(o.end);
  const end = endS ? new Date(endS) : null;
  const kind = o.type === "BREAK" ? "Pause" : "Arbeit";
  return `${kind} ${shortDate(berlinDayKey(start))} ${formatClock(start)}–${
    end ? formatClock(end) : "offen"
  }${asBool(o.noBreak) ? " · ohne Pause" : ""}`;
}

/** "15.06.2026–19.06.2026 · 5 Tage" from a {from,to,days} payload. */
function rangeWithDays(v: unknown): string | undefined {
  const o = asObj(v);
  if (!o) return undefined;
  const range = dateRange(asStr(o.from), asStr(o.to));
  const days = asNum(o.days);
  const hours = asNum(o.hours);
  const dl = hours !== null ? `${numDe(hours)} h` : days !== null ? daysLabel(days) : null;
  if (range && dl) return `${range} · ${dl}`;
  return range ?? dl ?? undefined;
}

/** "Urlaub · 20.07.2026 – 06.08.2026 · 14 Tage", one side of a correction. */
function absenceLabel(v: unknown): string | undefined {
  const o = asObj(v);
  if (!o) return undefined;
  const type = asStr(o.type);
  const kind = isAbsenceKind(type) ? ABSENCE_LABEL[type] : null;
  const rest = rangeWithDays(v);
  return [kind, rest].filter(Boolean).join(" · ") || undefined;
}

/** "ab 01.07.2026 · 40 h/Woche (Mo 8 · Di 8 · Mi 8 · Do 8 · Fr 8)". */
function scheduleText(v: unknown): string | undefined {
  const o = asObj(v);
  if (!o) return undefined;
  const parts: string[] = [];
  const eff = asStr(o.effectiveFrom);
  if (eff) parts.push(`ab ${shortDate(eff)}`);
  const hours = asObj(o.hours);
  let weekly = asNum(o.weekly);
  if (weekly === null && hours) {
    weekly = WEEKDAY_KEYS.reduce((sum, k) => sum + (asNum(hours[k]) ?? 0), 0);
  }
  if (weekly !== null) parts.push(`${numDe(weekly)} h/Woche`);
  const head = parts.join(" · ");
  if (hours) {
    const breakdown = WEEKDAY_KEYS.map((k, i) => {
      const h = asNum(hours[k]) ?? 0;
      return h > 0 ? `${WEEKDAY_DE[i]} ${numDe(h)}` : null;
    })
      .filter((x): x is string => x !== null)
      .join(" · ");
    if (breakdown) return head ? `${head} (${breakdown})` : `(${breakdown})`;
  }
  return head || undefined;
}

interface FieldSpec {
  key: string;
  label: string;
  format: (v: unknown) => string;
}

const strOrDash = (v: unknown) => asStr(v) ?? "—";
const roleOrDash = (v: unknown) => {
  const s = asStr(v);
  return s ? ROLE_DE[s] ?? s : "—";
};
const bundeslandOrDash = (v: unknown) => {
  const s = asStr(v);
  return s ? BUNDESLAND_DE[s] ?? s : "—";
};
const daysOrDash = (v: unknown) => {
  const n = asNum(v);
  return n !== null ? formatDays(n) : "—";
};

const USER_FIELDS: FieldSpec[] = [
  { key: "name", label: "Name", format: strOrDash },
  { key: "email", label: "E-Mail", format: strOrDash },
  { key: "role", label: "Rolle", format: roleOrDash },
  { key: "bundesland", label: "Bundesland", format: bundeslandOrDash },
  { key: "isMinijob", label: "Minijob", format: boolDe },
  { key: "exemptFromTimeRecording", label: "Von der Zeiterfassung befreit", format: boolDe },
  { key: "exemptFromAutoBreak", label: "Ohne automatischen Pausenabzug", format: boolDe },
  { key: "personnelNumber", label: "Personalnummer", format: strOrDash },
  { key: "paidHourly", label: "Stundenlohn", format: boolDe },
  { key: "excludeFromPayrollExport", label: "Vom Lohnexport ausgenommen", format: boolDe },
];

const dateOrDash = (v: unknown) => {
  const s = asStr(v);
  return s ? shortDate(s) : "—";
};

const ENTITLEMENT_FIELDS: FieldSpec[] = [
  { key: "vacationDaysPerYear", label: "Urlaubstage/Jahr", format: daysOrDash },
  // Older rows only: the carry-over is a per-year booking now.
  { key: "vacationCarryOverDays", label: "Übertrag", format: daysOrDash },
  { key: "isSchwerbehindert", label: "Schwerbehindert", format: boolDe },
  { key: "schwerbehindertFrom", label: "Schwerbehindert ab", format: dateOrDash },
  { key: "schwerbehindertTo", label: "Schwerbehindert bis", format: dateOrDash },
];

/** List only the fields that actually changed, as "Feld: alt → neu". */
function diffFields(
  oldValue: unknown,
  newValue: unknown,
  specs: FieldSpec[],
): string | undefined {
  const o = asObj(oldValue) ?? {};
  const n = asObj(newValue) ?? {};
  const parts = specs
    .map((s) => {
      const before = s.format(o[s.key]);
      const after = s.format(n[s.key]);
      return before === after ? null : `${s.label}: ${before} → ${after}`;
    })
    .filter((x): x is string => x !== null);
  return parts.length ? parts.join(" · ") : undefined;
}

function createUserText(v: unknown): string | undefined {
  const o = asObj(v);
  if (!o) return undefined;
  const parts: string[] = [];
  const name = asStr(o.name);
  if (name) parts.push(name);
  const email = asStr(o.email);
  if (email) parts.push(email);
  const role = asStr(o.role);
  if (role) parts.push(ROLE_DE[role] ?? role);
  const weekly = asNum(o.weeklyHours);
  if (weekly !== null) parts.push(`${numDe(weekly)} h/Woche`);
  // After a DSGVO anonymisation the name and the e-mail both hold the same
  // redaction marker; printing it twice reads like a bug. Collapse repeats.
  const shown = parts.filter((p, i) => p !== parts[i - 1]);
  return shown.length ? shown.join(" · ") : undefined;
}

function holidaySeedText(v: unknown): string | undefined {
  const o = asObj(v);
  if (!o) return undefined;
  const code = asStr(o.region);
  const region = code ? BUNDESLAND_DE[code] ?? code : "bundesweit";
  const year = asNum(o.year);
  const created = asNum(o.created) ?? 0;
  const holidayWord = created === 1 ? "Feiertag" : "Feiertage";
  return `${region}${year !== null ? ` ${year}` : ""} · ${created} ${holidayWord}`;
}

function holidayText(v: unknown): string | undefined {
  const o = asObj(v);
  if (!o) return undefined;
  const parts: string[] = [];
  const dayKey = asStr(o.dayKey);
  if (dayKey) parts.push(shortDate(dayKey));
  const name = asStr(o.name);
  if (name) parts.push(name);
  const fraction = asStr(o.fraction);
  if (fraction) parts.push(FRACTION_DE[fraction] ?? fraction);
  if (asBool(o.recurringAnnually)) parts.push("jährlich");
  return parts.length ? parts.join(" · ") : undefined;
}

/** Appended when the only admin decided their own request (four-eyes not possible). */
const SELF_DECIDED = " (eigener Antrag, keine zweite Verwaltung)";

function selfDecided(v: unknown): boolean {
  const o = asObj(v);
  return !!o && asBool(o.selfDecided) === true;
}

function statusChange(oldValue: unknown, newValue: unknown): AuditDetail {
  const o = asObj(oldValue);
  const n = asObj(newValue);
  const from = o && asStr(o.status);
  const to = n && asStr(n.status);
  const toLabel = to ? STATUS_DE[to] ?? to : undefined;
  return {
    from: from ? STATUS_DE[from] ?? from : undefined,
    to: toLabel && selfDecided(newValue) ? `${toLabel}${SELF_DECIDED}` : toLabel,
  };
}

/** "Zusätzliche Tage · +2 Tage", a leave booking with its signed effect. */
function bookingLabel(kind: unknown, days: unknown): string | undefined {
  const k = asStr(kind);
  const d = asNum(days);
  const label = k && k in LEAVE_BOOKING_LABEL ? LEAVE_BOOKING_LABEL[k as LeaveBookingKind] : k;
  const amount = d === null ? null : `${d > 0 ? "+" : d < 0 ? "−" : ""}${daysLabel(Math.abs(d))}`;
  return [label, amount].filter(Boolean).join(" · ") || undefined;
}

/** "gilt ab 01.12.2026" / "geplante Änderung ab 01.01.2027 zurückgenommen". */
function settingsText(v: unknown): string | undefined {
  const o = asObj(v);
  if (!o) return undefined;
  const withdrawn = asStr(o.withdrawn);
  if (withdrawn) return `Geplante Änderung ab ${shortDate(withdrawn)} zurückgenommen`;
  const from = asStr(o.effectiveFrom);
  return from ? `Gilt ab ${shortDate(from)}` : undefined;
}

/** "DATEV LODAS" for a stored target id; "kein Export" for none, the raw value for an unknown one. */
function payrollTargetLabel(v: unknown): string {
  const id = asStr(v);
  if (!id || id === "none") return "kein Export";
  return isPayrollTargetId(id) ? (getPayrollTarget(id)?.label ?? id) : id;
}

/** What a save of the payroll export settings changed, in a line. */
function payrollSettingsText(oldValue: unknown, newValue: unknown): string | undefined {
  const o = asObj(oldValue);
  const n = asObj(newValue);
  if (!n) return undefined;
  const parts: string[] = [];
  const before = o ? payrollTargetLabel(o.target) : null;
  const after = payrollTargetLabel(n.target);
  parts.push(before !== null && before !== after ? `Ziel: ${before} → ${after}` : `Ziel: ${after}`);
  const changed = (key: string) => JSON.stringify(o?.[key]) !== JSON.stringify(n[key]);
  if (o) {
    if (changed("datev")) parts.push("DATEV-Angaben geändert");
    if (changed("csv")) parts.push("CSV-Format geändert");
    if (changed("wageTypes")) parts.push("Lohnarten geändert");
    if (changed("absences")) parts.push("Abwesenheitsarten geändert");
  }
  return parts.join(" · ");
}

/** "2026-06 · DATEV LODAS · 12 Mitarbeitende", what an export wrote. */
function payrollExportText(v: unknown): string | undefined {
  const o = asObj(v);
  if (!o) return undefined;
  const month = asStr(o.month);
  const count = asNum(o.employees);
  const parts = [
    month ? formatDayKeyMonth(month) : null,
    payrollTargetLabel(o.target),
    count !== null ? `${count} ${count === 1 ? "Mitarbeiter:in" : "Mitarbeitende"}` : null,
  ].filter(Boolean);
  return parts.join(" · ");
}

/** "2026-06" → "06/2026" */
function formatDayKeyMonth(month: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  return m ? `${m[2]}/${m[1]}` : month;
}

/** Build the change summary for one audit row. */
export function summarizeDetail(
  action: string,
  oldValue: unknown,
  newValue: unknown,
): AuditDetail {
  switch (action) {
    case "timeentry.create":
    case "timeentry.batch-create":
    case "correction.submit":
      return { to: entryLabel(newValue) };
    case "timeentry.correct":
    case "timeentry.resolve-open":
      return { from: entryLabel(oldValue), to: entryLabel(newValue) };
    case "timeentry.batch-apply": {
      const o = asObj(newValue);
      const range = o ? dateRange(asStr(o.from), asStr(o.to)) : null;
      const days = o ? asNum(o.days) : null;
      const hours = o ? asNum(o.netHours) : null;
      const parts = [
        range,
        days !== null ? daysLabel(days) : null,
        hours !== null ? `${numDe(Math.round(hours * 100) / 100)} h` : null,
      ].filter(Boolean);
      return { text: parts.length ? parts.join(" · ") : undefined };
    }
    case "timeentry.batch-revert": {
      const n = asObj(newValue);
      const count = n ? asNum(n.reverted) : null;
      return { text: count !== null ? `${count} ${count === 1 ? "Eintrag" : "Einträge"} zurückgenommen` : undefined };
    }
    case "timeentry.bulk_no_break": {
      const o = asObj(newValue);
      const range = o ? dateRange(asStr(o.fromKey), asStr(o.toKey)) : null;
      const shifts = o ? asNum(o.shifts) : null;
      const minutes = o ? asNum(o.minutes) : null;
      const parts = [
        range,
        shifts !== null ? `${shifts} ${shifts === 1 ? "Schicht" : "Schichten"}` : null,
        minutes !== null ? `${numDe(minutes)} Min. Pausenabzug entfallen` : null,
      ].filter(Boolean);
      return { text: parts.length ? parts.join(" · ") : undefined };
    }
    case "timeentry.bulk_no_break_revert": {
      const o = asObj(newValue);
      const reverted = o ? asNum(o.reverted) : null;
      const skipped = o ? asNum(o.skipped) : null;
      const parts = [
        reverted !== null ? `${reverted} ${reverted === 1 ? "Eintrag" : "Einträge"} zurückgenommen` : null,
        skipped ? `${skipped} bereits geändert, übersprungen` : null,
      ].filter(Boolean);
      return { text: parts.length ? parts.join(" · ") : undefined };
    }
    case "correction.approve":
    case "correction.reject":
      return selfDecided(newValue) ? { text: `Entschieden${SELF_DECIDED}` } : {};
    case "timeentry.break-remove":
    case "timeentry.remove":
      return { from: entryLabel(oldValue) };

    case "absence.vacation.request":
    case "absence.request": {
      const base = absenceLabel(newValue);
      const o = asObj(newValue);
      const halfCount =
        (o && asBool(o.halfDayStart) ? 1 : 0) + (o && asBool(o.halfDayEnd) ? 1 : 0);
      const suffix =
        halfCount === 0 ? "" : halfCount === 1 ? " · mit halbem Tag" : " · mit halben Tagen";
      return { text: base ? `${base}${suffix}` : undefined };
    }
    case "absence.sick.record": {
      const base = rangeWithDays(newValue);
      const o = asObj(newValue);
      const note = o ? asBool(o.sickNoteOnFile) : null;
      const suffix = note === null ? "" : note ? " · AU liegt vor" : " · ohne AU";
      return { text: base ? `${base}${suffix}` : undefined };
    }
    case "absence.admin.vacation":
    case "absence.admin.sick":
    case "absence.admin.create": {
      const base = absenceLabel(newValue);
      return { text: base && selfDecided(newValue) ? `${base}${SELF_DECIDED}` : base };
    }
    case "absence.sicknote.confirm":
      return { from: "ohne AU", to: "AU liegt vor" };
    // A correction is only legible as a before/after pair: which range and which
    // type the record used to be, and what it is now.
    case "absence.admin.correct":
      return { from: absenceLabel(oldValue), to: absenceLabel(newValue) };
    case "absence.admin.cancel":
      return { from: absenceLabel(oldValue), to: "storniert" };
    case "absence.recount": {
      const o = asObj(oldValue);
      const n = asObj(newValue);
      const before = o && asNum(o.days);
      const after = n && asNum(n.days);
      return {
        from: typeof before === "number" ? daysLabel(before) : undefined,
        to: typeof after === "number" ? daysLabel(after) : undefined,
      };
    }
    case "absence.approve":
    case "absence.reject":
      return statusChange(oldValue, newValue);
    case "absence.creditback": {
      const o = asObj(oldValue);
      const n = asObj(newValue);
      const before = o && asNum(o.days);
      const after = n && asNum(n.days);
      return {
        from: typeof before === "number" ? daysLabel(before) : undefined,
        to: typeof after === "number" ? daysLabel(after) : undefined,
      };
    }

    case "user.create":
      return { text: createUserText(newValue) };
    case "user.update": {
      const diff = diffFields(oldValue, newValue, USER_FIELDS);
      const n = asObj(newValue);
      const from = n ? asStr(n.exemptFromAutoBreakFrom) : null;
      // The exemption is date-effective: say from when the new setting rates.
      return {
        text:
          diff && from
            ? diff.replace(/(Ohne automatischen Pausenabzug: \S+ → \S+)/, `$1 ab ${shortDate(from)}`)
            : diff,
      };
    }
    case "user.entitlement.update":
      return { text: diffFields(oldValue, newValue, ENTITLEMENT_FIELDS) };
    case "leave.book": {
      const n = asObj(newValue);
      const year = n ? asNum(n.year) : null;
      const b = n ? bookingLabel(n.kind, n.days) : undefined;
      return { text: [year !== null ? String(year) : null, b].filter(Boolean).join(" · ") || undefined };
    }
    case "leave.reverse": {
      const o = asObj(oldValue);
      return { from: o ? bookingLabel(o.kind, o.days) : undefined, to: "storniert" };
    }
    case "leave.reminder": {
      const n = asObj(newValue);
      const year = n ? asNum(n.year) : null;
      const days = n ? asNum(n.days) : null;
      const parts = [
        year !== null ? `für ${year}` : null,
        days !== null ? `${daysLabel(days)} offen` : null,
      ].filter(Boolean);
      return { text: parts.length ? parts.join(" · ") : undefined };
    }
    case "vacation.rollover": {
      const o = asObj(oldValue);
      const n = asObj(newValue);
      const year = o ? asNum(o.year) : null;
      const carry = n ? asNum(n.carryOver) : null;
      const parts = [
        year !== null ? `${year} abgeschlossen` : null,
        carry !== null && year !== null ? `${daysLabel(carry)} nach ${year + 1} übertragen` : null,
        n && asBool(n.reminderDocumented) === false ? "ohne dokumentierten Urlaubshinweis" : null,
      ].filter(Boolean);
      return { text: parts.length ? parts.join(" · ") : undefined };
    }
    case "user.schedule.add":
    case "user.schedule.update":
      return { text: scheduleText(newValue) };
    case "user.activate":
    case "user.deactivate": {
      const o = asObj(oldValue);
      const n = asObj(newValue);
      const before = o ? asBool(o.active) : null;
      const after = n ? asBool(n.active) : null;
      const de = (b: boolean | null) => (b === null ? undefined : b ? "aktiv" : "inaktiv");
      return { from: de(before), to: de(after) };
    }

    case "holiday.seed":
      return { text: holidaySeedText(newValue) };
    case "holiday.gifted.add":
      return { text: holidayText(newValue) };
    case "holiday.delete":
      return { text: holidayText(oldValue) };
    case "retention.purge":
      return { text: retentionText(newValue) };

    case "settings.payrollExport":
      return { text: payrollSettingsText(oldValue, newValue) };
    case "payroll.export":
      return { text: payrollExportText(newValue) };
    case "settings.calendarFeed": {
      const n = asObj(newValue);
      if (!n) return {};
      return {
        text: `Team-Kalender für Mitarbeitende: ${boolDe(n.teamForEmployees)} · Urlaub benennen: ${boolDe(n.labelVacation)}`,
      };
    }
    case "settings.ssoPolicy": {
      const n = asObj(newValue);
      if (!n) return {};
      return { text: `Passwort-Login nur für Administration: ${boolDe(n.passwordLoginAdminOnly)}` };
    }
    case "settings.substitutePolicy": {
      const n = asObj(newValue);
      const v = n ? asStr(n.vacation) : null;
      const label = v === "required" ? "Pflicht" : v === "optional" ? "freiwillig" : v === "off" ? "aus" : null;
      return label ? { text: `Vertretung bei Urlaub: ${label}` } : {};
    }
    case "absence.substitute.change":
    case "user.substitute.default": {
      const o = asObj(oldValue);
      const n = asObj(newValue);
      // Only ids are logged (names would outlive an anonymisation), so the
      // detail says whether somebody was named, not who.
      const named = (v: Record<string, unknown> | null) => (v ? (asStr(v.substituteUserId) ? "Vertretung eingetragen" : "keine Vertretung") : undefined);
      return { from: named(o), to: named(n) };
    }
    case "settings.notificationPolicy": {
      const n = asObj(newValue);
      if (!n) return {};
      return {
        text: `Offener Eintrag ab ${asNum(n.openEntryHours)} h · Anträge überfällig nach ${asNum(n.overdueDays)} Arbeitstagen · Zusammenfassung ab ${asNum(n.digestHour)} Uhr`,
      };
    }
    case "token.api.create":
    case "token.api.revoke":
    case "token.calendar.create":
    case "token.calendar.rotate":
    case "token.calendar.revoke": {
      const label = asStr(asObj(action.endsWith("revoke") ? oldValue : newValue)?.label);
      return { text: label ?? undefined };
    }

    // No meaningful payload, the label (and reason, where present) says it all:
    // absence.withdraw, user.password.*, user.carryover.remind, user.anonymize.
    // Versioned settings say from when they apply.
    default:
      return action.startsWith("settings.") ? { text: settingsText(newValue) } : {};
  }
}
