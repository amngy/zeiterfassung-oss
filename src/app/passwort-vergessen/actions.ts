"use server";

import { headers } from "next/headers";
import { after } from "next/server";
import { z } from "zod";
import { requestPasswordReset } from "@/lib/account-tokens";
import { clientIp } from "@/lib/auth-throttle";
import { mailEnabled } from "@/lib/mail/runtime";

export interface ForgotState {
  error?: string;
  done?: boolean;
}

/**
 * Public on purpose, like the login: the person is not signed in. The answer
 * is the same whether or not the address belongs to an account; the lookup,
 * the token and the mail happen after the response, so the timing does not
 * tell either.
 */
export async function requestResetAction(_prev: ForgotState | undefined, formData: FormData): Promise<ForgotState> {
  if (!(await mailEnabled())) {
    return { error: "Das Zurücksetzen per E-Mail ist nicht eingerichtet. Bitte wenden Sie sich an Ihre Administration." };
  }
  const parsed = z.email().safeParse(String(formData.get("email") ?? "").trim());
  const ip = clientIp(await headers());
  if (parsed.success) {
    const email = parsed.data;
    after(() => requestPasswordReset({ email, ip }));
  }
  return { done: true };
}
