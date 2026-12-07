// The inbox (#84): what a person sees under /benachrichtigungen and in the
// bell. Every function takes the signed-in person's id and only ever touches
// that person's rows.

import type { Role } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { kindAllowed, kindDef, KINDS, render, type KindGroup, type Rendered } from "@/lib/notify/catalogue";
import { loadTargets } from "@/lib/notify/targets";
import { safeInternalPath } from "@/lib/safe-redirect";

/** Read items are kept this long. */
export const READ_KEEP_DAYS = 180;
export const INBOX_LIMIT = 100;

/**
 * Kinds the person may see now. Someone who is no longer an admin keeps their
 * old activity items in the table, but no longer sees them.
 */
function visible(role: Role): { kind?: { in: string[] } } {
  return role === "ADMIN" ? {} : { kind: { in: KINDS.filter((k) => kindAllowed(k, role)).map((k) => k.key) } };
}

/** Unread items that still ask for something (resolved ones do not count). */
export function unreadCount(userId: string, role: Role): Promise<number> {
  return prisma.notification.count({ where: { userId, inApp: true, readAt: null, resolvedAt: null, ...visible(role) } });
}

export interface InboxItem extends Rendered {
  id: string;
  kind: string;
  group: KindGroup;
  createdAt: Date;
  read: boolean;
  resolved: boolean;
}

/** Delete this person's read items past the keep period. */
export async function pruneRead(userId: string, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - READ_KEEP_DAYS * 86_400_000);
  const res = await prisma.notification.deleteMany({ where: { userId, readAt: { not: null }, createdAt: { lt: cutoff } } });
  return res.count;
}

/** The newest items, rendered, optionally only one group (admins only). */
export async function listInbox(userId: string, role: Role, group?: KindGroup): Promise<InboxItem[]> {
  await pruneRead(userId);
  const kinds =
    group && role === "ADMIN" ? KINDS.filter((k) => k.group === group && kindAllowed(k, role)).map((k) => k.key) : null;
  const rows = await prisma.notification.findMany({
    where: { userId, inApp: true, ...(kinds ? { kind: { in: kinds } } : visible(role)) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: INBOX_LIMIT,
  });
  const targets = await loadTargets(rows);
  return rows.map((n) => {
    const r = render(n, targets.get(n.id) ?? {});
    return {
      ...r,
      id: n.id,
      kind: n.kind,
      group: kindDef(n.kind)?.group ?? "system",
      createdAt: n.createdAt,
      read: n.readAt !== null,
      resolved: n.resolvedAt !== null,
    };
  });
}

/**
 * Mark one of the person's items read and return where it leads. The link
 * comes from the catalogue and must be an internal path; anything else (or an
 * id that is not theirs) gives null.
 */
export async function openItem(userId: string, role: Role, id: string): Promise<string | null> {
  const n = await prisma.notification.findFirst({ where: { id, userId, inApp: true, ...visible(role) } });
  if (!n) return null;
  if (!n.readAt) await prisma.notification.updateMany({ where: { id, userId, readAt: null }, data: { readAt: new Date() } });
  const targets = await loadTargets([n]);
  return safeInternalPath(render(n, targets.get(n.id) ?? {}).href);
}

export async function markAllRead(userId: string, role: Role): Promise<void> {
  await prisma.notification.updateMany({ where: { userId, inApp: true, readAt: null, ...visible(role) }, data: { readAt: new Date() } });
}
