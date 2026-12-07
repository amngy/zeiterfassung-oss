import { describe, expect, it } from "vitest";
import { deriveSecretKey, open, seal, SecretKeyError } from "./secret-box";

const PURPOSE = "zeiterfassung:setting:mailTransport:password:v1";
const key = deriveSecretKey({ AUTH_SECRET: "a-long-test-secret-value" });

describe("deriveSecretKey", () => {
  it("derives from AUTH_SECRET, with the same fallbacks as the terminals", () => {
    expect(deriveSecretKey({ AUTH_SECRET: "x" }).keyId).toMatch(/^[0-9a-f]{8}$/);
    expect(deriveSecretKey({ AUTH_SECRET_1: "x" }).keyId).toBe(deriveSecretKey({ AUTH_SECRET: "x" }).keyId);
    expect(deriveSecretKey({ AUTH_SECRET: "y" }).keyId).not.toBe(deriveSecretKey({ AUTH_SECRET: "x" }).keyId);
    expect(() => deriveSecretKey({})).toThrow(SecretKeyError);
  });

  it("prefers SETTINGS_ENCRYPTION_KEY", () => {
    const dedicated = Buffer.alloc(32, 7).toString("base64");
    const a = deriveSecretKey({ AUTH_SECRET: "x", SETTINGS_ENCRYPTION_KEY: dedicated });
    expect(a.keyId).not.toBe(deriveSecretKey({ AUTH_SECRET: "x" }).keyId);
    expect(deriveSecretKey({ AUTH_SECRET: "other", SETTINGS_ENCRYPTION_KEY: dedicated }).keyId).toBe(a.keyId);
  });

  it("throws on a malformed or short key, without echoing it", () => {
    for (const bad of ["not base64!!", Buffer.alloc(16).toString("base64"), "abc"]) {
      let message = "";
      try {
        deriveSecretKey({ AUTH_SECRET: "x", SETTINGS_ENCRYPTION_KEY: bad });
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message).toContain("SETTINGS_ENCRYPTION_KEY");
      expect(message).not.toContain(bad);
    }
  });

  it("ignores a blank SETTINGS_ENCRYPTION_KEY", () => {
    expect(deriveSecretKey({ AUTH_SECRET: "x", SETTINGS_ENCRYPTION_KEY: "  " }).keyId).toBe(
      deriveSecretKey({ AUTH_SECRET: "x" }).keyId,
    );
  });
});

describe("seal and open", () => {
  it("round-trips, including unicode, and never repeats an IV", () => {
    const a = seal("pässwörd 🔑", PURPOSE, key);
    const b = seal("pässwörd 🔑", PURPOSE, key);
    expect(a).not.toBe(b);
    expect(a).not.toContain("pässwörd");
    expect(open(a, PURPOSE, key)).toEqual({ ok: true, value: "pässwörd 🔑" });
    expect(a.startsWith(`v1.${key.keyId}.`)).toBe(true);
  });

  it("fails for another purpose", () => {
    expect(open(seal("secret", PURPOSE, key), "other:purpose", key)).toEqual({ ok: false, reason: "invalid" });
  });

  it("fails when the IV, tag or ciphertext was changed", () => {
    const parts = seal("secret", PURPOSE, key).split(".");
    for (const i of [2, 3, 4]) {
      const copy = [...parts];
      const buf = Buffer.from(copy[i]!, "base64url");
      buf[0] = buf[0]! ^ 1;
      copy[i] = buf.toString("base64url");
      expect(open(copy.join("."), PURPOSE, key)).toEqual({ ok: false, reason: "invalid" });
    }
  });

  it("reports another key as a key mismatch", () => {
    const other = deriveSecretKey({ AUTH_SECRET: "rotated" });
    expect(open(seal("secret", PURPOSE, key), PURPOSE, other)).toEqual({ ok: false, reason: "key" });
  });

  it("rejects malformed input", () => {
    for (const bad of ["", "v1", "v2.a.b.c.d", "v1.x.y.z", `v1.${key.keyId}.AAAA.AAAA.AAAA`]) {
      expect(open(bad, PURPOSE, key).ok).toBe(false);
    }
  });
});
