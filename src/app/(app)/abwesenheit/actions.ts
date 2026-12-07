"use server";

import { revalidatePath } from "next/cache";
import { requireActiveUser } from "@/lib/session";
import {
  AbsenceError,
  absenceLabel,
  createAbsenceRequest,
  recordSick,
  withdrawAbsence,
} from "@/lib/absences";
import { sickRecordSchema, vacationRequestSchema } from "@/lib/validation/absence";

export interface AbsenceFormState {
  ok?: boolean;
  message?: string;
  error?: string;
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
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  }
  const { type, startDate, endDate, halfDayStart, halfDayEnd, note } = parsed.data;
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
    message: `Antrag (${absenceLabel(type)}) eingereicht. Er wird von der Verwaltung geprüft.${overNote}`,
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
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  }
  const { startDate, endDate, sickNoteOnFile, note } = parsed.data;

  let overlapsVacation = false;
  try {
    ({ overlapsVacation } = await recordSick({
      userId: user.id,
      recordedById: user.id,
      fromKey: startDate,
      toKey: endDate,
      sickNoteOnFile,
      note,
    }));
  } catch (e) {
    if (e instanceof AbsenceError) return { error: e.message };
    throw e;
  }
  refresh();
  return {
    ok: true,
    message: overlapsVacation
      ? "Krankmeldung erfasst. Sie überschneidet sich mit genehmigtem Urlaub. Die Verwaltung kann die Urlaubstage nach §9 BUrlG gutschreiben."
      : "Krankmeldung erfasst.",
  };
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
