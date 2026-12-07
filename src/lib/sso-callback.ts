// The Auth.js `signIn` callback for the SSO providers (#25). Node-only.
//
// Returns `true` to continue into the jwt callback, or a path to redirect to.
// Every refusal is the same `/login?error=sso`; the reason goes to the audit
// trail, never to the browser.

import { cookies } from "next/headers";
import { auditSsoRefusal, linkSsoAccountManually, resolveSsoSignIn } from "@/lib/sso-accounts";
import { identityFromClaims, type SsoRefusal } from "@/lib/sso-resolve";
import { ssoConfig, SSO_SESSION_HOURS } from "@/lib/sso";
import type { SsoProviderId } from "@/lib/sso-config";
import { SSO_LINK_COOKIE, verifyLinkToken } from "@/lib/sso-link";
import { SESSION_ONLY_COOKIE } from "@/lib/session-cookies";

export const SSO_ERROR_URL = "/login?error=sso";
export const SSO_LINK_DONE_URL = "/konto?linked=1";
export const SSO_LINK_FAILED_URL = "/konto?linked=0";

const SSO_PROVIDERS = new Set<string>(["microsoft-entra-id", "google", "oidc"]);

export function isSsoProvider(id: string | undefined): id is SsoProviderId {
  return !!id && SSO_PROVIDERS.has(id);
}

interface MutableUser {
  id?: string;
  name?: string | null;
  email?: string | null;
  role?: string;
  sessionVersion?: number;
  ssoExp?: number;
}

/**
 * Auth.js hands this callback the profile-derived user and later passes the
 * SAME object to the jwt callback (no adapter is configured, see
 * handleLoginOrRegister). Overwriting it here is how the app user, not the
 * IdP's, ends up in the token. The jwt callback fails closed if that ever
 * stops being true: an SSO user without `ssoExp` gets no session.
 */
export async function ssoSignIn(params: {
  provider: string;
  claims: Record<string, unknown> | undefined;
  user: MutableUser;
}): Promise<true | string> {
  const { provider, claims, user } = params;
  if (!isSsoProvider(provider) || !claims) return SSO_ERROR_URL;

  const store = await cookies();
  const linkCookie = store.get(SSO_LINK_COOKIE)?.value;
  const secret = process.env.AUTH_SECRET;
  const link = linkCookie && secret ? verifyLinkToken(linkCookie, secret) : null;
  // One use, whatever happens next.
  if (linkCookie) store.delete(SSO_LINK_COOKIE);

  const identity = identityFromClaims(provider, claims, ssoConfig);

  // ── Manual link: a signed-in person attaching their own identity ───────────
  if (link && link.provider === provider) {
    const { auth } = await import("@/auth"); // lazy: @/auth imports this module
    const session = await auth();
    if (session?.user?.id !== link.userId) {
      await auditSsoRefusal(provider, "link_session", link.userId);
      return SSO_LINK_FAILED_URL;
    }
    if (!identity.ok) {
      await auditSsoRefusal(provider, identity.reason, link.userId);
      return SSO_LINK_FAILED_URL;
    }
    const result = await linkSsoAccountManually(link.userId, identity.identity);
    if (!result.ok) {
      await auditSsoRefusal(provider, result.reason, link.userId);
      return SSO_LINK_FAILED_URL;
    }
    // No session change: the person stays signed in as they were.
    return SSO_LINK_DONE_URL;
  }

  // ── Sign-in ────────────────────────────────────────────────────────────────
  if (!identity.ok) {
    await auditSsoRefusal(provider, identity.reason);
    return SSO_ERROR_URL;
  }
  const result = await resolveSsoSignIn(identity.identity);
  if (!result.ok) return SSO_ERROR_URL;

  user.id = result.user.id;
  user.name = result.user.name;
  user.email = result.user.email;
  user.role = result.user.role;
  user.sessionVersion = result.user.sessionVersion;
  user.ssoExp = Math.floor(Date.now() / 1000 + SSO_SESSION_HOURS * 3600);

  // A leftover "Angemeldet bleiben: nein" marker from an earlier password login
  // would make the proxy strip the lifetime off this session cookie. SSO
  // sessions are bounded by `ssoExp` instead.
  store.delete(SESSION_ONLY_COOKIE);
  return true;
}

export type { SsoRefusal };
