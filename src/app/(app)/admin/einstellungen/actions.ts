"use server";

import { revalidatePath } from "next/cache";
import type { Prisma } from "@/generated/prisma/client";
import { requireActiveUser } from "@/lib/session";
import { deleteFutureRatingVersion, saveRatingVersion, setSetting, type RatingKey } from "@/lib/settings";
import { writeAudit } from "@/lib/audit";
import { MonthClosingError } from "@/lib/month-closing";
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
} from "@/lib/validation/settings";

// Every save below writes its setting(s) AND its audit record inside a single
// prisma.$transaction.
//
// Previously the general form fanned its seven upserts out over `Promise.all`
// (i.e. seven separate transactions) and then wrote the audit row in an eighth.
// A rejection anywhere in that fan-out made Promise.all reject with some of the
// settings already COMMITTED and no audit row written at all: the company was
// left running on a half-applied rule set — say a new carry-over cut-off but the
// old retention period — with nothing in the append-only trail to say it had
// happened or who did it. In a system whose whole premise is a revisionssicher
// audit trail, an unrecorded partial write is the worst of the failure modes.
// One transaction per action makes each save all-or-nothing and always audited.
//
// The upserts are awaited sequentially rather than with Promise.all: an
// interactive transaction is a single connection, so concurrent writes on it
// would only queue anyway, and firing several upserts against the same table at
// once is a needless deadlock risk.

export interface SettingsState {
  ok?: boolean;
  message?: string;
  error?: string;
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
  return { section, ok: true, message: `${label} gespeichert — gilt ab ${de}.` };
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
    "Jugend-Regelprofil",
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
  return { section: "correctionPolicy", ok: true, message: "Governance-Einstellungen gespeichert." };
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
  return { section: "punchPolicy", ok: true, message: "Stempel-Einstellungen gespeichert." };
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
