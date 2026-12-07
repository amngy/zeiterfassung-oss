import { describe, expect, it } from "vitest";
import { bearerToken, feedPath, hashAccessToken, looksLikeAccessToken, newAccessToken } from "./access-token-format";

describe("access tokens", () => {
  it("are 32 random bytes as base64url (43 characters) and differ every time", () => {
    const a = newAccessToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(looksLikeAccessToken(a)).toBe(true);
    expect(newAccessToken()).not.toBe(a);
  });

  it("are stored as a SHA-256 hex hash that is not the token", () => {
    const t = newAccessToken();
    expect(hashAccessToken(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashAccessToken(t)).toBe(hashAccessToken(t));
    expect(hashAccessToken(t)).not.toContain(t);
    expect(hashAccessToken("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("reject anything that cannot be one before a lookup", () => {
    for (const bad of ["", "short", "a".repeat(44), "a".repeat(42) + "!", "a".repeat(42) + ".", null, undefined]) {
      expect(looksLikeAccessToken(bad)).toBe(false);
    }
  });

  it("are read from a Bearer header", () => {
    const t = newAccessToken();
    expect(bearerToken(`Bearer ${t}`)).toBe(t);
    expect(bearerToken(`bearer ${t}`)).toBe(t);
    expect(bearerToken(t)).toBeNull();
    expect(bearerToken(`Basic ${t}`)).toBeNull();
    expect(bearerToken("Bearer nope")).toBeNull();
    expect(bearerToken(null)).toBeNull();
  });

  it("make the feed path", () => {
    expect(feedPath("x")).toBe("/api/kalender/x.ics");
  });
});
