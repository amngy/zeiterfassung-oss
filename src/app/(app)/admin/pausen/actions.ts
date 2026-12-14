"use server";

import { revalidatePath } from "next/cache";
import { requireActiveUser } from "@/lib/session";
import { afterResponse } from "@/lib/notify/after";
import { entryChangedByAdmin } from "@/lib/notify/events";
import {
  BulkNoBreakError,
  applyNoBreak,
  previewNoBreak,
  revertNoBreak,
  type NoBreakFilter,
  type NoBreakPreview,
} from "@/lib/bulk-no-break";

export interface NoBreakState {
  ok?: boolean;
  error?: string;
  message?: string;
  preview?: NoBreakPreview;
}

async function requireAdmin() {
  const admin = await requireActiveUser();
  if (admin.role !== "ADMIN") throw new Error("forbidden");
  return admin;
}

function refresh(): void {
  revalidatePath("/admin/pausen");
  revalidatePath("/admin/zeiten");
  revalidatePath("/admin/protokoll");
  revalidatePath("/zeiten");
  revalidatePath("/dashboard");
}

const s = (formData: FormData, k: string) => String(formData.get(k) ?? "").trim();
const filterOf = (formData: FormData): NoBreakFilter => (s(formData, "filter") === "all" ? "all" : "admin");

/** Step 1, show exactly which shifts could be confirmed. Reads only. */
export async function previewNoBreakAction(
  _prev: NoBreakState | undefined,
  formData: FormData,
): Promise<NoBreakState> {
  await requireAdmin();
  try {
    const preview = await previewNoBreak({
      userId: s(formData, "userId"),
      fromKey: s(formData, "fromKey"),
      toKey: s(formData, "toKey"),
      filter: filterOf(formData),
    });
    return { ok: true, preview };
  } catch (e) {
    if (e instanceof BulkNoBreakError) return { error: e.message };
    throw e;
  }
}

/** Step 2, confirm "keine Pause" for the ticked shifts. Re-checks server-side. */
export async function applyNoBreakAction(
  _prev: NoBreakState | undefined,
  formData: FormData,
): Promise<NoBreakState> {
  const admin = await requireAdmin();
  try {
    if (formData.get("confirm") !== "on") {
      throw new BulkNoBreakError("Bitte bestätigen, dass an den gewählten Tagen keine Pause gemacht wurde.");
    }
    const userId = s(formData, "userId");
    const res = await applyNoBreak({
      userId,
      fromKey: s(formData, "fromKey"),
      toKey: s(formData, "toKey"),
      filter: filterOf(formData),
      entryIds: formData.getAll("entryId").map(String),
      reason: s(formData, "reason"),
      actorId: admin.id,
    });
    afterResponse(() =>
      entryChangedByAdmin({
        userId,
        actorId: admin.id,
        change: "corrected",
        fromKey: res.firstDayKey,
        toKey: res.lastDayKey,
      }),
    );
    refresh();
    return {
      ok: true,
      message: `Für ${res.shifts} ${res.shifts === 1 ? "Schicht" : "Schichten"} wurde „keine Pause“ bestätigt (${res.minutes} Min. Pausenabzug entfallen).`,
    };
  } catch (e) {
    if (e instanceof BulkNoBreakError) return { error: e.message };
    throw e;
  }
}

/** Undo one run: new versions without the confirmation, nothing is deleted. */
export async function revertNoBreakAction(
  _prev: NoBreakState | undefined,
  formData: FormData,
): Promise<NoBreakState> {
  const admin = await requireAdmin();
  try {
    const res = await revertNoBreak({
      runId: s(formData, "runId"),
      reason: s(formData, "reason"),
      actorId: admin.id,
    });
    afterResponse(() =>
      entryChangedByAdmin({
        userId: res.userId,
        actorId: admin.id,
        change: "corrected",
        fromKey: res.firstDayKey,
        toKey: res.lastDayKey,
      }),
    );
    refresh();
    return {
      ok: true,
      message:
        `${res.reverted} ${res.reverted === 1 ? "Eintrag" : "Einträge"} zurückgenommen` +
        (res.skipped > 0 ? `, ${res.skipped} seitdem geändert und übersprungen.` : "."),
    };
  } catch (e) {
    if (e instanceof BulkNoBreakError) return { error: e.message };
    throw e;
  }
}
