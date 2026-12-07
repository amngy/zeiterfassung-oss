// Encryption at rest for secrets kept in the database (the SMTP password).
// Pure apart from node:crypto, so it is unit tested. AES-256-GCM with a random
// 12-byte IV; the purpose string is bound in as additional authenticated data,
// so a ciphertext cannot be moved to another field.
//
// Sealed format: "v1.<keyId>.<iv>.<tag>.<ciphertext>", base64url parts.
// The keyId names the key a value was sealed with, so a rotated or missing key
// is told apart from a damaged value and can be reported to the admin.

import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";

type Env = Record<string, string | undefined>;

export class SecretKeyError extends Error {
  constructor(message: string) {
    super(`Verschlüsselung: ${message}`);
    this.name = "SecretKeyError";
  }
}

export interface SecretKey {
  key: Buffer;
  /** First 8 hex characters of a hash of the derived key. Not secret. */
  keyId: string;
}

const SALT = "zeiterfassung:secret-box:v1";
const INFO = "settings-encryption";

function derive(ikm: Buffer): SecretKey {
  const key = Buffer.from(hkdfSync("sha256", ikm, SALT, INFO, 32));
  const keyId = createHash("sha256").update("key-id:").update(key).digest("hex").slice(0, 8);
  return { key, keyId };
}

/**
 * The key for settings secrets: SETTINGS_ENCRYPTION_KEY (base64, at least 32
 * bytes) when set, otherwise derived from AUTH_SECRET. Throws on a malformed
 * key, so a typo stops the server instead of silently using another key.
 */
export function deriveSecretKey(env: Env): SecretKey {
  const configured = env.SETTINGS_ENCRYPTION_KEY?.trim();
  if (configured) {
    const bytes = /^[A-Za-z0-9+/]+={0,2}$/.test(configured) ? Buffer.from(configured, "base64") : null;
    if (!bytes || bytes.length < 32) {
      throw new SecretKeyError(
        "SETTINGS_ENCRYPTION_KEY muss base64 sein und mindestens 32 Byte ergeben (z. B. openssl rand -base64 32).",
      );
    }
    return derive(bytes);
  }
  // Same lookup as the terminal QR codes (src/lib/terminals.ts).
  const secret = env.AUTH_SECRET ?? env.AUTH_SECRET_1 ?? env.NEXTAUTH_SECRET;
  if (!secret) throw new SecretKeyError("Weder SETTINGS_ENCRYPTION_KEY noch AUTH_SECRET ist gesetzt.");
  return derive(Buffer.from(secret, "utf8"));
}

const b64 = (b: Buffer) => b.toString("base64url");

export function seal(plaintext: string, purpose: string, secret: SecretKey): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secret.key, iv);
  cipher.setAAD(Buffer.from(purpose, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return ["v1", secret.keyId, b64(iv), b64(cipher.getAuthTag()), b64(ciphertext)].join(".");
}

export type OpenResult =
  | { ok: true; value: string }
  /** "key": sealed with another key. "invalid": malformed, tampered or another purpose. */
  | { ok: false; reason: "key" | "invalid" };

export function open(sealed: string, purpose: string, secret: SecretKey): OpenResult {
  const parts = sealed.split(".");
  if (parts.length !== 5 || parts[0] !== "v1") return { ok: false, reason: "invalid" };
  const [, keyId, ivPart, tagPart, dataPart] = parts as [string, string, string, string, string];
  if (keyId !== secret.keyId) return { ok: false, reason: "key" };
  try {
    const iv = Buffer.from(ivPart, "base64url");
    const tag = Buffer.from(tagPart, "base64url");
    if (iv.length !== 12 || tag.length !== 16) return { ok: false, reason: "invalid" };
    const decipher = createDecipheriv("aes-256-gcm", secret.key, iv);
    decipher.setAAD(Buffer.from(purpose, "utf8"));
    decipher.setAuthTag(tag);
    const value = Buffer.concat([decipher.update(Buffer.from(dataPart, "base64url")), decipher.final()]);
    return { ok: true, value: value.toString("utf8") };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}
