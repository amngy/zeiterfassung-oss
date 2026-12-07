import type { AccountTokenKind } from "@/generated/prisma/client";

// Pure rules for the single-use links that set a password (reset and invite).
// The database side is in @/lib/account-tokens; the token itself is generated
// and hashed with the helpers of @/lib/access-token-format.

/** A reset link is valid for an hour: it is a request someone just made. */
export const RESET_LIFETIME_MS = 60 * 60_000;
/** An invitation may sit in a mailbox over a weekend or a holiday. */
export const INVITE_LIFETIME_MS = 7 * 24 * 60 * 60_000;

/** At most one reset link per account in this time; later requests send nothing. */
export const RESET_COOLDOWN_MS = 5 * 60_000;

/** "Passwort vergessen" requests one source (IP) may make per window. */
export const RESET_SOURCE_LIMIT = 10;
export const RESET_SOURCE_WINDOW_MINUTES = 15;

export function tokenLifetimeMs(kind: AccountTokenKind): number {
  return kind === "INVITE" ? INVITE_LIFETIME_MS : RESET_LIFETIME_MS;
}

export function tokenExpiry(kind: AccountTokenKind, now: Date): Date {
  return new Date(now.getTime() + tokenLifetimeMs(kind));
}

/** A token is usable until, and not including, its expiry instant. */
export function isTokenLive(expiresAt: Date, now: Date): boolean {
  return expiresAt.getTime() > now.getTime();
}

/** Whether a reset requested at `lastIssuedAt` still blocks a new one at `now`. */
export function inResetCooldown(lastIssuedAt: Date, now: Date): boolean {
  return now.getTime() - lastIssuedAt.getTime() < RESET_COOLDOWN_MS;
}

/**
 * Stored as `passwordHash` of an account that has no password yet (created by
 * invitation). Not an argon2 string, so no password verifies against it; the
 * login code verifies a decoy instead, to keep the timing of every path equal.
 */
export const UNUSABLE_PASSWORD_HASH = "!no-password-set";

/**
 * Whether the account can sign in with a password at all. False for an invited
 * account that has not set one yet, and for an anonymised account. Reset mail
 * goes only to accounts for which this is true; other ways to sign in (single
 * sign-on) can build on the same check.
 */
export function hasUsablePassword(user: { passwordHash: string; anonymizedAt: Date | null }): boolean {
  return user.anonymizedAt === null && user.passwordHash !== UNUSABLE_PASSWORD_HASH;
}

/** The page that takes the new password, relative to the app's origin. */
export function passwordSetupPath(token: string): string {
  return `/passwort-setzen/${token}`;
}
