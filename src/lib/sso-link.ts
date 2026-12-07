// The short-lived cookie that ties a manual SSO link to the person who asked
// for it (#25). Set by the "Verknüpfen" button under /konto, read in the
// signIn callback. HMAC-signed with AUTH_SECRET so it cannot be forged or
// carried to another account; the callback additionally compares it with the
// signed-in session.

import { createHmac, timingSafeEqual } from "node:crypto";
import type { SsoProviderId } from "@/lib/sso-config";

export const SSO_LINK_COOKIE = "zt_sso_link";
export const SSO_LINK_TTL_SECONDS = 10 * 60;

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(`zt-sso-link:${payload}`).digest("base64url");
}

export function createLinkToken(userId: string, provider: SsoProviderId, secret: string, nowMs = Date.now()): string {
  const payload = `${userId}.${provider}.${Math.floor(nowMs / 1000) + SSO_LINK_TTL_SECONDS}`;
  return `${payload}.${sign(payload, secret)}`;
}

export function verifyLinkToken(
  token: string | undefined,
  secret: string,
  nowMs = Date.now(),
): { userId: string; provider: SsoProviderId } | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 4) return null;
  const [userId, provider, exp, mac] = parts as [string, string, string, string];
  const expected = Buffer.from(sign(`${userId}.${provider}.${exp}`, secret));
  const given = Buffer.from(mac);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  if (!(Number(exp) > nowMs / 1000)) return null;
  if (provider !== "microsoft-entra-id" && provider !== "google" && provider !== "oidc") return null;
  return { userId, provider };
}
