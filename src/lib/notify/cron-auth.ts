import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Whether `header` is `Bearer <secret>`. Both sides are hashed first, so the
 * comparison takes the same time whatever the lengths and contents.
 */
export function bearerMatches(header: string | null, secret: string): boolean {
  const given = /^Bearer (.+)$/.exec(header ?? "")?.[1] ?? "";
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}
