import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import {
  AUTOREPLY_GOOGLE_PURPOSE,
  AUTOREPLY_GRAPH_PURPOSE,
  parseStoredAutoReply,
  type StoredAutoReply,
} from "@/lib/autoreply/config";
import { settingsSecretKey } from "@/lib/mail/store";
import { open, seal, type OpenResult } from "@/lib/secret-box";

// The Setting row "autoReplyTransport": the admin form's Microsoft 365 or Google
// Workspace settings, the secret sealed with its own purpose strings. Server
// only. getAppSettings() never passes this row on, and nothing here returns a
// secret or ciphertext to a caller that renders it: pages get "is set" and a
// status, never the value.

type Db = PrismaClient | Prisma.TransactionClient;

export const AUTOREPLY_TRANSPORT_KEY = "autoReplyTransport";

/** Opens a sealed value for one purpose; a malformed key reads as "key". */
export function openAutoReplySecret(sealed: string, purpose: string): OpenResult {
  try {
    return open(sealed, purpose, settingsSecretKey());
  } catch {
    return { ok: false, reason: "key" };
  }
}

export function sealAutoReplyGraphSecret(secret: string): string {
  return seal(secret, AUTOREPLY_GRAPH_PURPOSE, settingsSecretKey());
}

export function sealAutoReplyGoogleKey(json: string): string {
  return seal(json, AUTOREPLY_GOOGLE_PURPOSE, settingsSecretKey());
}

export function openAutoReplyGraphSecret(sealed: string): OpenResult {
  return openAutoReplySecret(sealed, AUTOREPLY_GRAPH_PURPOSE);
}

export function openAutoReplyGoogleKey(sealed: string): OpenResult {
  return openAutoReplySecret(sealed, AUTOREPLY_GOOGLE_PURPOSE);
}

/** The row as stored (any shape), or null. For the resolver only. */
export async function readRawAutoReplyTransport(db: Db = prisma): Promise<unknown> {
  const row = await db.setting.findUnique({ where: { key: AUTOREPLY_TRANSPORT_KEY } });
  return row?.value ?? null;
}

/** The row when it has the expected shape. */
export async function readStoredAutoReply(db: Db = prisma): Promise<StoredAutoReply | null> {
  return parseStoredAutoReply(await readRawAutoReplyTransport(db));
}

export async function writeStoredAutoReply(value: StoredAutoReply, db: Db = prisma): Promise<void> {
  await db.setting.upsert({
    where: { key: AUTOREPLY_TRANSPORT_KEY },
    create: { key: AUTOREPLY_TRANSPORT_KEY, value: value as unknown as Prisma.InputJsonObject },
    update: { value: value as unknown as Prisma.InputJsonObject },
  });
}
