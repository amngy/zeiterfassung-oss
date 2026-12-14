"use server";

import { revalidatePath } from "next/cache";
import type { Prisma } from "@/generated/prisma/client";
import { requireActiveUser } from "@/lib/session";
import { deleteFutureRatingVersion, saveRatingVersion, setSetting, type RatingKey } from "@/lib/settings";
import { writeAudit } from "@/lib/audit";
import { MonthClosingError } from "@/lib/month-closing";
import { savePayrollExportSettings } from "@/lib/exports/payroll/save";
import { prisma } from "@/lib/db";
import {
  generalSettingsSchema,
  ruleProfileSchema,
  minorRuleProfileSchema,
  breakPolicySchema,
  correctionPolicySchema,
  effectiveFromSchema,
  punchPolicySchema,
  overtimeLimitsSchema,
  calendarFeedSchema,
  ssoPolicySchema,
  notificationPolicySchema,
  substitutePolicySchema,
} from "@/lib/validation/settings";

// Every save below writes its settings AND its audit record in one
// prisma.$transaction, so a save is all-or-nothing and always audited. Separate
// transactions could commit half a rule set with no audit row.
//
// The upserts are awaited sequentially: an interactive transaction is a single
// connection, so concurrent writes would only queue and risk a deadlock.

export interface SettingsState {
  ok?: boolean;
  message?: string;
  error?: string;
  /** Every problem found, where a section can have several (payroll export). */
  errors?: string[];
  section?: string;
}

async function requireAdmin() {
  const admin = await requireActiveUser();
  if (admin.role !== "ADMIN") throw new Error("forbidden");
  return admin;
}

function refresh(): void {
  revalidatePath("/admin/einstellungen");
}

function num(formData: FormData, key: string): unknown {
  return formData.get(key);
}

/** Company-wide parameters (each stored as its own top-level Setting key). */
export async function saveGeneralAction(
  _prev: SettingsState | undefined,
  formData: FormData,
): Promise<SettingsState> {
  const admin = await requireAdmin();
  const parsed = generalSettingsSchema.safeParse({
    companyName: formData.get("companyName"),
    defaultBundesland: formData.get("defaultBundesland"),
    defaultVacationDays: num(formData, "defaultVacationDays"),
    carryOverCutoffMonth: num(formData, "carryOverCutoffMonth"),
    carryOverCutoffDay: num(formData, "carryOverCutoffDay"),
    retentionYears: num(formData, "retentionYears"),
    auRequiredFromDay: num(formData, "auRequiredFromDay"),
  });
  if (!parsed.success) return { section: "general", error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };

  const d = parsed.data;
  await prisma.$transaction(async (tx) => {
    await setSetting("companyName", d.companyName, tx);
    await setSetting("defaultBundesland", d.defaultBundesland, tx);
    await setSetting("defaultVacationDays", d.defaultVacationDays, tx);
    await setSetting("carryOverCutoffMonth", d.carryOverCutoffMonth, tx);
    await setSetting("carryOverCutoffDay", d.carryOverCutoffDay, tx);
    await setSetting("retentionYears", d.retentionYears, tx);
    await setSetting("auRequiredFromDay", d.auRequiredFromDay, tx);
    await audit(tx, admin.id, "settings.general", d);
  });
  refresh();
  return { section: "general", ok: true, message: "Allgemeine Einstellungen gespeichert." };
}

function ruleFields(formData: FormData) {
  return {
    maxHoursPerDay: num(formData, "maxHoursPerDay"),
    break1AfterHours: num(formData, "break1AfterHours"),
    break1Minutes: num(formData, "break1Minutes"),
    break2AfterHours: num(formData, "break2AfterHours"),
    break2Minutes: num(formData, "break2Minutes"),
    minRestHours: num(formData, "minRestHours"),
  };
}

/**
 * Store a rating setting as a version from its "gültig ab" day. Earlier days
 * keep the rules they were rated with; the audit row says from when.
 */
async function saveVersion<K extends RatingKey>(
  section: K,
  formData: FormData,
  parse: () => { success: true; data: unknown } | { success: false; error: { issues: { message: string }[] } },
  label: string,
): Promise<SettingsState> {
  const admin = await requireAdmin();
  const from = effectiveFromSchema.safeParse(formData.get("effectiveFrom"));
  if (!from.success) return { section, error: "Bitte angeben, ab wann die Änderung gilt." };
  const parsed = parse();
  if (!parsed.success) return { section, error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  try {
    await prisma.$transaction(async (tx) => {
      await saveRatingVersion(section, parsed.data as never, from.data, admin.id, tx);
      await audit(tx, admin.id, `settings.${section}`, { ...(parsed.data as object), effectiveFrom: from.data });
    });
  } catch (e) {
    if (e instanceof MonthClosingError) return { section, error: e.message };
    throw e;
  }
  refresh();
  const de = from.data.split("-").reverse().join(".");
  return { section, ok: true, message: `${label} gespeichert, gilt ab ${de}.` };
}

export async function saveRuleProfileAction(
  _prev: SettingsState | undefined,
  formData: FormData,
): Promise<SettingsState> {
  return saveVersion("ruleProfile", formData, () => ruleProfileSchema.safeParse(ruleFields(formData)), "Regelprofil");
}

export async function saveMinorRuleProfileAction(
  _prev: SettingsState | undefined,
  formData: FormData,
): Promise<SettingsState> {
  return saveVersion(
    "minorRuleProfile",
    formData,
    () =>
      minorRuleProfileSchema.safeParse({ ...ruleFields(formData), maxHoursPerWeek: num(formData, "maxHoursPerWeek") }),
    "Jugendregelprofil",
  );
}

export async function saveBreakPolicyAction(
  _prev: SettingsState | undefined,
  formData: FormData,
): Promise<SettingsState> {
  return saveVersion(
    "breakPolicy",
    formData,
    () =>
      breakPolicySchema.safeParse({
        enabled: formData.get("enabled") === "on",
        fixedMinutes: num(formData, "fixedMinutes"),
        unfinishedBreakMinutes: num(formData, "unfinishedBreakMinutes"),
      }),
    "Pausenautomatik",
  );
}

/** Withdraw a planned (not yet effective) version of a rating setting. */
export async function deletePlannedVersionAction(formData: FormData): Promise<void> {
  const admin = await requireAdmin();
  const key = String(formData.get("key") ?? "") as RatingKey;
  const effectiveFrom = String(formData.get("withdrawFrom") ?? "");
  if (!["breakPolicy", "ruleProfile", "minorRuleProfile"].includes(key)) return;
  await prisma.$transaction(async (tx) => {
    if (await deleteFutureRatingVersion(key, effectiveFrom, tx)) {
      await audit(tx, admin.id, `settings.${key}`, { withdrawn: effectiveFrom });
    }
  });
  refresh();
}

export async function saveCorrectionPolicyAction(
  _prev: SettingsState | undefined,
  formData: FormData,
): Promise<SettingsState> {
  const admin = await requireAdmin();
  const parsed = correctionPolicySchema.safeParse({
    allowSelfCreate: formData.get("allowSelfCreate") === "on",
    selfCorrectionRequiresApproval: formData.get("selfCorrectionRequiresApproval") === "on",
    lockAfterDays: num(formData, "lockAfterDays"),
  });
  if (!parsed.success) return { section: "correctionPolicy", error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  await prisma.$transaction(async (tx) => {
    await setSetting("correctionPolicy", parsed.data, tx);
    await audit(tx, admin.id, "settings.correctionPolicy", parsed.data);
  });
  refresh();
  return { section: "correctionPolicy", ok: true, message: "Korrekturregeln gespeichert." };
}

export async function savePunchPolicyAction(
  _prev: SettingsState | undefined,
  formData: FormData,
): Promise<SettingsState> {
  const admin = await requireAdmin();
  const parsed = punchPolicySchema.safeParse({
    recordDeviceType: formData.get("recordDeviceType") === "on",
    reviewRemoteOvertimeMinutes: num(formData, "reviewRemoteOvertimeMinutes"),
    deviceLabelMonths: num(formData, "deviceLabelMonths"),
  });
  if (!parsed.success) return { section: "punchPolicy", error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  await prisma.$transaction(async (tx) => {
    await setSetting("punchPolicy", parsed.data, tx);
    await audit(tx, admin.id, "settings.punchPolicy", parsed.data);
  });
  refresh();
  return { section: "punchPolicy", ok: true, message: "Stempeleinstellungen gespeichert." };
}

export async function saveOvertimeLimitsAction(
  _prev: SettingsState | undefined,
  formData: FormData,
): Promise<SettingsState> {
  const admin = await requireAdmin();
  const parsed = overtimeLimitsSchema.safeParse({
    capHours: num(formData, "capHours"),
    floorHours: num(formData, "floorHours"),
  });
  if (!parsed.success) return { section: "overtimeLimits", error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  await prisma.$transaction(async (tx) => {
    await setSetting("overtimeLimits", parsed.data, tx);
    await audit(tx, admin.id, "settings.overtimeLimits", parsed.data);
  });
  refresh();
  return { section: "overtimeLimits", ok: true, message: "Grenzen des Arbeitszeitkontos gespeichert." };
}

export async function saveCalendarFeedAction(
  _prev: SettingsState | undefined,
  formData: FormData,
): Promise<SettingsState> {
  const admin = await requireAdmin();
  const parsed = calendarFeedSchema.safeParse({
    teamForEmployees: formData.get("teamForEmployees") === "on",
    labelVacation: formData.get("labelVacation") === "on",
  });
  if (!parsed.success) return { section: "calendarFeed", error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  await prisma.$transaction(async (tx) => {
    await setSetting("calendarFeed", parsed.data, tx);
    await audit(tx, admin.id, "settings.calendarFeed", parsed.data);
  });
  refresh();
  return { section: "calendarFeed", ok: true, message: "Kalender-Einstellungen gespeichert." };
}

/** "Passwort-Login nur für Administration" (#25). */
export async function saveSsoPolicyAction(
  _prev: SettingsState | undefined,
  formData: FormData,
): Promise<SettingsState> {
  const admin = await requireAdmin();
  const parsed = ssoPolicySchema.safeParse({ passwordLoginAdminOnly: formData.get("passwordLoginAdminOnly") === "on" });
  if (!parsed.success) return { section: "ssoPolicy", error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  await prisma.$transaction(async (tx) => {
    await setSetting("ssoPolicy", parsed.data, tx);
    await audit(tx, admin.id, "settings.ssoPolicy", parsed.data);
  });
  refresh();
  revalidatePath("/admin/anmeldung");
  return { section: "ssoPolicy", ok: true, message: "Anmelde-Einstellungen gespeichert." };
}

/** Thresholds of the reminders and the hour of the daily digest (#84). */
export async function saveNotificationPolicyAction(
  _prev: SettingsState | undefined,
  formData: FormData,
): Promise<SettingsState> {
  const admin = await requireAdmin();
  const parsed = notificationPolicySchema.safeParse({
    openEntryHours: formData.get("openEntryHours"),
    overdueDays: formData.get("overdueDays"),
    digestHour: formData.get("digestHour"),
  });
  if (!parsed.success) {
    return { section: "notificationPolicy", error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  }
  await prisma.$transaction(async (tx) => {
    await setSetting("notificationPolicy", parsed.data, tx);
    await audit(tx, admin.id, "settings.notificationPolicy", parsed.data);
  });
  revalidatePath("/admin/benachrichtigungen");
  return { section: "notificationPolicy", ok: true, message: "Einstellungen gespeichert." };
}

/** Whether a leave request must, may or may not name a substitute (Vertretung). */
export async function saveSubstitutePolicyAction(
  _prev: SettingsState | undefined,
  formData: FormData,
): Promise<SettingsState> {
  const admin = await requireAdmin();
  const parsed = substitutePolicySchema.safeParse({ vacation: formData.get("vacation") });
  if (!parsed.success) {
    return { section: "substitutePolicy", error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  }
  await prisma.$transaction(async (tx) => {
    await setSetting("substitutePolicy", parsed.data, tx);
    await audit(tx, admin.id, "settings.substitutePolicy", parsed.data);
  });
  refresh();
  revalidatePath("/abwesenheit");
  revalidatePath("/admin/abwesenheiten");
  return { section: "substitutePolicy", ok: true, message: "Einstellungen zur Vertretung gespeichert." };
}

async function audit(
  db: Prisma.TransactionClient,
  actorId: string,
  action: string,
  value: unknown,
): Promise<void> {
  await writeAudit(db, {
    actorUserId: actorId,
    action,
    targetType: "Setting",
    newValue: value as Prisma.InputJsonObject,
  });
}

/**
 * Payroll export (#20). The form posts the whole settings object as JSON in the
 * field `payload` (see PayrollExportSettings in @/lib/exports/payroll/settings).
 * Validation is shared with the export itself, so what is saved can be exported.
 */
export async function savePayrollExportAction(
  _prev: SettingsState | undefined,
  formData: FormData,
): Promise<SettingsState> {
  const admin = await requireAdmin();
  let input: unknown;
  try {
    input = JSON.parse(String(formData.get("payload") ?? ""));
  } catch {
    return { section: "payrollExport", error: "Ungültige Eingabe." };
  }
  const result = await savePayrollExportSettings({ actorId: admin.id, input });
  if (!result.ok) {
    return { section: "payrollExport", error: result.errors[0] ?? "Ungültige Eingabe.", errors: result.errors };
  }
  refresh();
  revalidatePath("/admin/lohnexport");
  return { section: "payrollExport", ok: true, message: "Einstellungen zum Lohnexport gespeichert." };
}
