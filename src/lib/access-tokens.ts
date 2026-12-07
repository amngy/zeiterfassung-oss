import type { AccessTokenKind } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { absenceLabel, feedWindow, type FeedSpell } from "@/lib/calendar-feed";
import { hashAccessToken, looksLikeAccessToken, newAccessToken } from "@/lib/access-token-format";
import { getAppSettings } from "@/lib/settings";
import { berlinDayKey } from "@/lib/time";

// Access tokens for the calendar feed and the read API (#26). A token is shown
// once; only its SHA-256 hash is stored (like the terminal device token).
// Lookup is by that hash through the unique index. The tokens are 256 random
// bits, so guessing one is infeasible and no extra throttling is needed.

export class AccessTokenError extends Error {}

/** `lastUsedAt` is refreshed at most this often, so a polling client does not write on every request. */
const LAST_USED_RESOLUTION_MS = 60 * 60_000;

export interface IssuedToken {
  id: string;
  token: string;
}

/**
 * Give a person a new calendar feed URL token. An existing one is replaced
 * (rotation): the old URL stops working at once.
 */
export async function createFeedToken(userId: string): Promise<IssuedToken & { rotated: boolean }> {
  const token = newAccessToken();
  return prisma.$transaction(async (tx) => {
    const removed = await tx.accessToken.deleteMany({ where: { userId, kind: "CALENDAR_FEED" } });
    const created = await tx.accessToken.create({
      data: { userId, kind: "CALENDAR_FEED", tokenHash: hashAccessToken(token) },
      select: { id: true },
    });
    await writeAudit(tx, {
      actorUserId: userId,
      action: removed.count > 0 ? "token.calendar.rotate" : "token.calendar.create",
      targetType: "User",
      targetId: userId,
    });
    return { id: created.id, token, rotated: removed.count > 0 };
  });
}

export async function revokeFeedToken(userId: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const removed = await tx.accessToken.deleteMany({ where: { userId, kind: "CALENDAR_FEED" } });
    if (removed.count === 0) return false;
    await writeAudit(tx, {
      actorUserId: userId,
      action: "token.calendar.revoke",
      targetType: "User",
      targetId: userId,
    });
    return true;
  });
}

export async function hasFeedToken(userId: string): Promise<boolean> {
  return (await prisma.accessToken.count({ where: { userId, kind: "CALENDAR_FEED" } })) > 0;
}

export async function createApiToken(adminId: string, label: string): Promise<IssuedToken> {
  const clean = label.trim();
  if (clean.length === 0) throw new AccessTokenError("Bitte eine Bezeichnung angeben.");
  if (clean.length > 60) throw new AccessTokenError("Die Bezeichnung darf höchstens 60 Zeichen lang sein.");
  const token = newAccessToken();
  return prisma.$transaction(async (tx) => {
    const created = await tx.accessToken.create({
      data: { userId: adminId, kind: "API", label: clean, tokenHash: hashAccessToken(token) },
      select: { id: true },
    });
    await writeAudit(tx, {
      actorUserId: adminId,
      action: "token.api.create",
      targetType: "User",
      targetId: adminId,
      newValue: { label: clean },
    });
    return { id: created.id, token };
  });
}

export async function revokeApiToken(actorId: string, tokenId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const row = await tx.accessToken.findFirst({
      where: { id: tokenId, kind: "API" },
      select: { id: true, userId: true, label: true },
    });
    if (!row) throw new AccessTokenError("Token nicht gefunden.");
    await tx.accessToken.delete({ where: { id: row.id } });
    await writeAudit(tx, {
      actorUserId: actorId,
      action: "token.api.revoke",
      targetType: "User",
      targetId: row.userId,
      oldValue: { label: row.label },
    });
  });
}

export async function listApiTokens() {
  return prisma.accessToken.findMany({
    where: { kind: "API" },
    orderBy: { createdAt: "desc" },
    select: { id: true, label: true, createdAt: true, lastUsedAt: true, user: { select: { name: true, active: true, role: true } } },
  });
}

export type FeedScope = { team: true } | { team: false; userId: string };

export interface ResolvedToken {
  id: string;
  owner: { id: string; name: string; active: boolean; isAdmin: boolean };
  lastUsedAt: Date | null;
}

/** The token of that kind behind a presented secret, with its owner; null if unknown. */
async function resolve(kind: AccessTokenKind, presented: string | null | undefined): Promise<ResolvedToken | null> {
  if (!looksLikeAccessToken(presented)) return null;
  const row = await prisma.accessToken.findUnique({
    where: { tokenHash: hashAccessToken(presented) },
    select: {
      id: true,
      kind: true,
      lastUsedAt: true,
      user: { select: { id: true, name: true, role: true, active: true, totpEnabledAt: true } },
    },
  });
  if (!row || row.kind !== kind) return null;
  const { role, totpEnabledAt, ...owner } = row.user;
  // An administrator without a second factor acts as an employee until they
  // set one up (#14), here too: the team calendar and the API are admin data.
  return { id: row.id, owner: { ...owner, isAdmin: role === "ADMIN" && !!totpEnabledAt }, lastUsedAt: row.lastUsedAt };
}

async function touch(token: ResolvedToken, now: Date): Promise<void> {
  if (token.lastUsedAt && now.getTime() - token.lastUsedAt.getTime() < LAST_USED_RESOLUTION_MS) return;
  await prisma.accessToken.update({ where: { id: token.id }, data: { lastUsedAt: now } }).catch(() => undefined);
}

/**
 * The feed scope for a presented feed token, or null (the route answers 404).
 * Decided now, not when the token was created: a deactivated owner gets
 * nothing, a role or setting change applies at the next poll.
 */
export async function authenticateFeed(presented: string, now = new Date()): Promise<FeedScope | null> {
  const token = await resolve("CALENDAR_FEED", presented);
  if (!token || !token.owner.active) return null;
  const { calendarFeed } = await getAppSettings();
  await touch(token, now);
  return token.owner.isAdmin || calendarFeed.teamForEmployees
    ? { team: true }
    : { team: false, userId: token.owner.id };
}

/** True for a valid API token whose owner is an active administrator. */
export async function authenticateApi(presented: string | null, now = new Date()): Promise<boolean> {
  const token = await resolve("API", presented);
  if (!token || !token.owner.active || !token.owner.isAdmin) return false;
  await touch(token, now);
  return true;
}

/**
 * The absences the feed and the API may show: approved, whole or half days
 * (not hour-based), of active people, overlapping the range. Only a label is
 * derived from the type; type, note, flags, hours and status stay here.
 */
export async function loadFeedSpells(
  scope: FeedScope,
  range: { from: string; to: string },
  labelVacation: boolean,
): Promise<FeedSpell[]> {
  const rows = await prisma.absence.findMany({
    where: {
      status: "APPROVED",
      hours: null,
      startDate: { lte: new Date(`${range.to}T00:00:00.000Z`) },
      endDate: { gte: new Date(`${range.from}T00:00:00.000Z`) },
      user: { active: true, ...(scope.team ? {} : { id: scope.userId }) },
    },
    select: { userId: true, type: true, startDate: true, endDate: true, user: { select: { name: true } } },
  });
  return rows.map((r) => ({
    userId: r.userId,
    name: r.user.name,
    start: r.startDate.toISOString().slice(0, 10),
    end: r.endDate.toISOString().slice(0, 10),
    label: absenceLabel(r.type, labelVacation),
  }));
}

/** The feed window around today (30 days back, 12 months ahead). */
export function currentFeedWindow(now = new Date()): { from: string; to: string } {
  return feedWindow(berlinDayKey(now));
}
