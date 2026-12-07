// The notification layer's view of the mail and cron environment. Everything
// it needs from @/lib/mail/runtime goes through here.

import { mailEnabled, mailLinkOrigin } from "@/lib/mail/runtime";

// Async: the mail settings may come from the database (Einstellungen, E-Mail).
export async function mailOn(): Promise<boolean> {
  return mailEnabled();
}

/** Origin of every link in a mail; call only when `mailOn()`. */
export async function linkOrigin(): Promise<string> {
  return mailLinkOrigin();
}

const MIN_SECRET_LENGTH = 32;

/** The cron secret, or null when it is unset or too short to be one. */
export function cronSecret(env: Record<string, string | undefined> = process.env): string | null {
  const secret = env.CRON_SECRET?.trim();
  return secret && secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

/** Reminders and the digest only run when the cron endpoint can be called. */
export function cronConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return cronSecret(env) !== null;
}
