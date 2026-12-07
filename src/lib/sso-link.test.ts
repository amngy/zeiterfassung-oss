import { describe, expect, it } from "vitest";
import { createLinkToken, SSO_LINK_TTL_SECONDS, verifyLinkToken } from "./sso-link";

const SECRET = "test-secret-test-secret-test-secret";
const NOW = 1_800_000_000_000;

describe("link token", () => {
  it("round-trips", () => {
    const t = createLinkToken("user1", "google", SECRET, NOW);
    expect(verifyLinkToken(t, SECRET, NOW + 1000)).toEqual({ userId: "user1", provider: "google" });
  });
  it("rejects a tampered MAC or payload", () => {
    const t = createLinkToken("user1", "oidc", SECRET, NOW);
    const parts = t.split(".");
    expect(verifyLinkToken(`${t.slice(0, -2)}xx`, SECRET, NOW)).toBeNull();
    expect(verifyLinkToken([ "user2", ...parts.slice(1)].join("."), SECRET, NOW)).toBeNull();
    expect(verifyLinkToken([parts[0], "google", ...parts.slice(2)].join("."), SECRET, NOW)).toBeNull();
  });
  it("rejects the wrong secret", () => {
    expect(verifyLinkToken(createLinkToken("u", "oidc", SECRET, NOW), "other-secret", NOW)).toBeNull();
  });
  it("rejects an expired token", () => {
    const t = createLinkToken("u", "oidc", SECRET, NOW);
    expect(verifyLinkToken(t, SECRET, NOW + (SSO_LINK_TTL_SECONDS - 1) * 1000)).not.toBeNull();
    expect(verifyLinkToken(t, SECRET, NOW + (SSO_LINK_TTL_SECONDS + 1) * 1000)).toBeNull();
  });
  it("rejects an unknown provider even when correctly signed", () => {
    const t = createLinkToken("u", "github" as never, SECRET, NOW);
    expect(verifyLinkToken(t, SECRET, NOW)).toBeNull();
  });
  it("rejects missing or malformed tokens", () => {
    expect(verifyLinkToken(undefined, SECRET)).toBeNull();
    expect(verifyLinkToken("", SECRET)).toBeNull();
    expect(verifyLinkToken("a.b.c", SECRET)).toBeNull();
  });
});
