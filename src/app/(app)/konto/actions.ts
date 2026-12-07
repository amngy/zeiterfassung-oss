"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { feedPath } from "@/lib/access-token-format";
import { createFeedToken, revokeFeedToken } from "@/lib/access-tokens";
import { requestOrigin } from "@/lib/request-context";
import { requireActiveUser } from "@/lib/session";
import { changeOwnPassword, UserError } from "@/lib/users";
import { changePasswordSchema } from "@/lib/validation/user";

export interface AccountState {
  ok?: boolean;
  message?: string;
  error?: string;
}

/** Signed-in user changes their own password (verifies the current one first). */
export async function changePasswordAction(
  _prev: AccountState | undefined,
  formData: FormData,
): Promise<AccountState> {
  const user = await requireActiveUser();
  const parsed = changePasswordSchema.safeParse({
    currentPassword: formData.get("currentPassword"),
    newPassword: formData.get("newPassword"),
    confirmPassword: formData.get("confirmPassword"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };

  try {
    await changeOwnPassword({
      userId: user.id,
      currentPassword: parsed.data.currentPassword,
      newPassword: parsed.data.newPassword,
    });
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
  // Every session of the account has just ended, this one included: sign out
  // cleanly and ask for the new password.
  redirect("/sitzung-beendet");
}

export interface CalendarFeedState {
  ok?: boolean;
  error?: string;
  /** The full feed URL: only returned right after creating it, never stored. */
  url?: string;
  removed?: boolean;
}

/** Create the person's calendar feed URL, or replace the existing one (rotation). */
export async function createCalendarFeedAction(
  _prev: CalendarFeedState | undefined,
  _formData: FormData,
): Promise<CalendarFeedState> {
  const user = await requireActiveUser();
  const { token } = await createFeedToken(user.id);
  revalidatePath("/konto");
  return { ok: true, url: `${await requestOrigin()}${feedPath(token)}` };
}

export async function removeCalendarFeedAction(
  _prev: CalendarFeedState | undefined,
  _formData: FormData,
): Promise<CalendarFeedState> {
  const user = await requireActiveUser();
  await revokeFeedToken(user.id);
  revalidatePath("/konto");
  return { ok: true, removed: true };
}
