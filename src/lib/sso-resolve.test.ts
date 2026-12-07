import { describe, expect, it } from "vitest";
import { parseSsoEnv } from "./sso-config";
import { decideSsoSignIn, identityFromClaims, type SsoIdentity, type SsoUser } from "./sso-resolve";

const TID = "11111111-2222-3333-4444-555555555555";
const config = parseSsoEnv({
  AUTH_MICROSOFT_ENTRA_ID_ID: "i",
  AUTH_MICROSOFT_ENTRA_ID_SECRET: "s",
  AUTH_MICROSOFT_ENTRA_ID_ISSUER: `https://login.microsoftonline.com/${TID}/v2.0`,
  AUTH_GOOGLE_ID: "i",
  AUTH_GOOGLE_SECRET: "s",
  AUTH_GOOGLE_HD: "firma.de",
  AUTH_OIDC_ID: "i",
  AUTH_OIDC_SECRET: "s",
  AUTH_OIDC_ISSUER: "https://idp.example.com",
});

const refused = (r: ReturnType<typeof identityFromClaims>) => (r.ok ? "ok" : r.reason);

describe("identityFromClaims", () => {
  it("Entra: subject is tid:oid, email lower-cased", () => {
    const r = identityFromClaims("microsoft-entra-id", { tid: TID.toUpperCase(), oid: "ABC", email: "Anna@Firma.de" }, config);
    expect(r).toEqual({
      ok: true,
      identity: { provider: "microsoft-entra-id", subject: `${TID}:abc`, email: "anna@firma.de", emailVerified: true },
    });
  });
  it("Entra: tenant mismatch or missing tid refused", () => {
    expect(refused(identityFromClaims("microsoft-entra-id", { tid: "99999999-2222-3333-4444-555555555555", oid: "a" }, config))).toBe("tenant");
    expect(refused(identityFromClaims("microsoft-entra-id", { oid: "a" }, config))).toBe("tenant");
  });
  it("Entra: missing oid refused; missing email gives an identity that cannot link", () => {
    expect(refused(identityFromClaims("microsoft-entra-id", { tid: TID }, config))).toBe("claims");
    const r = identityFromClaims("microsoft-entra-id", { tid: TID, oid: "a", preferred_username: "anna@firma.de" }, config);
    expect(r.ok && r.identity.email).toBeNull();
    expect(r.ok && r.identity.emailVerified).toBe(false);
  });
  it("Google: hd missing or mismatched refused", () => {
    expect(refused(identityFromClaims("google", { sub: "1", email: "a@firma.de", email_verified: true }, config))).toBe("domain");
    expect(refused(identityFromClaims("google", { sub: "1", hd: "evil.de", email_verified: true }, config))).toBe("domain");
    expect(refused(identityFromClaims("google", { hd: "firma.de" }, config))).toBe("claims");
  });
  it("Google: matching hd ok; email_verified must be exactly true", () => {
    const ok = identityFromClaims("google", { sub: "1", hd: "Firma.DE", email: "a@firma.de", email_verified: true }, config);
    expect(ok.ok && ok.identity.emailVerified).toBe(true);
    for (const v of [undefined, false, "true"]) {
      const r = identityFromClaims("google", { sub: "1", hd: "firma.de", email: "a@firma.de", email_verified: v }, config);
      expect(r.ok && r.identity.emailVerified).toBe(false);
    }
  });
  it("OIDC: email_verified false is not verified; missing sub refused", () => {
    const r = identityFromClaims("oidc", { sub: "x", email: "a@firma.de", email_verified: false }, config);
    expect(r.ok && r.identity.emailVerified).toBe(false);
    expect(refused(identityFromClaims("oidc", { email: "a@firma.de" }, config))).toBe("claims");
  });
  it("refuses a provider that is not configured", () => {
    expect(refused(identityFromClaims("oidc", { sub: "x" }, {}))).toBe("error");
  });
});

const identity: SsoIdentity = { provider: "oidc", subject: "sub1", email: "anna@firma.de", emailVerified: true };
const user = (over: Partial<SsoUser> = {}): SsoUser => ({ id: "u1", active: true, anonymised: false, role: "EMPLOYEE", ...over });
const byEmail = (over: Partial<SsoUser & { hasAccountForProvider: boolean }> = {}) => ({ ...user(), hasAccountForProvider: false, ...over });
const decide = (over: Partial<Parameters<typeof decideSsoSignIn>[0]>) =>
  decideSsoSignIn({ identity, byAccount: null, byEmail: null, ...over });

describe("decideSsoSignIn", () => {
  it("known subject logs in, even without e-mail", () => {
    expect(decide({ byAccount: user(), identity: { ...identity, email: null, emailVerified: false } })).toEqual({ action: "login", userId: "u1" });
  });
  it("known subject: admin may log in", () => {
    expect(decide({ byAccount: user({ role: "ADMIN" }) })).toEqual({ action: "login", userId: "u1" });
  });
  it("known subject but inactive or anonymised is refused", () => {
    expect(decide({ byAccount: user({ active: false }) })).toEqual({ action: "refuse", reason: "inactive" });
    expect(decide({ byAccount: user({ anonymised: true }) })).toEqual({ action: "refuse", reason: "anonymised" });
  });
  it("first login links an active employee by e-mail", () => {
    expect(decide({ byEmail: byEmail() })).toEqual({ action: "link", userId: "u1" });
  });
  it("never auto-links an admin", () => {
    expect(decide({ byEmail: byEmail({ role: "ADMIN" }) })).toEqual({ action: "refuse", reason: "admin_manual_link" });
  });
  it("refuses relink when the user already has an account for the provider", () => {
    expect(decide({ byEmail: byEmail({ hasAccountForProvider: true }) })).toEqual({ action: "refuse", reason: "provider_already_linked" });
  });
  it("refuses linking an inactive or anonymised user", () => {
    expect(decide({ byEmail: byEmail({ active: false }) })).toEqual({ action: "refuse", reason: "inactive" });
    expect(decide({ byEmail: byEmail({ anonymised: true }) })).toEqual({ action: "refuse", reason: "anonymised" });
  });
  it("refuses linking without e-mail, with unverified e-mail, or for an unknown user", () => {
    expect(decide({ identity: { ...identity, email: null, emailVerified: false }, byEmail: byEmail() })).toEqual({ action: "refuse", reason: "no_email" });
    expect(decide({ identity: { ...identity, emailVerified: false }, byEmail: byEmail() })).toEqual({ action: "refuse", reason: "email_unverified" });
    expect(decide({})).toEqual({ action: "refuse", reason: "unknown_user" });
  });
});
