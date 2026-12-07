// Who may sign in through single sign-on (#25). Pure decision logic, no I/O,
// so every refusal path is unit-tested; the database side is @/lib/sso-accounts.
//
// The rules, in short:
//  - SSO never creates a user. It signs in someone an admin created.
//  - After the first login the IdP's immutable SUBJECT identifies the person.
//    E-mail addresses get reassigned (someone leaves, a new hire gets the
//    address), so an address is only ever used for the ONE-TIME link.
//  - The app's own `active` flag always wins.

import type { SsoConfig, SsoProviderId } from "@/lib/sso-config";

type Claims = Record<string, unknown>;

export interface SsoIdentity {
  provider: SsoProviderId;
  /** Entra: "<tid>:<oid>"; Google and OIDC: `sub`. */
  subject: string;
  /** Lower-cased IdP address, or null when the IdP sent none. */
  email: string | null;
  /** Whether that address may be used to find the app user. */
  emailVerified: boolean;
}

export type SsoRefusal =
  | "claims" // no usable subject
  | "tenant" // Entra token from another tenant
  | "domain" // Google token outside the Workspace domain
  | "no_email"
  | "email_unverified"
  | "unknown_user"
  | "inactive"
  | "anonymised"
  | "admin_manual_link" // admins link by hand, never by address
  | "provider_already_linked" // the user already has another identity here
  | "subject_taken" // manual link: the identity belongs to someone else
  | "link_session" // manual link: cookie and session disagree
  | "conflict" // lost a race against another link
  | "error";

export type IdentityResult = { ok: true; identity: SsoIdentity } | { ok: false; reason: SsoRefusal };

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

/**
 * Turn the validated ID-token claims into an identity, applying the checks that
 * are specific to each provider. Signature, issuer, audience, nonce and expiry
 * are already verified by Auth.js (oauth4webapi) before this runs.
 */
export function identityFromClaims(provider: SsoProviderId, claims: Claims, config: SsoConfig): IdentityResult {
  const email = str(claims.email)?.toLowerCase() ?? null;

  switch (provider) {
    case "microsoft-entra-id": {
      if (!config.entra) return { ok: false, reason: "error" };
      const tid = str(claims.tid)?.toLowerCase();
      const oid = str(claims.oid)?.toLowerCase();
      // The issuer is already pinned to our tenant; `tid` is checked as well so
      // the boundary does not rest on one comparison.
      if (!tid || tid !== config.entra.tenantId) return { ok: false, reason: "tenant" };
      if (!oid) return { ok: false, reason: "claims" };
      // Microsoft documents `email` as mutable and optional, and does not
      // vouch for it. It is used for the one-time link only, when present; no
      // `preferred_username` fallback. The tenant is ours and assignment is
      // required, which is what makes the address trustworthy enough for that.
      return { ok: true, identity: { provider, subject: `${tid}:${oid}`, email, emailVerified: email !== null } };
    }
    case "google": {
      if (!config.google) return { ok: false, reason: "error" };
      const sub = str(claims.sub);
      if (!sub) return { ok: false, reason: "claims" };
      // The `hd` request parameter is only a hint the user can edit away; the
      // claim in the signed token is the check.
      if (str(claims.hd)?.toLowerCase() !== config.google.hostedDomain) return { ok: false, reason: "domain" };
      return { ok: true, identity: { provider, subject: sub, email, emailVerified: claims.email_verified === true } };
    }
    case "oidc": {
      if (!config.oidc) return { ok: false, reason: "error" };
      const sub = str(claims.sub);
      if (!sub) return { ok: false, reason: "claims" };
      return { ok: true, identity: { provider, subject: sub, email, emailVerified: claims.email_verified === true } };
    }
  }
}

/** The part of a user the decision needs. */
export interface SsoUser {
  id: string;
  active: boolean;
  anonymised: boolean;
  role: "ADMIN" | "EMPLOYEE" | (string & {});
}

export interface SsoDecisionInput {
  identity: SsoIdentity;
  /** The user this (provider, subject) is already linked to. */
  byAccount: SsoUser | null;
  /** The user whose app e-mail equals the identity's; only looked up when `byAccount` is null. */
  byEmail: (SsoUser & { hasAccountForProvider: boolean }) | null;
}

export type SsoDecision =
  | { action: "login"; userId: string }
  | { action: "link"; userId: string }
  | { action: "refuse"; reason: SsoRefusal };

function usable(user: SsoUser): SsoRefusal | null {
  if (user.anonymised) return "anonymised";
  if (!user.active) return "inactive";
  return null;
}

export function decideSsoSignIn({ identity, byAccount, byEmail }: SsoDecisionInput): SsoDecision {
  // 1. Known subject: nothing else matters but the app account's own state.
  if (byAccount) {
    const blocked = usable(byAccount);
    return blocked ? { action: "refuse", reason: blocked } : { action: "login", userId: byAccount.id };
  }

  // 2. First login: link by address, once, under strict conditions.
  if (!identity.email) return { action: "refuse", reason: "no_email" };
  if (!identity.emailVerified) return { action: "refuse", reason: "email_unverified" };
  if (!byEmail) return { action: "refuse", reason: "unknown_user" };
  const blocked = usable(byEmail);
  if (blocked) return { action: "refuse", reason: blocked };
  // An address match must never hand over an administrator: admins link by
  // hand under Konto, while signed in.
  if (byEmail.role === "ADMIN") return { action: "refuse", reason: "admin_manual_link" };
  // A user who already has an identity here keeps exactly that one. Otherwise
  // an address reassigned to a new person could attach a second identity.
  if (byEmail.hasAccountForProvider) return { action: "refuse", reason: "provider_already_linked" };
  return { action: "link", userId: byEmail.id };
}
