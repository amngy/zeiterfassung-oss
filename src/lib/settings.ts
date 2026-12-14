import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { BRAND } from "@/config/brand";
import { prisma } from "@/lib/db";
import { closedMonthSinceMessage, MonthClosingError } from "@/lib/month-closing";
import { berlinDayKey, versionOn, type Versioned } from "@/lib/time";
import type { OvertimeLimits } from "@/lib/time/overtime";
import {
  defaultPayrollExport,
  normalizePayrollExport,
  type PayrollExportSettings,
} from "@/lib/exports/payroll/settings";
import {
  DEFAULT_AUTOREPLY_POLICY,
  normalizeAutoReplyPolicy,
  type AutoReplyPolicy,
} from "@/lib/autoreply/policy";
import {
  DEFAULT_SUBSTITUTE_POLICY,
  normalizeSubstitutePolicy,
  type SubstitutePolicy,
} from "@/lib/substitute-rules";

// Accept either the root client or a transaction client, so a group of settings
// and the audit row that records them can be written in ONE transaction.
type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Configurable working-time rule profile, the thresholds the checks and the
 * Pausenautomatik use. Date-effective (see SettingVersion): a change applies
 * from the day it is given for, and earlier days keep their rules.
 */
export interface RuleProfile {
  maxHoursPerDay: number; // ArbZG §3: 8h, extendable to 10h
  break1AfterHours: number; // > 6h worked …
  break1Minutes: number; // … requires ≥ 30 min
  break2AfterHours: number; // > 9h worked …
  break2Minutes: number; // … requires ≥ 45 min
  minRestHours: number; // ArbZG §5: ≥ 11h rest between days
}

/** The JArbSchG profile, which also has a hard weekly cap (§8: 40 h). */
export interface MinorRuleProfile extends RuleProfile {
  maxHoursPerWeek: number;
}

/**
 * Pausenautomatik: what the system books when the record contains no usable
 * break. Without it two everyday mistakes inflate paid time: a break started
 * and never ended, and a day worked straight through with no break booked.
 *
 * The recorded punches are never rewritten. The break is applied when the
 * timesheet is calculated, reported as its own figure, and raises a hint to
 * enter the real time. §16(2) ArbZG wants the ACTUAL times on file, so this is
 * a stop-gap, not a substitute for a correction.
 */
export interface BreakPolicy {
  /** Master switch. Off → only recorded break time is ever deducted. */
  enabled: boolean;
  /**
   * The break the company books when too little was recorded, in minutes. Never
   * applied BELOW the §4 minimum for the hours worked, so a small value cannot
   * be used to under-deduct; 0 = deduct exactly the statutory minimum.
   */
  fixedMinutes: number;
  /**
   * A break that was started and never ended counts as this many minutes.
   * 0 = leave it uncounted (and unresolved) as before.
   */
  unfinishedBreakMinutes: number;
}

/**
 * What is recorded about HOW a punch arrived. The channel (browser, terminal,
 * NFC, QR) is always kept. The coarse device type of the employee's own device
 * ("iPhone · Safari") is a technical facility suited to monitoring behaviour,
 * §87(1) Nr. 6 BetrVG co-determination and an Art. 13 notice come first, so it
 * is off until the operator switches it on (privacy by default, Art. 25(2)).
 */
export interface PunchPolicy {
  recordDeviceType: boolean;
  /**
   * A day closed by a remote (web) clock-out that ends more than this many
   * minutes over its Soll is shown to admins for review (#32). 0 = off.
   */
  reviewRemoteOvertimeMinutes: number;
  /** Punches older than this many months lose their device type (#34). */
  deviceLabelMonths: number;
}

export interface CorrectionPolicy {
  allowSelfCreate: boolean; // employees may record their own entries
  selfCorrectionRequiresApproval: boolean; // default: true
  lockAfterDays: number; // 0 = disabled; employees' corrections lock N days after the entry
}

/**
 * The calendar feed and read API (#26). Both switches default to off: the
 * feed leaves the application, so colleagues see nothing more than "abwesend"
 * until the operator has agreed otherwise.
 */
export interface CalendarFeedPolicy {
  /** Employees get the team feed instead of only their own absences. */
  teamForEmployees: boolean;
  /** Vacation is labelled "Urlaub"; every other type stays "abwesend". */
  labelVacation: boolean;
}

/**
 * Single sign-on (#25). Only meaningful while a provider is configured; the
 * login code ignores it otherwise, so a leftover "on" can never lock everyone
 * out after SSO was switched off.
 */
export interface SsoPolicy {
  /** Password login stays for administrators (break-glass); everyone else uses SSO. */
  passwordLoginAdminOnly: boolean;
}

/**
 * Reminders and the daily digest (#84). They only run when the cron endpoint
 * is called (README › Benachrichtigungen); the thresholds are read on each run.
 */
export interface NotificationPolicy {
  /** A work entry still open after this many hours (or from an earlier day) is reminded. */
  openEntryHours: number;
  /** A request pending for more than this many working days is reminded to admins. */
  overdueDays: number;
  /** Berlin hour (0 to 23) after which the digest goes out, once a day. */
  digestHour: number;
}

export interface AppSettings {
  companyName: string;
  defaultBundesland: string; // ISO state code, e.g. "NW"
  defaultVacationDays: number; // full-time, 5-day-week entitlement
  carryOverCutoffMonth: number; // 1–12 (e.g. 3 = March)
  carryOverCutoffDay: number; // 1–31 (e.g. 31)
  retentionYears: number; // record retention (operator confirms with advisor)
  auRequiredFromDay: number; // AU/eAU required from day N of sickness
  /** In force today; earlier days may have other versions (getRatingVersions). */
  ruleProfile: RuleProfile;
  minorRuleProfile: MinorRuleProfile; // JArbSchG (stricter, for under-18s)
  breakPolicy: BreakPolicy; // Pausenautomatik
  correctionPolicy: CorrectionPolicy;
  punchPolicy: PunchPolicy;
  overtimeLimits: OvertimeLimits; // Arbeitszeitkonto warnings (#22)
  calendarFeed: CalendarFeedPolicy;
  ssoPolicy: SsoPolicy;
  notificationPolicy: NotificationPolicy;
  /** Payroll export (#20); nested, so it is read with normalizePayrollExport. */
  payrollExport: PayrollExportSettings;
  /** Substitute (Vertretung) on absences; see @/lib/substitute-rules. */
  substitutePolicy: SubstitutePolicy;
  /** Automatic out-of-office reply and forwarding (#93); see @/lib/autoreply/policy. */
  autoReplyPolicy: AutoReplyPolicy;
}

// Sensible legal defaults. The operator can change every value in the admin UI;
// values marked below should be reviewed with a professional.
export const DEFAULT_SETTINGS: AppSettings = {
  companyName: BRAND.appName,
  defaultBundesland: "NW",
  defaultVacationDays: 28,
  carryOverCutoffMonth: 3,
  carryOverCutoffDay: 31,
  retentionYears: 4, // ArbZG/MiLoG ≥2y, social-insurance audits ≈4y → 4 is safer
  auRequiredFromDay: 4, // EFZG §5 default; employer may require earlier
  ruleProfile: {
    maxHoursPerDay: 10,
    break1AfterHours: 6,
    break1Minutes: 30,
    break2AfterHours: 9,
    break2Minutes: 45,
    minRestHours: 11,
  },
  minorRuleProfile: {
    maxHoursPerDay: 8,
    maxHoursPerWeek: 40,
    break1AfterHours: 4.5,
    break1Minutes: 30,
    break2AfterHours: 6,
    break2Minutes: 60,
    minRestHours: 12,
  },
  breakPolicy: {
    // On by default: leaving a legally mandatory break undeducted overstates
    // worked time and the overtime balance, which is the more harmful default of
    // the two. `fixedMinutes: 30` matches the §4 first tier, so out of the box
    // the automatic deduction IS the statutory minimum (30 min above 6 h, 45 min
    // above 9 h), raise it if the company books a longer standard lunch.
    enabled: true,
    fixedMinutes: 30,
    unfinishedBreakMinutes: 30,
  },
  correctionPolicy: {
    allowSelfCreate: true,
    selfCorrectionRequiresApproval: true,
    lockAfterDays: 0,
  },
  punchPolicy: { recordDeviceType: false, reviewRemoteOvertimeMinutes: 60, deviceLabelMonths: 3 },
  overtimeLimits: { capHours: 0, floorHours: 0 },
  calendarFeed: { teamForEmployees: false, labelVacation: false },
  ssoPolicy: { passwordLoginAdminOnly: false },
  notificationPolicy: { openEntryHours: 10, overdueDays: 3, digestHour: 7 },
  payrollExport: defaultPayrollExport(),
  substitutePolicy: { ...DEFAULT_SUBSTITUTE_POLICY },
  autoReplyPolicy: structuredClone(DEFAULT_AUTOREPLY_POLICY),
};

/** The settings that RATE recorded time; they are date-effective. */
export const RATING_KEYS = ["breakPolicy", "ruleProfile", "minorRuleProfile"] as const;
export type RatingKey = (typeof RATING_KEYS)[number];
type SettingKey = Exclude<keyof AppSettings, RatingKey>;

export interface RatingSettings {
  breakPolicy: BreakPolicy;
  ruleProfile: RuleProfile;
  minorRuleProfile: MinorRuleProfile;
}

/** Every version of each rating setting, oldest first. */
export type RatingVersions = { [K in RatingKey]: Versioned<RatingSettings[K]>[] };

/** Only the fields a setting has, laid over its defaults (drops removed ones). */
function shapeLike<T extends object>(defaults: T, value: unknown): T {
  const out = structuredClone(defaults);
  if (isPlainObject(value)) {
    for (const k of Object.keys(defaults) as (keyof T)[]) {
      if (k in value) out[k] = (value as Record<string, unknown>)[k as string] as T[keyof T];
    }
  }
  return out;
}

function dayKeyOf(date: Date): string {
  return berlinDayKey(date, "UTC");
}

/** Load all versions of the rating settings (a handful of rows). */
export async function getRatingVersions(db: Db = prisma): Promise<RatingVersions> {
  const rows = await db.settingVersion.findMany({ orderBy: { effectiveFrom: "asc" } });
  const out: RatingVersions = { breakPolicy: [], ruleProfile: [], minorRuleProfile: [] };
  for (const row of rows) {
    if (!(RATING_KEYS as readonly string[]).includes(row.key)) continue;
    const key = row.key as RatingKey;
    (out[key] as Versioned<unknown>[]).push({
      effectiveFrom: dayKeyOf(row.effectiveFrom),
      value: shapeLike(DEFAULT_SETTINGS[key] as object, row.value),
    });
  }
  return out;
}

/** The rating settings in force on a day; before the first version, the defaults. */
export function ratingOn(versions: RatingVersions, dayKey: string): RatingSettings {
  return {
    breakPolicy: versionOn(versions.breakPolicy, dayKey) ?? DEFAULT_SETTINGS.breakPolicy,
    ruleProfile: versionOn(versions.ruleProfile, dayKey) ?? DEFAULT_SETTINGS.ruleProfile,
    minorRuleProfile: versionOn(versions.minorRuleProfile, dayKey) ?? DEFAULT_SETTINGS.minorRuleProfile,
  };
}

/**
 * Load all settings, overlaying any DB overrides (one row per top-level key)
 * onto the defaults. The rating settings are the versions in force TODAY.
 */
export async function getAppSettings(): Promise<AppSettings> {
  // The "mailTransport" and "autoReplyTransport" rows hold sealed secrets. They are
  // not read here at all, so they can never reach a page or a client component
  // through the settings.
  const [rows, versions] = await Promise.all([
    prisma.setting.findMany({ where: { key: { notIn: ["mailTransport", "autoReplyTransport"] } } }),
    getRatingVersions(),
  ]);
  const result: AppSettings = structuredClone(DEFAULT_SETTINGS);
  const mutable = result as unknown as Record<string, unknown>;
  for (const row of rows) {
    // Rows for keys no longer in AppSettings (e.g. the removed "rounding") and
    // for the versioned rating keys are ignored.
    if (!(row.key in result) || (RATING_KEYS as readonly string[]).includes(row.key)) continue;
    // Nested settings (a map per absence kind): shapeLike only goes one level deep.
    if (row.key === "payrollExport") {
      result.payrollExport = normalizePayrollExport(row.value);
      continue;
    }
    if (row.key === "substitutePolicy") {
      result.substitutePolicy = normalizeSubstitutePolicy(row.value);
      continue;
    }
    if (row.key === "autoReplyPolicy") {
      result.autoReplyPolicy = normalizeAutoReplyPolicy(row.value);
      continue;
    }
    const fallback = mutable[row.key];
    mutable[row.key] = isPlainObject(fallback) ? shapeLike(fallback, row.value) : row.value;
  }
  Object.assign(result, ratingOn(versions, berlinDayKey(new Date())));
  return result;
}

/**
 * Store a rating setting from `effectiveFrom` on. A version for the same day is
 * replaced; earlier days keep the version that was in force for them.
 */
export async function saveRatingVersion<K extends RatingKey>(
  key: K,
  value: RatingSettings[K],
  effectiveFrom: string,
  actorId: string,
  db: Db = prisma,
): Promise<void> {
  // A version re-rates every day from its date on, for everyone.
  const closed = await closedMonthSinceMessage(db, effectiveFrom);
  if (closed) throw new MonthClosingError(closed);
  const day = new Date(`${effectiveFrom}T00:00:00.000Z`);
  await db.settingVersion.upsert({
    where: { key_effectiveFrom: { key, effectiveFrom: day } },
    create: { key, effectiveFrom: day, value: value as object, createdById: actorId },
    update: { value: value as object, createdById: actorId },
  });
}

/** Withdraw a version that has not taken effect yet. */
export async function deleteFutureRatingVersion(
  key: RatingKey,
  effectiveFrom: string,
  db: Db = prisma,
): Promise<boolean> {
  if (effectiveFrom <= berlinDayKey(new Date())) return false;
  const res = await db.settingVersion.deleteMany({
    where: { key, effectiveFrom: new Date(`${effectiveFrom}T00:00:00.000Z`) },
  });
  return res.count > 0;
}

/** A person's exemption from the Pausenautomatik's §4 top-up, as versions. */
export async function getAutoBreakExemptions(
  userId: string,
  db: Db = prisma,
): Promise<Versioned<boolean>[]> {
  const rows = await db.userSettingVersion.findMany({
    where: { userId, key: "exemptFromAutoBreak" },
    orderBy: { effectiveFrom: "asc" },
  });
  return rows.map((r) => ({ effectiveFrom: dayKeyOf(r.effectiveFrom), value: r.value === true }));
}

/** Whether the exemption is in force today, for many people at once (lists). */
export async function autoBreakExemptToday(userIds: string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const today = berlinDayKey(new Date());
  const rows = await prisma.userSettingVersion.findMany({
    where: { userId: { in: userIds }, key: "exemptFromAutoBreak" },
    orderBy: { effectiveFrom: "asc" },
  });
  const byUser = new Map<string, Versioned<boolean>[]>();
  for (const r of rows) {
    const list = byUser.get(r.userId) ?? [];
    list.push({ effectiveFrom: dayKeyOf(r.effectiveFrom), value: r.value === true });
    byUser.set(r.userId, list);
  }
  const out = new Set<string>();
  for (const [id, list] of byUser) if (versionOn(list, today)) out.add(id);
  return out;
}

/** Store the exemption from `effectiveFrom` on (replaces a same-day version). */
export async function setAutoBreakExemption(
  userId: string,
  exempt: boolean,
  effectiveFrom: string,
  actorId: string,
  db: Db = prisma,
): Promise<void> {
  const closed = await closedMonthSinceMessage(db, effectiveFrom, userId);
  if (closed) throw new MonthClosingError(closed);
  const day = new Date(`${effectiveFrom}T00:00:00.000Z`);
  await db.userSettingVersion.upsert({
    where: { userId_key_effectiveFrom: { userId, key: "exemptFromAutoBreak", effectiveFrom: day } },
    create: { userId, key: "exemptFromAutoBreak", effectiveFrom: day, value: exempt, createdById: actorId },
    update: { value: exempt, createdById: actorId },
  });
}

/**
 * Persist a single top-level setting (used by the admin parameter screens).
 * Pass a transaction client as `db` to make several settings and their audit
 * record commit or roll back together.
 */
export async function setSetting<K extends SettingKey>(
  key: K,
  value: AppSettings[K],
  db: Db = prisma,
): Promise<void> {
  await db.setting.upsert({
    where: { key },
    create: { key, value: value as object },
    update: { value: value as object },
  });
}

/**
 * Just the SSO policy: one primary-key read, cheap enough for the login path
 * (getAppSettings also loads the rating versions).
 */
export async function getSsoPolicy(): Promise<SsoPolicy> {
  const row = await prisma.setting.findUnique({ where: { key: "ssoPolicy" } });
  return shapeLike(DEFAULT_SETTINGS.ssoPolicy, row?.value);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
