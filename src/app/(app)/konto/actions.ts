"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { signIn } from "@/auth";
import { feedPath } from "@/lib/access-token-format";
import { createFeedToken, revokeFeedToken } from "@/lib/access-tokens";
import { AbsenceError } from "@/lib/absence-error";
import { AutoReplyProfileError, profileFormSchema, saveOwnProfile } from "@/lib/autoreply/profile";
import { syncAutoReplyLater } from "@/lib/autoreply/trigger";
import { getAppSettings } from "@/lib/settings";
import { setDefaultSubstitute } from "@/lib/substitutes";
import { substituteField } from "@/lib/validation/absence";
import { requestOrigin } from "@/lib/request-context";
import { requireActiveUser } from "@/lib/session";
import { isEnabledProvider } from "@/lib/sso";
import { unlinkSsoAccount } from "@/lib/sso-accounts";
import { createLinkToken, SSO_LINK_COOKIE, SSO_LINK_TTL_SECONDS } from "@/lib/sso-link";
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

/**
 * Save the person's standard substitute (Vertretung): it pre-fills leave
 * requests and is used for sick leave. An empty choice clears it.
 */
export async function saveDefaultSubstituteAction(
  _prev: AccountState | undefined,
  formData: FormData,
): Promise<AccountState> {
  const user = await requireActiveUser();
  const parsed = substituteField.safeParse(formData.get("substituteUserId") ?? undefined);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  try {
    await setDefaultSubstitute({ userId: user.id, substituteUserId: parsed.data });
  } catch (e) {
    if (e instanceof AbsenceError) return { error: e.message };
    throw e;
  }
  revalidatePath("/konto");
  revalidatePath("/abwesenheit");
  return { ok: true, message: parsed.data ? "Standardvertretung gespeichert." : "Standardvertretung entfernt." };
}

/**
 * Save the employee's out-of-office choices (Mein Konto › Abwesenheitsnotiz).
 * Form fields: `enabled` ("on"), `language` ("" = default, de, en, both),
 * `externalAudience` ("" = widest allowed, none, contactsOnly, all),
 * `substituteNote` (one line). The mailbox is reconciled after the response.
 */
export async function saveAutoReplyProfileAction(
  _prev: AccountState | undefined,
  formData: FormData,
): Promise<AccountState> {
  const user = await requireActiveUser();
  const parsed = profileFormSchema.safeParse({
    enabled: formData.get("enabled") === "on",
    language: String(formData.get("language") ?? ""),
    externalAudience: String(formData.get("externalAudience") ?? ""),
    substituteNote: String(formData.get("substituteNote") ?? ""),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  try {
    await saveOwnProfile({
      userId: user.id,
      actorId: user.id,
      policy: (await getAppSettings()).autoReplyPolicy,
      input: parsed.data,
    });
  } catch (e) {
    if (e instanceof AutoReplyProfileError) return { error: e.message };
    throw e;
  }
  syncAutoReplyLater(user.id, "profile");
  revalidatePath("/konto");
  return { ok: true, message: "Abwesenheitsnotiz gespeichert." };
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

/**
 * "Verknüpfen": remember WHO is linking (signed, 10 minutes), then send them
 * to the provider. The signIn callback links the identity they prove there to
 * this account, provided the session still belongs to the same person.
 */
export async function startSsoLinkAction(formData: FormData): Promise<void> {
  const user = await requireActiveUser();
  const provider = String(formData.get("provider") ?? "");
  const secret = process.env.AUTH_SECRET;
  if (!isEnabledProvider(provider) || !secret) redirect("/konto?linked=0");
  (await cookies()).set(SSO_LINK_COOKIE, createLinkToken(user.id, provider, secret), {
    httpOnly: true,
    sameSite: "lax", // the IdP's redirect back is a top-level GET
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SSO_LINK_TTL_SECONDS,
  });
  await signIn(provider, { redirectTo: "/konto?linked=1" });
}

/** "Verknüpfung lösen" for the signed-in person's own account. */
export async function unlinkOwnSsoAction(formData: FormData): Promise<void> {
  const user = await requireActiveUser();
  await unlinkSsoAccount({ actorId: user.id, userId: user.id, provider: String(formData.get("provider") ?? "") });
  revalidatePath("/konto");
}
