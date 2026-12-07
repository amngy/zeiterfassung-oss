import type { AccountTokenKind, Prisma } from "@/generated/prisma/client";
import { BRAND } from "@/config/brand";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { hashAccessToken, looksLikeAccessToken, newAccessToken } from "@/lib/access-token-format";
import {
  RESET_LIFETIME_MS,
  RESET_SOURCE_LIMIT,
  RESET_SOURCE_WINDOW_MINUTES,
  INVITE_LIFETIME_MS,
  hasUsablePassword,
  inResetCooldown,
  isTokenLive,
  passwordSetupPath,
  tokenExpiry,
} from "@/lib/account-token-format";
import { mailEnabled, mailLinkOrigin } from "@/lib/mail/runtime";
import { sendMail } from "@/lib/mail/send";
import { inviteMail, lifetimeLabel, passwordResetMail } from "@/lib/mail/templates";
import { hashPassword } from "@/lib/password";

// Single-use links that let a person set a password: "Passwort vergessen" and
// the invitation of a new account. Only the SHA-256 of a token is stored. Mail
// is sent after the database transaction has committed; a mail failure never
// rolls back or blocks anything.

export class AccountTokenError extends Error {}

const INVALID_LINK = "Dieser Link ist ungültig oder abgelaufen.";

/** Probability of deleting stale throttle rows on a request (cheap, indexed). */
const GC_PROBABILITY = 0.02;

/** Count one "Passwort vergessen" request for this source; true when over the limit. */
async function sourceLimited(ip: string): Promise<boolean> {
  try {
    const rows = await prisma.$queryRaw<{ requests: number }[]>`
      INSERT INTO "ResetRequestThrottle" ("ip", "requests", "windowStart")
      VALUES (${ip}, 1, now())
      ON CONFLICT ("ip") DO UPDATE SET
        "requests" = CASE
          WHEN "ResetRequestThrottle"."windowStart"
               <= now() - (${RESET_SOURCE_WINDOW_MINUTES}::int * interval '1 minute') THEN 1
          ELSE "ResetRequestThrottle"."requests" + 1
        END,
        "windowStart" = CASE
          WHEN "ResetRequestThrottle"."windowStart"
               <= now() - (${RESET_SOURCE_WINDOW_MINUTES}::int * interval '1 minute') THEN now()
          ELSE "ResetRequestThrottle"."windowStart"
        END
      RETURNING "requests"
    `;
    if (Math.random() < GC_PROBABILITY) {
      await prisma.$executeRaw`
        DELETE FROM "ResetRequestThrottle" WHERE "windowStart" < now() - interval '1 day'
      `;
    }
    return (rows[0]?.requests ?? 0) > RESET_SOURCE_LIMIT;
  } catch (e) {
    // Fail open: the per-account cooldown still bounds the mail one address gets.
    console.error("account-tokens: source limit check failed", e);
    return false;
  }
}

/**
 * Issue a token of `kind` inside `tx`, replacing an earlier one of the same
 * kind: only the newest link of a kind works.
 */
async function issueToken(
  tx: Prisma.TransactionClient,
  userId: string,
  kind: AccountTokenKind,
  now: Date,
): Promise<string> {
  const token = newAccessToken();
  await tx.accountToken.deleteMany({ where: { userId, kind } });
  await tx.accountToken.create({
    data: { userId, kind, tokenHash: hashAccessToken(token), expiresAt: tokenExpiry(kind, now) },
  });
  return token;
}

async function mailLink(
  user: { name: string; email: string },
  kind: AccountTokenKind,
  token: string,
): Promise<boolean> {
  const link = `${await mailLinkOrigin()}${passwordSetupPath(token)}`;
  const mail =
    kind === "INVITE"
      ? inviteMail({
          appName: BRAND.appName,
          name: user.name,
          email: user.email,
          link,
          validFor: lifetimeLabel(INVITE_LIFETIME_MS),
        })
      : passwordResetMail({
          appName: BRAND.appName,
          name: user.name,
          link,
          validFor: lifetimeLabel(RESET_LIFETIME_MS),
        });
  return sendMail({ to: user.email, ...mail });
}

/**
 * "Passwort vergessen": look the address up and, only for an active account
 * that has a password, issue a reset link and mail it. Runs AFTER the response
 * (see the action), so neither the wording nor the timing of the answer tells
 * whether the address exists. Never throws.
 */
export async function requestPasswordReset(args: { email: string; ip: string }): Promise<void> {
  try {
    if (!(await mailEnabled())) return;
    // Counted for every request, whatever the address.
    if (await sourceLimited(args.ip)) return;

    const user = await prisma.user.findUnique({
      where: { email: args.email.toLowerCase().trim() },
      select: { id: true, name: true, email: true, active: true, passwordHash: true, anonymizedAt: true },
    });
    if (!user || !user.active || !hasUsablePassword(user)) return;

    const now = new Date();
    const token = await prisma.$transaction(async (tx) => {
      // One request per account at a time, so two parallel ones cannot both pass the cooldown.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${user.id}, 0))`;
      const last = await tx.accountToken.findFirst({
        where: { userId: user.id, kind: "PASSWORD_RESET" },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      });
      if (last && inResetCooldown(last.createdAt, now)) return null;
      const issued = await issueToken(tx, user.id, "PASSWORD_RESET", now);
      await writeAudit(tx, {
        actorUserId: null,
        action: "user.password.reset.request",
        targetType: "User",
        targetId: user.id,
        newValue: { via: "self-service" },
      });
      return issued;
    });
    if (token) await mailLink(user, "PASSWORD_RESET", token);
  } catch (e) {
    console.error("account-tokens: password reset request failed", e);
  }
}

export interface SentAccountLink {
  kind: AccountTokenKind;
  /** The mail server accepted the message. */
  mailed: boolean;
}

/**
 * An administrator sends a link: an invitation when the account has no
 * password yet, otherwise a reset link. Also used right after an account was
 * created without a password.
 */
export async function sendAccountLink(args: {
  actorId: string;
  userId: string;
}): Promise<SentAccountLink> {
  if (!(await mailEnabled())) throw new AccountTokenError("Der E-Mail-Versand ist nicht eingerichtet.");
  const user = await prisma.user.findUnique({
    where: { id: args.userId },
    select: { id: true, name: true, email: true, active: true, passwordHash: true, anonymizedAt: true },
  });
  if (!user) throw new AccountTokenError("Konto nicht gefunden.");
  if (user.anonymizedAt) throw new AccountTokenError("Das Konto ist anonymisiert.");
  if (!user.active) throw new AccountTokenError("Das Konto ist deaktiviert.");

  const kind: AccountTokenKind = hasUsablePassword(user) ? "PASSWORD_RESET" : "INVITE";
  const token = await prisma.$transaction(async (tx) => {
    const issued = await issueToken(tx, user.id, kind, new Date());
    await writeAudit(tx, {
      actorUserId: args.actorId,
      action: kind === "INVITE" ? "user.invite.sent" : "user.password.reset.request",
      targetType: "User",
      targetId: user.id,
      ...(kind === "PASSWORD_RESET" ? { newValue: { via: "admin" } } : {}),
    });
    return issued;
  });
  return { kind, mailed: await mailLink(user, kind, token) };
}

/** The kind of a usable link, or null (unknown, expired, or its account is not allowed to sign in). */
export async function describeSetupToken(presented: string, now = new Date()): Promise<AccountTokenKind | null> {
  if (!looksLikeAccessToken(presented)) return null;
  const row = await prisma.accountToken.findUnique({
    where: { tokenHash: hashAccessToken(presented) },
    select: { kind: true, expiresAt: true, user: { select: { active: true, anonymizedAt: true } } },
  });
  if (!row || !isTokenLive(row.expiresAt, now) || !row.user.active || row.user.anonymizedAt) return null;
  return row.kind;
}

/**
 * Set the password behind a link. The link is claimed inside the same
 * transaction that writes the password, so it works exactly once even when two
 * requests race. Ends every session of the account, clears its login lockout
 * and throttle counters, and drops every other pending link. The second factor
 * stays as it is.
 */
export async function completePasswordSetup(args: {
  token: string;
  password: string;
  now?: Date;
}): Promise<void> {
  const now = args.now ?? new Date();
  if (!looksLikeAccessToken(args.token)) throw new AccountTokenError(INVALID_LINK);
  const tokenHash = hashAccessToken(args.token);
  const passwordHash = await hashPassword(args.password);

  await prisma.$transaction(async (tx) => {
    const row = await tx.accountToken.findUnique({
      where: { tokenHash },
      select: { id: true, userId: true, kind: true, user: { select: { active: true, anonymizedAt: true } } },
    });
    if (!row || !row.user.active || row.user.anonymizedAt) throw new AccountTokenError(INVALID_LINK);

    // The claim: a second request with the same link deletes nothing.
    const claimed = await tx.accountToken.deleteMany({
      where: { id: row.id, expiresAt: { gt: now } },
    });
    if (claimed.count !== 1) throw new AccountTokenError(INVALID_LINK);

    await tx.user.update({
      where: { id: row.userId },
      data: {
        passwordHash,
        failedLoginAttempts: 0,
        lockedUntil: null,
        // Ends every session issued before.
        sessionVersion: { increment: 1 },
      },
    });
    await tx.$executeRaw`DELETE FROM "LoginThrottle" WHERE "userId" = ${row.userId}`;
    await tx.accountToken.deleteMany({ where: { userId: row.userId } });
    await writeAudit(tx, {
      actorUserId: row.userId,
      action: row.kind === "INVITE" ? "user.invite.accepted" : "user.password.reset.self",
      targetType: "User",
      targetId: row.userId,
    });
  });
}
