"use server";

import { revalidatePath } from "next/cache";
import { requireActiveUser } from "@/lib/session";
import { kindsFor } from "@/lib/notify/catalogue";
import { preferencesOf, savePreferences } from "@/lib/notify/preferences";

export interface PreferencesState {
  ok?: boolean;
  error?: string;
}

/**
 * Save the caller's own choices. The kinds come from the catalogue for the
 * caller's current role, never from the form: a field for another kind (an
 * admin-only one, a mandatory one) is ignored.
 */
export async function savePreferencesAction(
  _prev: PreferencesState | undefined,
  formData: FormData,
): Promise<PreferencesState> {
  const user = await requireActiveUser();
  const kinds = kindsFor(user.role).filter((k) => !k.mandatory);
  const current = await preferencesOf(user.id, user.role, kinds.map((k) => k.key));
  const inputs = kinds.map((k) => ({
    kind: k.key,
    inApp: formData.get(`inApp:${k.key}`) === "on",
    // A select that was not shown (mail is off) is absent: keep what is stored.
    email: String(formData.get(`email:${k.key}`) ?? current.get(k.key)?.email ?? k.defaults.email),
  }));
  await savePreferences(user.id, user.role, inputs);
  revalidatePath("/konto/benachrichtigungen");
  return { ok: true };
}
