"use server";

import { z } from "zod";
import { AccountTokenError, completePasswordSetup } from "@/lib/account-tokens";
import { passwordPolicy } from "@/lib/validation/auth";

export interface SetPasswordState {
  error?: string;
  done?: boolean;
}

const schema = z
  .object({
    token: z.string().min(1),
    newPassword: passwordPolicy,
    confirmPassword: z.string().min(1, "Bitte das Passwort wiederholen"),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    message: "Die Passwörter stimmen nicht überein",
    path: ["confirmPassword"],
  });

/**
 * Public on purpose: the person cannot sign in yet, the single-use link is the
 * credential and is claimed in the same transaction that writes the password.
 */
export async function setPasswordAction(_prev: SetPasswordState | undefined, formData: FormData): Promise<SetPasswordState> {
  const parsed = schema.safeParse({
    token: formData.get("token"),
    newPassword: formData.get("newPassword"),
    confirmPassword: formData.get("confirmPassword"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  try {
    await completePasswordSetup({ token: parsed.data.token, password: parsed.data.newPassword });
  } catch (e) {
    if (e instanceof AccountTokenError) return { error: e.message };
    throw e;
  }
  return { done: true };
}
