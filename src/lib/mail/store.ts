import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import {
  MAIL_GRAPH_PURPOSE,
  MAIL_PASSWORD_PURPOSE,
  parseStoredMailTransport,
  type StoredMailTransport,
} from "@/lib/mail/config";
import { deriveSecretKey, open, seal, type OpenResult, type SecretKey } from "@/lib/secret-box";

// The Setting row "mailTransport": the admin form's SMTP or Graph settings, the
// password or Graph secret sealed. Server only. getAppSettings() never passes
// this row on (it is not a key of AppSettings), and nothing here returns the
// password or ciphertext to a caller that renders it: pages get `hasPassword`
// and a status, never the value.

type Db = PrismaClient | Prisma.TransactionClient;

const KEY = "mailTransport";

let secret: SecretKey | null = null;

/** The key for settings secrets. Throws SecretKeyError on a malformed one. */
export function settingsSecretKey(): SecretKey {
  secret ??= deriveSecretKey(process.env);
  return secret;
}

/** Opens a sealed value for one purpose; a malformed key reads as "key". */
export function openMailSecret(sealed: string, purpose: string): OpenResult {
  try {
    return open(sealed, purpose, settingsSecretKey());
  } catch {
    return { ok: false, reason: "key" };
  }
}

export function sealMailPassword(password: string): string {
  return seal(password, MAIL_PASSWORD_PURPOSE, settingsSecretKey());
}

export function openMailPassword(sealed: string): OpenResult {
  return openMailSecret(sealed, MAIL_PASSWORD_PURPOSE);
}

/** The Graph client secret or certificate PEM. */
export function sealGraphSecret(secret: string): string {
  return seal(secret, MAIL_GRAPH_PURPOSE, settingsSecretKey());
}

export function openGraphSecret(sealed: string): OpenResult {
  return openMailSecret(sealed, MAIL_GRAPH_PURPOSE);
}

/** The row as stored (any shape), or null. For the resolver only. */
export async function readRawMailTransport(db: Db = prisma): Promise<unknown> {
  const row = await db.setting.findUnique({ where: { key: KEY } });
  return row?.value ?? null;
}

/** The row when it has the expected shape. */
export async function readStoredMailTransport(db: Db = prisma): Promise<StoredMailTransport | null> {
  return parseStoredMailTransport(await readRawMailTransport(db));
}

export async function writeStoredMailTransport(value: StoredMailTransport, db: Db = prisma): Promise<void> {
  await db.setting.upsert({
    where: { key: KEY },
    create: { key: KEY, value: value as unknown as Prisma.InputJsonObject },
    update: { value: value as unknown as Prisma.InputJsonObject },
  });
}
