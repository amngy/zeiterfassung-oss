import { describe, expect, it } from "vitest";
import {
  INVITE_LIFETIME_MS,
  RESET_COOLDOWN_MS,
  RESET_LIFETIME_MS,
  UNUSABLE_PASSWORD_HASH,
  hasUsablePassword,
  inResetCooldown,
  isTokenLive,
  passwordSetupPath,
  tokenExpiry,
  tokenLifetimeMs,
} from "./account-token-format";

const NOW = new Date("2026-12-07T10:00:00Z");

describe("token lifetime", () => {
  it("is 60 minutes for a reset and 7 days for an invitation", () => {
    expect(tokenLifetimeMs("PASSWORD_RESET")).toBe(60 * 60_000);
    expect(tokenLifetimeMs("INVITE")).toBe(7 * 24 * 60 * 60_000);
    expect(tokenExpiry("PASSWORD_RESET", NOW).getTime()).toBe(NOW.getTime() + RESET_LIFETIME_MS);
    expect(tokenExpiry("INVITE", NOW).getTime()).toBe(NOW.getTime() + INVITE_LIFETIME_MS);
  });

  it("is live strictly before the expiry instant", () => {
    const expiresAt = tokenExpiry("PASSWORD_RESET", NOW);
    expect(isTokenLive(expiresAt, new Date(expiresAt.getTime() - 1))).toBe(true);
    expect(isTokenLive(expiresAt, expiresAt)).toBe(false);
    expect(isTokenLive(expiresAt, new Date(expiresAt.getTime() + 1))).toBe(false);
  });
});

describe("reset cooldown", () => {
  it("blocks a second reset within five minutes only", () => {
    expect(inResetCooldown(NOW, new Date(NOW.getTime() + RESET_COOLDOWN_MS - 1))).toBe(true);
    expect(inResetCooldown(NOW, new Date(NOW.getTime() + RESET_COOLDOWN_MS))).toBe(false);
  });
});

describe("hasUsablePassword", () => {
  it("is false for an invited account and an anonymised one", () => {
    expect(hasUsablePassword({ passwordHash: UNUSABLE_PASSWORD_HASH, anonymizedAt: null })).toBe(false);
    expect(hasUsablePassword({ passwordHash: "$argon2id$v=19$x", anonymizedAt: NOW })).toBe(false);
  });
  it("is true for an account with a real hash", () => {
    expect(hasUsablePassword({ passwordHash: "$argon2id$v=19$x", anonymizedAt: null })).toBe(true);
  });
});

describe("passwordSetupPath", () => {
  it("puts the token in the path", () => {
    expect(passwordSetupPath("abc")).toBe("/passwort-setzen/abc");
  });
});
