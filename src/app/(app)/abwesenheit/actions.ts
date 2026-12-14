"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireActiveUser } from "@/lib/session";
import {
  AbsenceError,
  absenceLabel,
  createAbsenceRequest,
  recordSick,
  setAbsenceForwarding,
  setAbsenceSubstitute,
  withdrawAbsence,
} from "@/lib/absences";
import { sickRecordSchema, substituteChangeSchema, vacationRequestSchema } from "@/lib/validation/absence";

/** Shown (never blocking) when the chosen substitute has leave of their own in the range. */
const SUBSTITUTE_AWAY_HINT = " Hinweis: Ihre Vertretung ist in diesem Zeitraum selbst abwesend.";

export interface AbsenceFormState {
  ok?: boolean;
  message?: string;
  error?: string;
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

function refresh(): void {
  revalidatePath("/abwesenheit");
  revalidatePath("/dashboard");
  revalidatePath("/admin/abwesenheiten");
}

/** Employee submits a leave (or other absence) request for approval. */
export async function submitVacationRequest(
  _prev: AbsenceFormState | undefined,
  formData: FormData,
): Promise<AbsenceFormState> {
  const user = await requireActiveUser();
  const parsed = vacationRequestSchema.safeParse({
    type: formData.get("type") ?? undefined,
    startDate: formData.get("startDate"),
    endDate: formData.get("endDate"),
    halfDayStart: formData.get("halfDayStart") === "on",
    halfDayEnd: formData.get("halfDayEnd") === "on",
    note: formData.get("note") || undefined,
    substituteUserId: formData.get("substituteUserId") ?? undefined,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  }
  const { type, startDate, endDate, halfDayStart, halfDayEnd, note, substituteUserId } = parsed.data;
  const hoursRaw = String(formData.get("hours") ?? "").trim().replace(",", ".");
  const hours = hoursRaw ? Number(hoursRaw) : null;
  if (hours !== null && !Number.isFinite(hours)) return { error: "Stunden bitte als Zahl angeben, z. B. 2,5." };

  let result: Awaited<ReturnType<typeof createAbsenceRequest>>;
  try {
    result = await createAbsenceRequest({
      hours,
      type,
      userId: user.id,
      requestedById: user.id,
      fromKey: startDate,
      toKey: endDate,
      halfDayStart,
      halfDayEnd,
      note,
      substituteUserId,
      // Forward new mail to the substitute while away (checkbox, "on").
      forwardMail: formData.get("forwardMail") === "on",
    });
  } catch (e) {
    if (e instanceof AbsenceError) return { error: e.message };
    throw e;
  }
  refresh();
  const over = result.availableByYear
    .filter((y) => y.available < 0)
    .map((y) => ` Achtung: Er übersteigt den Resturlaub ${y.year} um ${String(-y.available).replace(".", ",")} Tage.`)
    .join("");
  const overNote = over ? `${over} Die Verwaltung entscheidet.` : "";
  return {
    ok: true,
    message: `Antrag (${absenceLabel(type)}) eingereicht. Er wird von der Verwaltung geprüft.${overNote}${result.substituteAway ? SUBSTITUTE_AWAY_HINT : ""}`,
  };
}

/** Employee records their own sick leave (a recorded fact, no approval needed). */
export async function recordSickDay(
  _prev: AbsenceFormState | undefined,
  formData: FormData,
): Promise<AbsenceFormState> {
  const user = await requireActiveUser();
  const parsed = sickRecordSchema.safeParse({
    startDate: formData.get("startDate"),
    endDate: formData.get("endDate"),
    // The doctor's note is confirmed by the administration (eAU), not self-declared.
    sickNoteOnFile: false,
    note: formData.get("note") || undefined,
    substituteUserId: formData.get("substituteUserId") ?? undefined,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  }
  const { startDate, endDate, sickNoteOnFile, note, substituteUserId } = parsed.data;

  let overlapsVacation = false;
  let substituteAway = false;
  try {
    ({ overlapsVacation, substituteAway } = await recordSick({
      userId: user.id,
      recordedById: user.id,
      fromKey: startDate,
      toKey: endDate,
      sickNoteOnFile,
      note,
      // A form without the field uses the standard substitute; an empty
      // choice means nobody.
      substituteUserId: formData.has("substituteUserId") ? substituteUserId : undefined,
      forwardMail: formData.get("forwardMail") === "on",
    }));
  } catch (e) {
    if (e instanceof AbsenceError) return { error: e.message };
    throw e;
  }
  refresh();
  const base = overlapsVacation
    ? "Krankmeldung erfasst. Sie überschneidet sich mit genehmigtem Urlaub. Die Verwaltung kann die Urlaubstage nach §9 BUrlG gutschreiben."
    : "Krankmeldung erfasst.";
  return { ok: true, message: `${base}${substituteAway ? SUBSTITUTE_AWAY_HINT : ""}` };
}

/** Employee withdraws a still-pending vacation request. */
export async function withdrawRequestAction(formData: FormData): Promise<void> {
  const user = await requireActiveUser();
  const absenceId = String(formData.get("absenceId") ?? "");
  if (!absenceId) return;
  try {
    await withdrawAbsence({ absenceId, userId: user.id });
  } catch (e) {
    if (!(e instanceof AbsenceError)) throw e;
  }
  refresh();
}

/**
 * The employee sets, changes or clears the substitute of one of their own
 * absences that is open or approved and has not ended. An empty choice clears.
 */
export async function changeSubstituteAction(
  _prev: AbsenceFormState | undefined,
  formData: FormData,
): Promise<AbsenceFormState> {
  const user = await requireActiveUser();
  const parsed = substituteChangeSchema.safeParse({
    absenceId: formData.get("absenceId"),
    substituteUserId: formData.get("substituteUserId") ?? undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  try {
    // Own absences only: the data layer refuses another person's absence for
    // a non-admin, and an admin has their own screen (/admin/abwesenheiten).
    const own = await prisma.absence.findFirst({ where: { id: parsed.data.absenceId, userId: user.id }, select: { id: true } });
    if (!own) return { error: "Abwesenheit nicht gefunden." };
    const { substituteAway } = await setAbsenceSubstitute({
      absenceId: parsed.data.absenceId,
      actorId: user.id,
      substituteUserId: parsed.data.substituteUserId,
      forwardMail: forwardMailField(formData),
    });
    refresh();
    return {
      ok: true,
      message: `${parsed.data.substituteUserId ? "Vertretung gespeichert." : "Vertretung entfernt."}${substituteAway ? SUBSTITUTE_AWAY_HINT : ""}`,
    };
  } catch (e) {
    if (e instanceof AbsenceError) return { error: e.message };
    throw e;
  }
}

/**
 * The employee switches the forwarding of new mail to the substitute on or off
 * for one of their own absences that is open or approved and has not ended.
 * Form fields: `absenceId`, `forwardMail` ("on" = forward).
 */
export async function changeForwardingAction(
  _prev: AbsenceFormState | undefined,
  formData: FormData,
): Promise<AbsenceFormState> {
  const user = await requireActiveUser();
  const absenceId = String(formData.get("absenceId") ?? "");
  if (!absenceId) return { error: "Abwesenheit nicht gefunden." };
  const forwardMail = formData.get("forwardMail") === "on";
  try {
    const own = await prisma.absence.findFirst({ where: { id: absenceId, userId: user.id }, select: { id: true } });
    if (!own) return { error: "Abwesenheit nicht gefunden." };
    await setAbsenceForwarding({ absenceId, actorId: user.id, forwardMail });
    refresh();
    return { ok: true, message: forwardMail ? "E-Mails werden während der Abwesenheit an die Vertretung weitergeleitet." : "Die Weiterleitung ist ausgeschaltet." };
  } catch (e) {
    if (e instanceof AbsenceError) return { error: e.message };
    throw e;
  }
}
