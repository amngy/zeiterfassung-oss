"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireActiveUser } from "@/lib/session";
import { afterResponse } from "@/lib/notify/after";
import { absenceChangedByAdmin, absenceDecided } from "@/lib/notify/events";
import {
  AbsenceError,
  adminCancelAbsence,
  adminCreateAbsence,
  adminUpdateAbsence,
  closeYear,
  confirmSickNote,
  creditBackSick,
  decideAbsence,
  setAbsenceForwarding,
  setAbsenceSubstitute,
} from "@/lib/absences";
import {
  absenceCancelSchema,
  absenceCorrectionSchema,
  sickRecordSchema,
  substituteChangeSchema,
  vacationRequestSchema,
} from "@/lib/validation/absence";
import { ABSENCE_LABEL, isAbsenceKind } from "@/lib/time/absence-kinds";

export interface AdminAbsenceState {
  ok?: boolean;
  message?: string;
  error?: string;
}

function refresh(): void {
  revalidatePath("/admin/abwesenheiten");
  revalidatePath("/abwesenheit");
  revalidatePath("/dashboard");
  // An absence now credits the day's Soll, so every view that shows a balance
  // is stale the moment one changes, not just the leave screens.
  revalidatePath("/zeiten");
  revalidatePath("/admin/zeiten");
  revalidatePath("/admin/auswertung");
}

async function requireAdmin() {
  const admin = await requireActiveUser();
  if (admin.role !== "ADMIN") throw new Error("forbidden");
  return admin;
}

/**
 * The forwarding checkbox of a form: "on" = yes. A form that offers the box on
 * an existing absence also posts a hidden `forwardMailSent` field, so an
 * unticked box (which posts nothing) reads as "no" and a form without the box
 * reads as "keep" (undefined).
 */
function forwardMailField(formData: FormData): boolean | undefined {
  if (formData.get("forwardMail") === "on") return true;
  return formData.has("forwardMailSent") ? false : undefined;
}

/** Run a one-click admin action; a refusal is shown on the page, never swallowed. */
async function oneClick(run: () => Promise<unknown>, done?: string): Promise<void> {
  let error: string | null = null;
  try {
    await run();
  } catch (e) {
    if (!(e instanceof AbsenceError)) throw e;
    error = e.message;
  }
  refresh();
  if (error) redirect(`/admin/abwesenheiten?fehler=${encodeURIComponent(error)}`);
  if (done) redirect(`/admin/abwesenheiten?ok=${encodeURIComponent(done)}`);
}

/** Approve or reject a pending request. */
export async function decideAbsenceAction(formData: FormData): Promise<void> {
  const admin = await requireAdmin();
  const absenceId = String(formData.get("absenceId") ?? "");
  const decision = String(formData.get("decision") ?? "");
  if (!absenceId || (decision !== "approve" && decision !== "reject")) return;
  // The approver may name or change the substitute while approving: a form
  // without the field keeps the one on the request, an empty choice clears it.
  const substituteField = formData.get("substituteUserId");
  const substituteUserId = typeof substituteField === "string" ? substituteField.trim() || null : undefined;
  await oneClick(async () => {
    await decideAbsence({
      absenceId,
      decidedById: admin.id,
      approve: decision === "approve",
      substituteUserId,
      forwardMail: forwardMailField(formData),
    });
    // After the response, and only once the decision is committed.
    afterResponse(() => absenceDecided(absenceId, admin.id));
  });
}

/** §9 BUrlG credit-back for a sick spell recorded before the one-click AU. */
export async function creditBackSickAction(formData: FormData): Promise<void> {
  const admin = await requireAdmin();
  const sickId = String(formData.get("sickId") ?? "");
  if (!sickId) return;
  await oneClick(() => creditBackSick({ sickId, actorId: admin.id }));
}

/** "AU liegt vor": records the note and credits leave days under §9 at once. */
export async function confirmSickNoteAction(formData: FormData): Promise<void> {
  const admin = await requireAdmin();
  const sickId = String(formData.get("sickId") ?? "");
  if (!sickId) return;
  let credited = false;
  await oneClick(async () => {
    ({ credited } = await confirmSickNote({ sickId, actorId: admin.id }));
  });
  if (credited) {
    redirect(`/admin/abwesenheiten?ok=${encodeURIComponent("AU vermerkt. Die Urlaubstage im Krankheitszeitraum wurden gutgeschrieben (§9 BUrlG).")}`);
  }
}

/** Jahresabschluss: freeze the year, carry the rest into the next one. */
export async function closeYearAction(formData: FormData): Promise<void> {
  const admin = await requireAdmin();
  const year = Number(formData.get("year"));
  let count = 0;
  await oneClick(async () => {
    count = await closeYear({ year, actorId: admin.id });
  });
  redirect(`/admin/abwesenheiten?ok=${encodeURIComponent(`Jahresabschluss ${year}: ${count} Urlaubskonten abgeschlossen und übertragen.`)}`);
}

/** Record an absence of any kind directly for an employee (admin entry). */
export async function adminRecordAbsenceAction(
  _prev: AdminAbsenceState | undefined,
  formData: FormData,
): Promise<AdminAbsenceState> {
  const admin = await requireAdmin();
  const userId = String(formData.get("userId") ?? "");
  const type = formData.get("type");
  if (!userId || !isAbsenceKind(type)) {
    return { error: "Bitte Mitarbeiter:in und Art wählen." };
  }

  // Reuse the same field validation as the employee forms (the type itself is
  // already checked above; the request schema's own type field is not used).
  const schema = type === "SICK" ? sickRecordSchema : vacationRequestSchema;
  const parsed = schema.safeParse({
    startDate: formData.get("startDate"),
    endDate: formData.get("endDate"),
    halfDayStart: formData.get("halfDayStart") === "on",
    halfDayEnd: formData.get("halfDayEnd") === "on",
    sickNoteOnFile: formData.get("sickNoteOnFile") === "on",
    note: formData.get("note") || undefined,
    substituteUserId: formData.get("substituteUserId") ?? undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  const hoursRaw = String(formData.get("hours") ?? "").trim().replace(",", ".");
  const hours = hoursRaw ? Number(hoursRaw) : null;
  if (hours !== null && !Number.isFinite(hours)) return { error: "Stunden bitte als Zahl angeben, z. B. 2,5." };

  let absenceId: string;
  try {
    absenceId = await adminCreateAbsence({
      hours,
      userId,
      actorId: admin.id,
      type,
      fromKey: parsed.data.startDate,
      toKey: parsed.data.endDate,
      halfDayStart: "halfDayStart" in parsed.data ? parsed.data.halfDayStart : false,
      halfDayEnd: "halfDayEnd" in parsed.data ? parsed.data.halfDayEnd : false,
      sickNoteOnFile: "sickNoteOnFile" in parsed.data ? parsed.data.sickNoteOnFile : false,
      note: parsed.data.note,
      // A form without the field uses the employee's standard substitute; an
      // empty choice means nobody.
      substituteUserId: formData.has("substituteUserId") ? parsed.data.substituteUserId : undefined,
      forwardMail: formData.get("forwardMail") === "on",
    });
  } catch (e) {
    if (e instanceof AbsenceError) return { error: e.message };
    throw e;
  }
  afterResponse(() => absenceChangedByAdmin("absence.changed_by_admin", absenceId, admin.id, "recorded"));
  refresh();
  return { ok: true, message: `${ABSENCE_LABEL[type]} eingetragen.` };
}

/**
 * Admin corrects an absence already on file (Nicole's case: the holiday has to
 * end on 30.07. because she fell ill from 03.08.). The consumed leave days are
 * recomputed from the corrected range, see adminUpdateAbsence.
 */
export async function correctAbsenceAction(
  _prev: AdminAbsenceState | undefined,
  formData: FormData,
): Promise<AdminAbsenceState> {
  const admin = await requireAdmin();
  const parsed = absenceCorrectionSchema.safeParse({
    absenceId: formData.get("absenceId"),
    type: formData.get("type"),
    startDate: formData.get("startDate"),
    endDate: formData.get("endDate"),
    halfDayStart: formData.get("halfDayStart") === "on",
    halfDayEnd: formData.get("halfDayEnd") === "on",
    sickNoteOnFile: formData.get("sickNoteOnFile") === "on",
    note: formData.get("note") || undefined,
    reason: formData.get("reason"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };

  try {
    await adminUpdateAbsence({
      absenceId: parsed.data.absenceId,
      actorId: admin.id,
      type: parsed.data.type,
      fromKey: parsed.data.startDate,
      toKey: parsed.data.endDate,
      halfDayStart: parsed.data.halfDayStart,
      halfDayEnd: parsed.data.halfDayEnd,
      sickNoteOnFile: parsed.data.sickNoteOnFile,
      note: parsed.data.note,
      reason: parsed.data.reason,
    });
  } catch (e) {
    if (e instanceof AbsenceError) return { error: e.message };
    throw e;
  }
  afterResponse(() => absenceChangedByAdmin("absence.changed_by_admin", parsed.data.absenceId, admin.id, "corrected"));
  refresh();
  return { ok: true, message: "Abwesenheit korrigiert." };
}

/** Admin withdraws an absence that was already in force (kept, marked storniert). */
export async function cancelAbsenceAction(
  _prev: AdminAbsenceState | undefined,
  formData: FormData,
): Promise<AdminAbsenceState> {
  const admin = await requireAdmin();
  const parsed = absenceCancelSchema.safeParse({
    absenceId: formData.get("absenceId"),
    reason: formData.get("reason"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };

  try {
    await adminCancelAbsence({
      absenceId: parsed.data.absenceId,
      actorId: admin.id,
      reason: parsed.data.reason,
    });
  } catch (e) {
    if (e instanceof AbsenceError) return { error: e.message };
    throw e;
  }
  afterResponse(() => absenceChangedByAdmin("absence.cancelled", parsed.data.absenceId, admin.id));
  refresh();
  return { ok: true, message: "Abwesenheit storniert." };
}

/** Admin sets, changes or clears the substitute of an open or approved absence that has not ended. */
export async function changeAbsenceSubstituteAction(
  _prev: AdminAbsenceState | undefined,
  formData: FormData,
): Promise<AdminAbsenceState> {
  const admin = await requireAdmin();
  const parsed = substituteChangeSchema.safeParse({
    absenceId: formData.get("absenceId"),
    substituteUserId: formData.get("substituteUserId") ?? undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  try {
    const { substituteAway } = await setAbsenceSubstitute({
      absenceId: parsed.data.absenceId,
      actorId: admin.id,
      substituteUserId: parsed.data.substituteUserId,
      forwardMail: forwardMailField(formData),
    });
    refresh();
    return {
      ok: true,
      message: `${parsed.data.substituteUserId ? "Vertretung gespeichert." : "Vertretung entfernt."}${substituteAway ? " Hinweis: Die Vertretung ist in diesem Zeitraum selbst abwesend." : ""}`,
    };
  } catch (e) {
    if (e instanceof AbsenceError) return { error: e.message };
    throw e;
  }
}

/**
 * Admin switches the forwarding of new mail to the substitute on or off for an
 * open or approved absence that has not ended. Form fields: `absenceId`,
 * `forwardMail` ("on" = forward).
 */
export async function changeAbsenceForwardingAction(
  _prev: AdminAbsenceState | undefined,
  formData: FormData,
): Promise<AdminAbsenceState> {
  const admin = await requireAdmin();
  const absenceId = String(formData.get("absenceId") ?? "");
  if (!absenceId) return { error: "Abwesenheit nicht gefunden." };
  const forwardMail = formData.get("forwardMail") === "on";
  try {
    await setAbsenceForwarding({ absenceId, actorId: admin.id, forwardMail });
    refresh();
    return { ok: true, message: forwardMail ? "Weiterleitung eingeschaltet." : "Weiterleitung ausgeschaltet." };
  } catch (e) {
    if (e instanceof AbsenceError) return { error: e.message };
    throw e;
  }
}
