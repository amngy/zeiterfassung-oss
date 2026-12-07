"use server";

import { revalidatePath } from "next/cache";
import { requireActiveUser } from "@/lib/session";
import {
  HolidayError,
  addGiftedHoliday,
  deleteHoliday,
  seedPublicHolidays,
} from "@/lib/holidays";
import { giftedHolidaySchema } from "@/lib/validation/absence";

export interface HolidayFormState {
  ok?: boolean;
  message?: string;
  error?: string;
}

function refresh(): void {
  revalidatePath("/admin/feiertage");
  // Holidays affect every employee's expected hours and vacation counts.
  revalidatePath("/zeiten");
  revalidatePath("/dashboard");
  revalidatePath("/abwesenheit");
}

async function requireAdmin() {
  const admin = await requireActiveUser();
  if (admin.role !== "ADMIN") throw new Error("forbidden");
  return admin;
}

/** Put removed public holidays of a year back (idempotent re-seed). */
export async function restoreHolidaysAction(formData: FormData): Promise<void> {
  const admin = await requireAdmin();
  const year = Number(formData.get("year"));
  const regions = String(formData.get("regions") ?? "").split(",").filter((r) => /^[A-Z]{2}$/.test(r));
  if (!Number.isInteger(year)) return;
  for (const region of regions) {
    try {
      await seedPublicHolidays(region, year, admin.id);
    } catch (e) {
      if (!(e instanceof HolidayError)) throw e;
    }
  }
  refresh();
}

/** Add a gifted / company holiday (Sonderfrei). */
export async function addGiftedHolidayAction(
  _prev: HolidayFormState | undefined,
  formData: FormData,
): Promise<HolidayFormState> {
  const admin = await requireAdmin();
  const parsed = giftedHolidaySchema.safeParse({
    date: formData.get("date"),
    name: formData.get("name"),
    fraction: formData.get("fraction"),
    recurringAnnually: formData.get("recurringAnnually") === "on",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };

  try {
    await addGiftedHoliday({
      dayKey: parsed.data.date,
      name: parsed.data.name,
      fraction: parsed.data.fraction,
      recurringAnnually: parsed.data.recurringAnnually,
      actorId: admin.id,
    });
    refresh();
    return { ok: true, message: "Firmenfreier Tag hinzugefügt." };
  } catch (e) {
    if (e instanceof HolidayError) return { error: e.message };
    throw e;
  }
}

/** Remove a holiday (seeded or gifted). */
export async function deleteHolidayAction(formData: FormData): Promise<void> {
  const admin = await requireAdmin();
  const id = String(formData.get("id") ?? "");
  if (!id) return;
  try {
    await deleteHoliday({ id, actorId: admin.id });
  } catch (e) {
    if (!(e instanceof HolidayError)) throw e;
  }
  refresh();
}
