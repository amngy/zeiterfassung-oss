// The notification catalogue (#84): every kind a person can be told about, who
// may subscribe to it, its defaults, and how it reads. Pure (no database, no
// environment), so the wording and the rules are unit tested.
//
// Two sources of kinds:
//  - personal kinds, about the person the action concerns (a decision on their
//    request, a change an admin made to their time);
//  - activity kinds for admins: every audit action key (`describeAction` is the
//    one place for their labels), `punch`, and the admin reminders.
//
// `params` of a notification carries small facts only (a day, a year, a count).
// Free text (notes, reasons, decision notes) is never copied there. It is read
// from its own row when the text is rendered or mailed.

import { ACTION_KEYS, CATEGORY_META, describeAction, type AuditCategory } from "@/lib/audit-format";
import {
  absenceDecisionMail,
  correctionDecisionMail,
  genericNotificationMail,
  leaveNoticeMail,
  noDetailMail,
  type MailText,
} from "@/lib/mail/templates";
import { berlinDayKey, formatClock, formatDayKey, formatDays } from "@/lib/time";
import { ABSENCE_LABEL, isAbsenceKind } from "@/lib/time/absence-kinds";

export type EmailMode = "OFF" | "IMMEDIATE" | "DIGEST";
export const EMAIL_MODES: readonly EmailMode[] = ["OFF", "IMMEDIATE", "DIGEST"];

/** Where a kind is listed on the preferences page. */
export type KindGroup = "personal" | "reminder" | "adminReminder" | AuditCategory | "punch";

export interface KindDef {
  key: string;
  /** Who may subscribe: everybody, or administrators only. */
  audience: "all" | "admin";
  group: KindGroup;
  /** Short label on the preferences page. */
  label: string;
  defaults: { inApp: boolean; email: EmailMode };
  /** Cannot be switched off (the employer must be able to show it was delivered). */
  mandatory: boolean;
  /** False: a mail says only that there is a new message, never what it is about. */
  mailDetail: boolean;
  /** An item that asks for action and resolves itself once somebody acted. */
  actionable: boolean;
  /** Shows individual behaviour: carries the works council hint (§ 87 Abs. 1 Nr. 6 BetrVG). */
  behaviour: boolean;
}

const ON: KindDef["defaults"] = { inApp: true, email: "IMMEDIATE" };
const OFF: KindDef["defaults"] = { inApp: false, email: "OFF" };

function personal(key: string, label: string, defaults: KindDef["defaults"], extra: Partial<KindDef> = {}): KindDef {
  return {
    key,
    audience: "all",
    group: "personal",
    label,
    defaults,
    mandatory: false,
    mailDetail: true,
    actionable: false,
    behaviour: false,
    ...extra,
  };
}

const PERSONAL: KindDef[] = [
  personal("absence.decided", "Antrag auf Urlaub oder Abwesenheit entschieden", ON),
  personal("absence.cancelled", "Abwesenheit von der Verwaltung storniert", ON),
  personal("absence.changed_by_admin", "Abwesenheit von der Verwaltung eingetragen oder geändert", ON),
  // Dates and the absent person's name only, never the absence type: the
  // substitute may be covering sick leave.
  personal("absence.substitute", "Als Vertretung eingetragen oder ausgetragen", ON),
  // Dates only, never the absence type or a message text (#93).
  personal("autoreply.failed", "Abwesenheitsnotiz konnte nicht gesetzt werden", ON),
  personal("autoreply.forward_blocked", "Weiterleitung an die Vertretung nicht möglich", ON),
  personal("autoreply.reminder", "Erinnerung: Abwesenheitsnotiz setzen", ON, { group: "reminder" }),
  personal("correction.decided", "Korrekturantrag entschieden", ON),
  personal("entry.changed_by_admin", "Zeiten von der Verwaltung geändert oder nachgetragen", ON),
  personal("leave.booked", "Urlaubskonto von der Verwaltung gebucht", { inApp: true, email: "OFF" }),
  // The employer must be able to show the notice reached the person (§ 7 BUrlG).
  personal("leave.notice", "Hinweis auf Resturlaub", ON, { mandatory: true }),
  personal("reminder.open_entry", "Erinnerung: offener Zeiteintrag", ON, { group: "reminder" }),
  personal("reminder.minijob", "Erinnerung: Aufzeichnungsfrist (Minijob)", ON, { group: "reminder" }),
];

const ADMIN_REMINDERS: KindDef[] = [
  ["reminder.request_overdue", "Erinnerung: Anträge warten auf Entscheidung"],
  ["reminder.remote_punch_review", "Erinnerung: Stempelungen von unterwegs prüfen"],
  ["reminder.minijob.admin", "Erinnerung: Aufzeichnungsfrist (Minijob) bei Mitarbeitenden"],
  ["autoreply.admin", "Abwesenheitsnotiz: Störungen bei Mitarbeitenden"],
].map(([key, label]) => ({
  key: key!,
  audience: "admin" as const,
  group: "adminReminder" as const,
  label: label!,
  defaults: ON,
  mandatory: false,
  mailDetail: true,
  actionable: false,
  behaviour: false,
}));

/** Audit actions an admin hears about by default: new requests, withdrawals, sick days. */
const ACTIVITY_ON = new Set([
  "absence.vacation.request",
  "absence.request",
  "correction.submit",
  "absence.withdraw",
  "absence.sick.record",
]);

/** Requests that wait for a decision; they resolve for every admin once decided. */
const ACTIONABLE = new Set(["absence.vacation.request", "absence.request", "correction.submit"]);

/** Sick-related audit actions: a mail about them carries no details. */
const SICK_ACTIONS = new Set([
  "absence.sick.record",
  "absence.admin.sick",
  "absence.sicknote.confirm",
  "absence.creditback",
]);

/** Kinds that show individual behaviour and need the works council hint. */
const BEHAVIOUR = new Set(["punch", "sso.login"]);

/** An audit action that decides, withdraws or cancels a request: resolves its open items. */
export const RESOLVING_ACTIONS: ReadonlySet<string> = new Set([
  "absence.approve",
  "absence.reject",
  "absence.withdraw",
  "absence.admin.cancel",
  "correction.approve",
  "correction.reject",
]);

const ACTIVITY: KindDef[] = [
  ...ACTION_KEYS.map(
    (key): KindDef => ({
      key,
      audience: "admin",
      group: describeAction(key).category,
      label: describeAction(key).label,
      defaults: ACTIVITY_ON.has(key) ? ON : OFF,
      mandatory: false,
      mailDetail: !SICK_ACTIONS.has(key),
      actionable: ACTIONABLE.has(key),
      behaviour: BEHAVIOUR.has(key),
    }),
  ),
  {
    key: "punch",
    audience: "admin",
    group: "punch",
    label: "Stempelung (Kommen, Gehen, Pause)",
    defaults: OFF,
    mandatory: false,
    mailDetail: true,
    actionable: false,
    behaviour: true,
  },
];

export const KINDS: readonly KindDef[] = [...PERSONAL, ...ADMIN_REMINDERS, ...ACTIVITY];
const BY_KEY = new Map(KINDS.map((k) => [k.key, k]));

export function kindDef(key: string): KindDef | null {
  return BY_KEY.get(key) ?? null;
}

/** Whether a person with this role may subscribe to the kind. */
export function kindAllowed(def: KindDef, role: "ADMIN" | "EMPLOYEE"): boolean {
  return def.audience === "all" || role === "ADMIN";
}

/** The kinds a person sees on their preferences page. */
export function kindsFor(role: "ADMIN" | "EMPLOYEE"): KindDef[] {
  return KINDS.filter((k) => kindAllowed(k, role));
}

/**
 * The two parts of the preferences page: what concerns the person themselves
 * (everyone), and what happens to others and in the company (administrators
 * only). Each part is saved on its own.
 */
export type PreferenceSection = "own" | "admin";

export function sectionOf(def: KindDef): PreferenceSection {
  return def.audience === "all" ? "own" : "admin";
}

/** The kinds of one part of the page for this role; empty for the admin part of an employee. */
export function kindsInSection(section: PreferenceSection, role: "ADMIN" | "EMPLOYEE"): KindDef[] {
  return kindsFor(role).filter((k) => sectionOf(k) === section);
}

export const GROUP_LABEL: Record<KindGroup, string> = {
  personal: "Meine Anträge und Änderungen",
  reminder: "Erinnerungen für mich",
  adminReminder: "Erinnerungen für die Verwaltung",
  punch: "Stempelungen",
  ...Object.fromEntries(Object.entries(CATEGORY_META).map(([k, v]) => [k, v.label])),
} as Record<KindGroup, string>;

/** Display order of the groups. */
export const GROUP_ORDER: KindGroup[] = [
  "personal",
  "reminder",
  "adminReminder",
  "abwesenheit",
  "korrektur",
  "zeit",
  "punch",
  "konto",
  "feiertag",
  "einstellung",
  "system",
];

// ── Rendering ────────────────────────────────────────────────────────────────

/** What a notification points at, loaded when it is shown or mailed. */
export interface RenderTarget {
  absence?: {
    type: string;
    status: string;
    startDate: Date;
    endDate: Date;
    hours: number | null;
    workingDaysCount: number;
  } | null;
  correction?: {
    status: string;
    proposedType: string | null;
    proposedStart: Date | null;
    proposedEnd: Date | null;
    decisionNote: string | null;
  } | null;
  audit?: { action: string; subjectName: string | null; targetType: string; targetId: string | null } | null;
  actorName?: string | null;
  /** The other person of an `absence.substitute` item (the absent employee). */
  personName?: string | null;
}

export interface NotificationLike {
  kind: string;
  params: unknown;
  targetType?: string | null;
  targetId?: string | null;
}

export interface Rendered {
  title: string;
  body?: string;
  /** An internal path. */
  href: string;
}

const GONE = "Der zugehörige Eintrag ist nicht mehr vorhanden.";

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}
function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function dayText(key: string | null): string | null {
  return key && /^\d{4}-\d{2}-\d{2}$/.test(key) ? formatDayKey(key) : null;
}

function period(a: { startDate: Date; endDate: Date }): string {
  const first = formatDayKey(a.startDate.toISOString().slice(0, 10));
  const last = formatDayKey(a.endDate.toISOString().slice(0, 10));
  return first === last ? first : `${first} bis ${last}`;
}

/** "22.12.2026" from a day key. */
function plainDay(key: string | null): string | null {
  const m = key ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(key) : null;
  return m ? `${m[3]}.${m[2]}.${m[1]}` : null;
}

/** "vom 22.12.2026 bis 02.01.2027" / "am 22.12.2026"; null without valid dates. */
function substitutePeriod(p: Record<string, unknown>): string | null {
  const from = plainDay(str(p.from));
  const to = plainDay(str(p.to)) ?? from;
  if (!from || !to) return null;
  return from === to ? `am ${from}` : `vom ${from} bis ${to}`;
}

/**
 * The text of an `absence.substitute` item. It contains the dates, the event
 * and the absent person's name, and nothing else: never the absence type, the
 * note or the sick-note flag.
 */
function substituteText(p: Record<string, unknown>, personName: string | null | undefined): { title: string; body?: string } {
  const when = substitutePeriod(p);
  const who = personName?.trim() || "eine Kollegin oder einen Kollegen";
  switch (p.event) {
    case "assigned":
      return {
        title: "Vertretung eingetragen",
        body: when ? `Sie sind ${when} als Vertretung für ${who} eingetragen.` : `Sie sind als Vertretung für ${who} eingetragen.`,
      };
    case "changed":
      return {
        title: "Vertretung geändert",
        body: when ? `Der Zeitraum Ihrer Vertretung für ${who} ist jetzt ${when}.` : `Der Zeitraum Ihrer Vertretung für ${who} hat sich geändert.`,
      };
    case "removed":
      return {
        title: "Vertretung ausgetragen",
        body: when ? `Sie sind ${when} nicht mehr als Vertretung für ${who} eingetragen.` : `Sie sind nicht mehr als Vertretung für ${who} eingetragen.`,
      };
    case "cancelled":
      return {
        title: "Vertretung entfällt",
        body: when ? `Die Abwesenheit von ${who} ${when} wurde storniert. Sie müssen nicht vertreten.` : `Die Abwesenheit von ${who} wurde storniert. Sie müssen nicht vertreten.`,
      };
    case "unavailable":
      return {
        title: "Vertretung nicht mehr verfügbar",
        body: `Ihre Vertretung für Ihre Abwesenheit${when ? ` ${when}` : ""} ist nicht mehr verfügbar. Bitte wählen Sie eine neue Vertretung.`,
      };
    default:
      return { title: "Vertretung" };
  }
}

/** "vom 22.12.2026 bis 02.01.2027" / "am 22.12.2026" from the `from`/`to` params, or null. */
function paramsPeriod(p: Record<string, unknown>): string | null {
  return substitutePeriod(p);
}

/**
 * The personal out-of-office items (#93). Dates only: never the absence type,
 * the reply text or a mailbox name.
 */
function autoReplyText(kind: string, p: Record<string, unknown>): Rendered {
  const when = paramsPeriod(p);
  switch (kind) {
    case "autoreply.failed":
      return {
        title: "Abwesenheitsnotiz konnte nicht gesetzt werden",
        body: `${when ? `Für Ihre Abwesenheit ${when} ` : "Für Ihre Abwesenheit "}konnte die automatische Antwort nicht eingerichtet werden. Bitte stellen Sie sie in Ihrem E-Mail-Programm selbst ein.`,
        href: "/konto#abwesenheitsnotiz",
      };
    case "autoreply.forward_blocked":
      return {
        title: "Weiterleitung nicht möglich",
        body: `${when ? `Für Ihre Abwesenheit ${when} ` : "Für Ihre Abwesenheit "}werden E-Mails nicht an Ihre Vertretung weitergeleitet, weil deren Adresse nicht für Weiterleitungen freigegeben ist.`,
        href: "/abwesenheit",
      };
    default: {
      const back = plainDay(str(p.back));
      return {
        title: "Abwesenheitsnotiz setzen",
        body: `${when ? `Ihre Abwesenheit ${when} beginnt bald. ` : "Ihre Abwesenheit beginnt bald. "}Bitte richten Sie Ihre automatische Antwort ein${back ? ` (zurück am ${back})` : ""}. Einen Textvorschlag finden Sie unter Mein Konto.`,
        href: "/konto#abwesenheitsnotiz",
      };
    }
  }
}

/** The out-of-office items for administrators. The person is named by id in params and looked up when shown. */
function autoReplyAdminText(p: Record<string, unknown>, personName: string | null | undefined): Rendered {
  const who = personName?.trim() || "einer Person";
  const when = paramsPeriod(p);
  const span = when ? ` (${when})` : "";
  switch (p.event) {
    case "forward_blocked":
      return {
        title: "Weiterleitung nicht freigegeben",
        body: `Die Adresse der Vertretung von ${who} liegt nicht in einer erlaubten Domain${span}. Es wurde keine Weiterleitung eingerichtet.`,
        href: "/admin/abwesenheitsnotiz",
      };
    case "forward_delete_failed":
      return {
        title: "Weiterleitung konnte nicht entfernt werden",
        body: `Die Weiterleitung im Postfach von ${who} besteht noch${span}. Bitte prüfen und ggf. von Hand löschen.`,
        href: "/admin/abwesenheitsnotiz",
      };
    case "release_failed":
      return {
        title: "Postfach konnte nicht bereinigt werden",
        body: `Bei ${who} konnten Abwesenheitsnotiz oder Weiterleitung nicht entfernt werden. Bitte im Postfach prüfen.`,
        href: "/admin/abwesenheitsnotiz",
      };
    default:
      return {
        title: "Abwesenheitsnotiz fehlgeschlagen",
        body: `Die automatische Antwort von ${who} konnte mehrfach nicht gesetzt werden${span}.`,
        href: "/admin/abwesenheitsnotiz",
      };
  }
}

function absenceLabel(type: string): string {
  return isAbsenceKind(type) ? ABSENCE_LABEL[type] : "Abwesenheit";
}

/** A sick absence: never named in a mail. */
export function isSickType(type: string | undefined | null): boolean {
  return type === "SICK" || type === "CHILD_SICK";
}

function correctionSummary(c: NonNullable<RenderTarget["correction"]>): string {
  if (c.proposedStart && c.proposedEnd && c.proposedType) {
    const what = c.proposedType === "BREAK" ? "Pause" : "Arbeit";
    return `${formatDayKey(berlinDayKey(c.proposedStart))}, ${formatClock(c.proposedStart)} bis ${formatClock(c.proposedEnd)} Uhr (${what})`;
  }
  return "Korrektur eines Zeiteintrags";
}

/** Where an activity item leads: the page an admin acts on. */
function activityHref(a: NonNullable<RenderTarget["audit"]>): string {
  switch (a.targetType) {
    case "Absence":
      return "/admin/abwesenheiten";
    case "CorrectionRequest":
      return "/admin/korrekturen";
    case "TimeEntry":
      return "/admin/zeiten";
    case "User":
      return a.targetId && /^[a-z0-9]+$/i.test(a.targetId) ? `/admin/mitarbeitende/${a.targetId}` : "/admin/mitarbeitende";
    case "Setting":
      return "/admin/einstellungen";
    default:
      return "/admin/protokoll";
  }
}

/** Title, body and link of a notification, in German. */
export function render(n: NotificationLike, t: RenderTarget): Rendered {
  const def = kindDef(n.kind);
  const p = obj(n.params);

  switch (n.kind) {
    case "absence.decided":
    case "absence.cancelled":
    case "absence.changed_by_admin": {
      const href = "/abwesenheit";
      const a = t.absence;
      if (!a) return { title: def?.label ?? "Abwesenheit", body: GONE, href };
      const label = absenceLabel(a.type);
      const days = a.hours == null && a.status !== "REJECTED" ? `, ${formatDays(a.workingDaysCount)} Arbeitstage` : "";
      const body = `${period(a)}${days}`;
      if (n.kind === "absence.decided") {
        return { title: `${label} ${a.status === "APPROVED" ? "genehmigt" : "abgelehnt"}`, body, href };
      }
      if (n.kind === "absence.cancelled") return { title: `${label} storniert`, body, href };
      return { title: `${label} ${p.change === "corrected" ? "geändert" : "eingetragen"}`, body: `Durch die Verwaltung: ${body}`, href };
    }
    case "absence.substitute":
      return { ...substituteText(p, t.personName), href: "/abwesenheit" };
    case "autoreply.failed":
    case "autoreply.forward_blocked":
    case "autoreply.reminder":
      return autoReplyText(n.kind, p);
    case "autoreply.admin":
      return autoReplyAdminText(p, t.personName);
    case "correction.decided": {
      const href = "/zeiten";
      const c = t.correction;
      if (!c) return { title: "Korrekturantrag entschieden", body: GONE, href };
      return {
        title: `Korrekturantrag ${c.status === "APPROVED" ? "genehmigt" : "abgelehnt"}`,
        body: correctionSummary(c),
        href,
      };
    }
    case "entry.changed_by_admin": {
      const href = "/zeiten";
      const day = dayText(str(p.day));
      const from = dayText(str(p.from));
      const to = dayText(str(p.to));
      const when = day ?? (from && to && from !== to ? `${from} bis ${to}` : from);
      const title =
        p.change === "removed"
          ? "Zeiteintrag entfernt"
          : p.change === "batch"
            ? "Zeiten nachgetragen"
            : p.change === "batch_reverted"
              ? "Nachtrag zurückgenommen"
              : "Zeiteintrag geändert";
      return { title, body: when ? `Durch die Verwaltung, betrifft ${when}.` : "Durch die Verwaltung.", href };
    }
    case "leave.booked": {
      const year = num(p.year);
      return {
        title: p.change === "reverse" ? "Urlaubsbuchung storniert" : "Urlaubskonto gebucht",
        body: year ? `Die Verwaltung hat Ihr Urlaubskonto ${year} geändert.` : undefined,
        href: "/abwesenheit",
      };
    }
    case "leave.notice": {
      const year = num(p.year);
      return {
        title: year ? `Hinweis auf Ihren Resturlaub ${year}` : "Hinweis auf Ihren Resturlaub",
        body: "Bitte planen Sie Ihren Urlaub rechtzeitig.",
        href: "/abwesenheit",
      };
    }
    case "reminder.open_entry": {
      const day = dayText(str(p.day));
      return {
        title: "Offener Zeiteintrag",
        body: day ? `Der Eintrag vom ${day} ist noch nicht beendet.` : "Ein Eintrag ist noch nicht beendet.",
        href: "/zeiten",
      };
    }
    case "reminder.minijob": {
      const count = num(p.count) ?? 0;
      return {
        title: "Aufzeichnungsfrist läuft",
        body: `${count === 1 ? "Ein Eintrag ist" : `${count} Einträge sind`} noch nicht vollständig aufgezeichnet (spätestens sieben Tage nach dem Arbeitstag, § 17 MiLoG).`,
        href: "/zeiten",
      };
    }
    case "reminder.minijob.admin": {
      const count = num(p.count) ?? 0;
      const people = num(p.people) ?? 0;
      return {
        title: "Aufzeichnungsfrist (Minijob)",
        body: `${count === 1 ? "Ein Eintrag" : `${count} Einträge`} bei ${people === 1 ? "einer Person" : `${people} Personen`} ${count === 1 ? "ist" : "sind"} nicht rechtzeitig aufgezeichnet.`,
        href: "/admin/zeiten",
      };
    }
    case "reminder.request_overdue": {
      const absences = num(p.absences) ?? 0;
      const corrections = num(p.corrections) ?? 0;
      const parts = [
        absences ? `${absences} ${absences === 1 ? "Abwesenheitsantrag" : "Abwesenheitsanträge"}` : null,
        corrections ? `${corrections} ${corrections === 1 ? "Korrekturantrag" : "Korrekturanträge"}` : null,
      ].filter(Boolean);
      return {
        title: "Anträge warten auf Entscheidung",
        body: parts.length ? `${parts.join(" und ")} seit mehreren Tagen offen.` : undefined,
        href: absences ? "/admin/abwesenheiten" : "/admin/korrekturen",
      };
    }
    case "reminder.remote_punch_review": {
      const count = num(p.count) ?? 0;
      return {
        title: "Stempelungen von unterwegs prüfen",
        body: count ? `${count === 1 ? "Eine Stempelung wartet" : `${count} Stempelungen warten`} auf Prüfung.` : undefined,
        href: "/admin/korrekturen",
      };
    }
    case "punch": {
      const kind = str(p.event);
      const what: Record<string, string> = {
        CLOCK_IN: "eingestempelt",
        CLOCK_OUT: "ausgestempelt",
        BREAK_START: "Pause begonnen",
        BREAK_END: "Pause beendet",
      };
      const who = t.actorName ?? "Eine Person";
      return { title: "Stempelung", body: `${who}: ${(kind && what[kind]) || "gestempelt"}`, href: "/admin/zeiten" };
    }
    default: {
      // An audit action.
      const a = t.audit;
      if (!def) return { title: "Meldung", href: "/benachrichtigungen" };
      const label = describeAction(n.kind).label;
      if (!a) return { title: label, body: GONE, href: "/admin/protokoll" };
      const bits = [t.actorName ? `von ${t.actorName}` : null, a.subjectName ? `betrifft ${a.subjectName}` : null].filter(
        Boolean,
      );
      return { title: label, body: bits.length ? bits.join(", ") : undefined, href: activityHref(a) };
    }
  }
}

// ── Mail ─────────────────────────────────────────────────────────────────────

export interface MailContext {
  appName: string;
  /** The recipient's name. */
  name: string;
  /** Absolute link to the page the item leads to. */
  link: string;
}

/**
 * Whether a mail about this notification may name its subject: not for a
 * sick-related kind and not for an absence of type SICK or CHILD_SICK.
 */
export function mayDetail(n: NotificationLike, t: RenderTarget): boolean {
  if (!kindDef(n.kind)?.mailDetail) return false;
  if (t.absence && isSickType(t.absence.type)) return false;
  if (t.audit && SICK_ACTIONS.has(t.audit.action)) return false;
  return true;
}

/** The one line a digest shows for an item; detail-free where a mail must be. */
export function digestLine(n: NotificationLike, t: RenderTarget): { title: string; body?: string } {
  if (!mayDetail(n, t)) return { title: NO_DETAIL_TITLE };
  const r = render(n, t);
  return { title: r.title, body: r.body };
}

export const NO_DETAIL_TITLE = "Neue Meldung in der Zeiterfassung";

/** The mail for one notification. */
export function mailFor(n: NotificationLike, t: RenderTarget, ctx: MailContext): MailText {
  if (!mayDetail(n, t)) return noDetailMail({ appName: ctx.appName, name: ctx.name, link: ctx.link });
  const p = obj(n.params);
  if (n.kind === "absence.decided" && t.absence && isAbsenceKind(t.absence.type)) {
    const a = t.absence;
    return absenceDecisionMail({
      appName: ctx.appName,
      name: ctx.name,
      approved: a.status === "APPROVED",
      typeLabel: ABSENCE_LABEL[a.type as keyof typeof ABSENCE_LABEL],
      period: period(a),
      days: a.hours == null ? formatDays(a.workingDaysCount) : null,
      link: ctx.link,
    });
  }
  if (n.kind === "correction.decided" && t.correction) {
    return correctionDecisionMail({
      appName: ctx.appName,
      name: ctx.name,
      approved: t.correction.status === "APPROVED",
      summary: correctionSummary(t.correction),
      decisionNote: t.correction.decisionNote?.trim() || null,
      link: ctx.link,
    });
  }
  if (n.kind === "leave.notice") {
    return leaveNoticeMail({ appName: ctx.appName, name: ctx.name, year: num(p.year) ?? new Date().getFullYear() });
  }
  const r = render(n, t);
  return genericNotificationMail({ appName: ctx.appName, name: ctx.name, title: r.title, body: r.body ?? null, link: ctx.link });
}

// ── Preferences ──────────────────────────────────────────────────────────────

export interface Preference {
  inApp: boolean;
  email: EmailMode;
}

/**
 * What a person gets for a kind: their stored choice, else the default. A
 * mandatory kind is always on, whatever is stored; a kind the role may not
 * subscribe to is always off.
 */
export function resolvePreference(
  def: KindDef,
  stored: Preference | null | undefined,
  role: "ADMIN" | "EMPLOYEE",
): Preference {
  if (!kindAllowed(def, role)) return { inApp: false, email: "OFF" };
  if (def.mandatory) return { ...def.defaults };
  if (!stored) return { ...def.defaults };
  return { inApp: stored.inApp, email: EMAIL_MODES.includes(stored.email) ? stored.email : def.defaults.email };
}

/** Whether a notification row is worth creating at all. */
export function wantsAnything(p: Preference): boolean {
  return p.inApp || p.email !== "OFF";
}
