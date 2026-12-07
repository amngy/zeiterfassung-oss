// Single sign-on configuration (#25), parsed from the environment. Pure: no
// Prisma, no Auth.js, so it is unit-testable and safe to import anywhere.
//
// A provider is registered only when its variables are set. A provider that is
// HALF configured (an id but no secret, Google without a domain) is a
// configuration error and throws, instead of silently running with weaker
// checks than the operator believes they have.

export type SsoProviderId = "microsoft-entra-id" | "google" | "oidc";

export interface EnabledProvider {
  id: SsoProviderId;
  /** Button label, e.g. "Microsoft". */
  label: string;
  /** Origin of the IdP's authorization endpoint (CSP `form-action`). */
  origin: string;
}

export interface SsoConfig {
  entra?: { clientId: string; clientSecret: string; issuer: string; tenantId: string };
  google?: { clientId: string; clientSecret: string; hostedDomain: string };
  oidc?: { clientId: string; clientSecret: string; issuer: string; label: string };
}

type Env = Record<string, string | undefined>;

export class SsoConfigError extends Error {
  constructor(message: string) {
    super(`SSO-Konfiguration: ${message}`);
    this.name = "SsoConfigError";
  }
}

const ENTRA_ORIGIN = "https://login.microsoftonline.com";
const GOOGLE_ORIGIN = "https://accounts.google.com";

// Only a concrete tenant: "common", "organizations" and "consumers" accept
// accounts from ANY tenant (or personal accounts), which would let strangers
// reach the callback and makes `tid` meaningless as a boundary.
const ENTRA_ISSUER = /^https:\/\/login\.microsoftonline\.com\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/v2\.0\/?$/i;

function set(env: Env, name: string): string | undefined {
  const v = env[name]?.trim();
  return v ? v : undefined;
}

/** All variables of one provider: none set → undefined, some → every one required. */
function group(env: Env, names: string[], what: string): Record<string, string> | undefined {
  const values = names.map((n) => [n, set(env, n)] as const);
  if (values.every(([, v]) => v === undefined)) return undefined;
  const missing = values.filter(([, v]) => v === undefined).map(([n]) => n);
  if (missing.length > 0) throw new SsoConfigError(`${what} ist unvollständig, es fehlt: ${missing.join(", ")}.`);
  return Object.fromEntries(values) as Record<string, string>;
}

export function parseSsoEnv(env: Env): SsoConfig {
  const config: SsoConfig = {};

  const entra = group(
    env,
    ["AUTH_MICROSOFT_ENTRA_ID_ID", "AUTH_MICROSOFT_ENTRA_ID_SECRET", "AUTH_MICROSOFT_ENTRA_ID_ISSUER"],
    "Microsoft Entra ID",
  );
  if (entra) {
    const issuer = entra.AUTH_MICROSOFT_ENTRA_ID_ISSUER!;
    const match = ENTRA_ISSUER.exec(issuer);
    if (!match) {
      throw new SsoConfigError(
        "AUTH_MICROSOFT_ENTRA_ID_ISSUER muss https://login.microsoftonline.com/<Tenant-ID>/v2.0 lauten, " +
          "mit der Tenant-ID (GUID) des eigenen Verzeichnisses. common, organizations und consumers sind nicht erlaubt.",
      );
    }
    config.entra = {
      clientId: entra.AUTH_MICROSOFT_ENTRA_ID_ID!,
      clientSecret: entra.AUTH_MICROSOFT_ENTRA_ID_SECRET!,
      issuer: issuer.replace(/\/$/, ""),
      tenantId: match[1]!.toLowerCase(),
    };
  }

  const google = group(env, ["AUTH_GOOGLE_ID", "AUTH_GOOGLE_SECRET", "AUTH_GOOGLE_HD"], "Google");
  if (google) {
    const hostedDomain = google.AUTH_GOOGLE_HD!.toLowerCase();
    // A bare domain, as in the `hd` claim: "firma.de", not an e-mail or a URL.
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(hostedDomain)) {
      throw new SsoConfigError("AUTH_GOOGLE_HD muss eine Domain wie firma.de sein.");
    }
    config.google = {
      clientId: google.AUTH_GOOGLE_ID!,
      clientSecret: google.AUTH_GOOGLE_SECRET!,
      hostedDomain,
    };
  }

  const oidc = group(env, ["AUTH_OIDC_ID", "AUTH_OIDC_SECRET", "AUTH_OIDC_ISSUER"], "OIDC");
  if (oidc) {
    let issuer: URL;
    try {
      issuer = new URL(oidc.AUTH_OIDC_ISSUER!);
    } catch {
      throw new SsoConfigError("AUTH_OIDC_ISSUER ist keine gültige URL.");
    }
    // Plain http only for a loopback IdP (local development, the e2e mock).
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(issuer.hostname);
    if (issuer.protocol !== "https:" && !(issuer.protocol === "http:" && loopback)) {
      throw new SsoConfigError("AUTH_OIDC_ISSUER muss mit https:// beginnen.");
    }
    config.oidc = {
      clientId: oidc.AUTH_OIDC_ID!,
      clientSecret: oidc.AUTH_OIDC_SECRET!,
      issuer: oidc.AUTH_OIDC_ISSUER!.replace(/\/$/, ""),
      label: set(env, "AUTH_OIDC_NAME") ?? "SSO",
    };
  }

  return config;
}

export function enabledProvidersOf(config: SsoConfig): EnabledProvider[] {
  const list: EnabledProvider[] = [];
  if (config.entra) list.push({ id: "microsoft-entra-id", label: "Microsoft", origin: ENTRA_ORIGIN });
  if (config.google) list.push({ id: "google", label: "Google", origin: GOOGLE_ORIGIN });
  if (config.oidc) list.push({ id: "oidc", label: config.oidc.label, origin: new URL(config.oidc.issuer).origin });
  return list;
}

/** How long an SSO session lasts, in hours (AUTH_SSO_SESSION_HOURS, default 12). */
export function ssoSessionHours(env: Env): number {
  const raw = set(env, "AUTH_SSO_SESSION_HOURS");
  if (raw === undefined) return 12;
  const hours = Number(raw);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 30) {
    throw new SsoConfigError("AUTH_SSO_SESSION_HOURS muss eine Zahl zwischen 1 und 720 sein.");
  }
  return hours;
}

// ── Read-only status for Einstellungen → Anmeldung ───────────────────────────

export interface SsoProviderStatus {
  id: SsoProviderId;
  name: string;
  active: boolean;
  /** Non-secret facts of an active provider: label, value. */
  details: { label: string; value: string }[];
  /** The variables an operator sets to switch it on (names only). */
  variables: string[];
  /** Redirect URI to register at the provider; null without a valid AUTH_URL. */
  callbackUrl: string | null;
}

export interface SsoStatus {
  providers: SsoProviderStatus[];
  /** "set" with a valid URL, "invalid" when set but unusable, "missing". */
  authUrl: { state: "set" | "invalid" | "missing"; origin: string | null };
  trustHost: boolean;
  sessionHours: number;
}

function withoutCredentials(url: string): string {
  const u = new URL(url);
  u.username = "";
  u.password = "";
  return u.toString().replace(/\/$/, "");
}

/**
 * What the Anmeldung tab shows. Built from the parsed config and the variable
 * NAMES only: no client secret, client ID or any other credential is read into
 * the result, not even a prefix.
 */
export function ssoStatus(env: Env, config: SsoConfig): SsoStatus {
  const raw = set(env, "AUTH_URL");
  let origin: string | null = null;
  if (raw) {
    try {
      const url = new URL(raw);
      if (url.protocol === "https:" || url.protocol === "http:") origin = url.origin;
    } catch {
      // reported as "invalid"
    }
  }
  const callback = (id: SsoProviderId) => (origin ? `${origin}/api/auth/callback/${id}` : null);
  return {
    providers: [
      {
        id: "microsoft-entra-id",
        name: "Microsoft Entra ID",
        active: !!config.entra,
        details: config.entra ? [{ label: "Tenant-ID", value: config.entra.tenantId }] : [],
        variables: ["AUTH_MICROSOFT_ENTRA_ID_ID", "AUTH_MICROSOFT_ENTRA_ID_SECRET", "AUTH_MICROSOFT_ENTRA_ID_ISSUER"],
        callbackUrl: callback("microsoft-entra-id"),
      },
      {
        id: "google",
        name: "Google Workspace",
        active: !!config.google,
        details: config.google ? [{ label: "Domain", value: config.google.hostedDomain }] : [],
        variables: ["AUTH_GOOGLE_ID", "AUTH_GOOGLE_SECRET", "AUTH_GOOGLE_HD"],
        callbackUrl: callback("google"),
      },
      {
        id: "oidc",
        name: "OpenID Connect",
        active: !!config.oidc,
        details: config.oidc
          ? [
              { label: "Name", value: config.oidc.label },
              { label: "Aussteller", value: withoutCredentials(config.oidc.issuer) },
            ]
          : [],
        variables: ["AUTH_OIDC_ID", "AUTH_OIDC_SECRET", "AUTH_OIDC_ISSUER", "AUTH_OIDC_NAME (optional)"],
        callbackUrl: callback("oidc"),
      },
    ],
    authUrl: { state: raw ? (origin ? "set" : "invalid") : "missing", origin },
    trustHost: ["true", "1"].includes((set(env, "AUTH_TRUST_HOST") ?? "").toLowerCase()),
    sessionHours: ssoSessionHours(env),
  };
}
