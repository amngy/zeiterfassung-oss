import { describe, expect, it } from "vitest";
import { enabledProvidersOf, parseSsoEnv, ssoSessionHours, ssoStatus, SsoConfigError } from "./sso-config";

const TID = "11111111-2222-3333-4444-555555555555";
const entraEnv = (issuer: string) => ({
  AUTH_MICROSOFT_ENTRA_ID_ID: "id",
  AUTH_MICROSOFT_ENTRA_ID_SECRET: "secret",
  AUTH_MICROSOFT_ENTRA_ID_ISSUER: issuer,
});
const oidcEnv = (issuer: string) => ({ AUTH_OIDC_ID: "id", AUTH_OIDC_SECRET: "secret", AUTH_OIDC_ISSUER: issuer });

describe("parseSsoEnv", () => {
  it("registers nothing without variables", () => {
    expect(parseSsoEnv({})).toEqual({});
    expect(enabledProvidersOf(parseSsoEnv({}))).toEqual([]);
  });

  it("refuses multi-tenant Entra issuers and non-GUID tenants", () => {
    for (const tenant of ["common", "organizations", "consumers", "contoso.onmicrosoft.com", "1234"]) {
      expect(() => parseSsoEnv(entraEnv(`https://login.microsoftonline.com/${tenant}/v2.0`))).toThrow(SsoConfigError);
    }
    expect(() => parseSsoEnv(entraEnv(`https://evil.example/${TID}/v2.0`))).toThrow(SsoConfigError);
    expect(() => parseSsoEnv(entraEnv(`https://login.microsoftonline.com/${TID}`))).toThrow(SsoConfigError);
  });

  it("accepts a GUID issuer with or without trailing slash and extracts the tenant", () => {
    for (const suffix of ["", "/"]) {
      const cfg = parseSsoEnv(entraEnv(`https://login.microsoftonline.com/${TID.toUpperCase()}/v2.0${suffix}`));
      expect(cfg.entra?.tenantId).toBe(TID);
      expect(cfg.entra?.issuer.endsWith("/")).toBe(false);
    }
  });

  it("refuses Google without a hosted domain, and a malformed one", () => {
    expect(() => parseSsoEnv({ AUTH_GOOGLE_ID: "i", AUTH_GOOGLE_SECRET: "s" })).toThrow(/AUTH_GOOGLE_HD/);
    expect(() => parseSsoEnv({ AUTH_GOOGLE_ID: "i", AUTH_GOOGLE_SECRET: "s", AUTH_GOOGLE_HD: "a@firma.de" })).toThrow(
      SsoConfigError,
    );
    const cfg = parseSsoEnv({ AUTH_GOOGLE_ID: "i", AUTH_GOOGLE_SECRET: "s", AUTH_GOOGLE_HD: "Firma.DE" });
    expect(cfg.google?.hostedDomain).toBe("firma.de");
  });

  it("refuses a half-configured provider", () => {
    expect(() => parseSsoEnv({ AUTH_OIDC_ID: "id" })).toThrow(/AUTH_OIDC_SECRET/);
    expect(() => parseSsoEnv({ AUTH_MICROSOFT_ENTRA_ID_ID: "id" })).toThrow(SsoConfigError);
    expect(() => parseSsoEnv({ AUTH_GOOGLE_SECRET: "s" })).toThrow(SsoConfigError);
    // Blank counts as unset.
    expect(parseSsoEnv({ AUTH_OIDC_ID: "  ", AUTH_OIDC_SECRET: "", AUTH_OIDC_ISSUER: "" })).toEqual({});
  });

  it("requires https for an OIDC issuer unless it is loopback", () => {
    expect(() => parseSsoEnv(oidcEnv("http://idp.example.com"))).toThrow(SsoConfigError);
    expect(() => parseSsoEnv(oidcEnv("not a url"))).toThrow(SsoConfigError);
    expect(parseSsoEnv(oidcEnv("https://idp.example.com/realm/")).oidc?.issuer).toBe("https://idp.example.com/realm");
    expect(parseSsoEnv(oidcEnv("http://127.0.0.1:9100")).oidc?.issuer).toBe("http://127.0.0.1:9100");
    expect(parseSsoEnv(oidcEnv("http://localhost:9100")).oidc).toBeDefined();
  });

  it("lists enabled providers with label and origin", () => {
    const cfg = parseSsoEnv({ ...oidcEnv("https://idp.example.com/r"), AUTH_OIDC_NAME: "Firmenkonto" });
    expect(enabledProvidersOf(cfg)).toEqual([{ id: "oidc", label: "Firmenkonto", origin: "https://idp.example.com" }]);
  });
});

describe("ssoSessionHours", () => {
  it("defaults to 12", () => {
    expect(ssoSessionHours({})).toBe(12);
    expect(ssoSessionHours({ AUTH_SSO_SESSION_HOURS: " " })).toBe(12);
  });
  it("parses a valid number", () => {
    expect(ssoSessionHours({ AUTH_SSO_SESSION_HOURS: "8" })).toBe(8);
    expect(ssoSessionHours({ AUTH_SSO_SESSION_HOURS: "720" })).toBe(720);
  });
  it("refuses junk and out-of-range values", () => {
    for (const v of ["abc", "0", "-1", "721", "Infinity"]) {
      expect(() => ssoSessionHours({ AUTH_SSO_SESSION_HOURS: v })).toThrow(SsoConfigError);
    }
  });
});

describe("ssoStatus", () => {
  const SECRETS = ["client-id-LEAK", "client-secret-LEAK"];
  const env = {
    AUTH_URL: "https://zeit.firma.de/",
    AUTH_TRUST_HOST: "true",
    AUTH_SSO_SESSION_HOURS: "8",
    AUTH_MICROSOFT_ENTRA_ID_ID: SECRETS[0],
    AUTH_MICROSOFT_ENTRA_ID_SECRET: SECRETS[1],
    AUTH_MICROSOFT_ENTRA_ID_ISSUER: `https://login.microsoftonline.com/${TID}/v2.0`,
    AUTH_OIDC_ID: SECRETS[0],
    AUTH_OIDC_SECRET: SECRETS[1],
    AUTH_OIDC_ISSUER: "https://user:pw-LEAK@login.firma.de/realms/firma",
    AUTH_OIDC_NAME: "Firmenkonto",
  };

  it("lists every provider with status, details and callback URL", () => {
    const status = ssoStatus(env, parseSsoEnv(env));
    expect(status.providers.map((p) => [p.id, p.active])).toEqual([
      ["microsoft-entra-id", true],
      ["google", false],
      ["oidc", true],
    ]);
    expect(status.providers[0]).toMatchObject({
      details: [{ label: "Tenant-ID", value: TID }],
      callbackUrl: "https://zeit.firma.de/api/auth/callback/microsoft-entra-id",
    });
    expect(status.providers[1]).toMatchObject({ details: [], callbackUrl: "https://zeit.firma.de/api/auth/callback/google" });
    expect(status.providers[2]!.details).toEqual([
      { label: "Name", value: "Firmenkonto" },
      { label: "Aussteller", value: "https://login.firma.de/realms/firma" },
    ]);
    expect(status).toMatchObject({ authUrl: { state: "set", origin: "https://zeit.firma.de" }, trustHost: true, sessionHours: 8 });
  });

  it("names the variables of an inactive provider", () => {
    const google = ssoStatus({}, {}).providers[1]!;
    expect(google.active).toBe(false);
    expect(google.variables).toEqual(["AUTH_GOOGLE_ID", "AUTH_GOOGLE_SECRET", "AUTH_GOOGLE_HD"]);
  });

  it("contains no secret value, not even a prefix", () => {
    const json = JSON.stringify(ssoStatus(env, parseSsoEnv(env)));
    for (const secret of [...SECRETS, "pw-LEAK", "client-", "LEAK"]) expect(json).not.toContain(secret);
  });

  it("reports a missing or invalid AUTH_URL and gives no callback URLs", () => {
    const missing = ssoStatus({}, {});
    expect(missing.authUrl).toEqual({ state: "missing", origin: null });
    expect(missing.providers.every((p) => p.callbackUrl === null)).toBe(true);
    expect(ssoStatus({ AUTH_URL: "not a url" }, {}).authUrl.state).toBe("invalid");
    expect(ssoStatus({ AUTH_URL: "ftp://x.de" }, {}).authUrl.state).toBe("invalid");
    expect(ssoStatus({}, {}).trustHost).toBe(false);
    expect(ssoStatus({}, {}).sessionHours).toBe(12);
  });
});
