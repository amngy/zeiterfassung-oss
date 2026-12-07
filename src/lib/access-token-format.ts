import { createHash, randomBytes } from "node:crypto";

// Pure helpers for access tokens (calendar feed URL, API bearer token). The
// database side is in @/lib/access-tokens.

/** 32 random bytes, base64url: 43 characters, 256 bits of entropy. */
export function newAccessToken(): string {
  return randomBytes(32).toString("base64url");
}

/** SHA-256 hex of a token: the only form that is stored. */
export function hashAccessToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** Cheap shape check before a lookup; anything else cannot be a token we issued. */
export function looksLikeAccessToken(value: string | null | undefined): value is string {
  return typeof value === "string" && TOKEN_RE.test(value);
}

/** The token of an "Authorization: Bearer <token>" header, or null. */
export function bearerToken(header: string | null | undefined): string | null {
  const match = /^Bearer ([^\s]+)$/i.exec(header ?? "");
  return match && looksLikeAccessToken(match[1]) ? match[1] : null;
}

/** The path of the calendar feed for a token, relative to the app's origin. */
export function feedPath(token: string): string {
  return `/api/kalender/${token}.ics`;
}
