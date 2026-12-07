// Single sign-on providers (#25), built from the environment at start-up.
// Node-only: it constructs the Auth.js providers. The edge-safe pieces (config
// parsing, resolution rules) live in sso-config.ts and sso-resolve.ts.
//
// Scopes are `openid email profile` and nothing else. No Graph, no Workspace
// API: the ID token carries everything the sign-in needs.

import type { NextAuthConfig } from "next-auth";
import Google from "next-auth/providers/google";
import MicrosoftEntraID from "next-auth/providers/microsoft-entra-id";
import { enabledProvidersOf, parseSsoEnv, ssoSessionHours, type EnabledProvider, type SsoProviderId } from "@/lib/sso-config";

export { SsoConfigError } from "@/lib/sso-config";
export type { EnabledProvider, SsoProviderId } from "@/lib/sso-config";

// Throws on a half-configured or unsafe provider, so a bad setup stops the
// server at start-up with a clear message instead of running half-protected.
export const ssoConfig = parseSsoEnv(process.env);

/** The providers whose button is shown and whose IdP the CSP allows. */
export const enabledProviders: EnabledProvider[] = enabledProvidersOf(ssoConfig);

export const ssoEnabled = enabledProviders.length > 0;

export const SSO_SESSION_HOURS = ssoSessionHours(process.env);

export function providerLabel(id: string): string {
  return enabledProviders.find((p) => p.id === id)?.label ?? PROVIDER_FALLBACK_LABELS[id] ?? id;
}

// For accounts linked to a provider that has since been switched off.
const PROVIDER_FALLBACK_LABELS: Record<string, string> = {
  "microsoft-entra-id": "Microsoft",
  google: "Google",
  oidc: "SSO",
};

export function isEnabledProvider(id: string): id is SsoProviderId {
  return enabledProviders.some((p) => p.id === id);
}

// state + PKCE + nonce on every provider, explicitly: Auth.js defaults to PKCE only.
const CHECKS: ("pkce" | "state" | "nonce")[] = ["pkce", "state", "nonce"];

export function ssoProviders(): NextAuthConfig["providers"] {
  const providers: NextAuthConfig["providers"] = [];
  const { entra, google, oidc } = ssoConfig;

  if (entra) {
    providers.push(
      MicrosoftEntraID({
        clientId: entra.clientId,
        clientSecret: entra.clientSecret,
        issuer: entra.issuer,
        checks: CHECKS,
        // The stock provider asks for User.Read to fetch a profile photo from
        // Microsoft Graph. We want neither the scope nor the call.
        authorization: { params: { scope: "openid profile email" } },
        // Replaces the stock profile(), which calls Graph with the access token.
        // The subject the app keys on is built from the claims in signIn; this
        // only shapes the (discarded) Auth.js user.
        profile(claims) {
          return {
            id: String(claims.oid ?? claims.sub),
            name: typeof claims.name === "string" ? claims.name : null,
            email: typeof claims.email === "string" ? claims.email : null,
            image: null,
            role: "EMPLOYEE" as const, // placeholder; the app user's role is set in signIn
          };
        },
      }),
    );
  }

  if (google) {
    providers.push(
      Google({
        clientId: google.clientId,
        clientSecret: google.clientSecret,
        checks: CHECKS,
        // `hd` only pre-selects the Workspace account in Google's chooser; the
        // enforcement is the `hd` claim check on the returned token.
        authorization: { params: { scope: "openid email profile", hd: google.hostedDomain } },
      }),
    );
  }

  if (oidc) {
    providers.push({
      id: "oidc",
      name: oidc.label,
      type: "oidc",
      issuer: oidc.issuer,
      clientId: oidc.clientId,
      clientSecret: oidc.clientSecret,
      checks: CHECKS,
      authorization: { params: { scope: "openid email profile" } },
    });
  }

  return providers;
}
