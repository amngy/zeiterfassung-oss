// Database side of single sign-on (#25): resolving an identity to an app user,
// linking, listing and unlinking. The decisions themselves are in sso-resolve.

import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { decideSsoSignIn, type SsoIdentity, type SsoRefusal } from "@/lib/sso-resolve";

export interface SsoSessionUser {
  id: string;
  name: string;
  email: string;
  role: "ADMIN" | "EMPLOYEE";
  sessionVersion: number;
}

export type SsoResolution =
  | { ok: true; user: SsoSessionUser; linked: boolean }
  | { ok: false; reason: SsoRefusal };

const USER_SELECT = {
  id: true, name: true, email: true, role: true, active: true, anonymizedAt: true, sessionVersion: true,
} as const;

type UserRow = Prisma.UserGetPayload<{ select: typeof USER_SELECT }>;

const lite = (u: UserRow) => ({ id: u.id, active: u.active, anonymised: u.anonymizedAt !== null, role: u.role });
const sessionUser = (u: UserRow): SsoSessionUser => ({
  id: u.id, name: u.name, email: u.email, role: u.role, sessionVersion: u.sessionVersion,
});

/** The refusal is audited with its reason code only: no address, no subject. */
export async function auditSsoRefusal(provider: string, reason: SsoRefusal, userId: string | null = null): Promise<void> {
  try {
    await writeAudit(prisma, {
      actorUserId: null, action: "sso.refused", targetType: "User", targetId: userId,
      newValue: { provider }, reason,
    });
  } catch {
    // Never let the audit trail turn a refusal into a different failure.
  }
}

/** Sign-in path: find the user for an identity, linking on first use where allowed. */
export async function resolveSsoSignIn(identity: SsoIdentity): Promise<SsoResolution> {
  const account = await prisma.account.findUnique({
    where: { provider_subject: { provider: identity.provider, subject: identity.subject } },
    include: { user: { select: USER_SELECT } },
  });

  let byEmail: Awaited<ReturnType<typeof findByEmail>> = null;
  if (!account && identity.email && identity.emailVerified) byEmail = await findByEmail(identity);

  const decision = decideSsoSignIn({
    identity,
    byAccount: account ? lite(account.user) : null,
    byEmail: byEmail ? { ...lite(byEmail.user), hasAccountForProvider: byEmail.hasAccountForProvider } : null,
  });

  if (decision.action === "refuse") {
    await auditSsoRefusal(identity.provider, decision.reason, account?.userId ?? byEmail?.user.id ?? null);
    return { ok: false, reason: decision.reason };
  }

  if (decision.action === "login") {
    const user = account!.user;
    await prisma.account.update({ where: { id: account!.id }, data: { lastLoginAt: new Date() } });
    await writeAudit(prisma, {
      actorUserId: user.id, action: "sso.login", targetType: "User", targetId: user.id,
      newValue: { provider: identity.provider },
    });
    return { ok: true, user: sessionUser(user), linked: false };
  }

  const user = byEmail!.user;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.account.create({
        data: {
          userId: user.id, provider: identity.provider, subject: identity.subject,
          email: identity.email, lastLoginAt: new Date(),
        },
      });
      await writeAudit(tx, {
        actorUserId: user.id, action: "sso.linked", targetType: "User", targetId: user.id,
        newValue: { provider: identity.provider, manual: false },
      });
    });
  } catch (e) {
    // The unique constraints are the real guard against a concurrent link.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      await auditSsoRefusal(identity.provider, "conflict", user.id);
      return { ok: false, reason: "conflict" };
    }
    throw e;
  }
  await writeAudit(prisma, {
    actorUserId: user.id, action: "sso.login", targetType: "User", targetId: user.id,
    newValue: { provider: identity.provider },
  });
  return { ok: true, user: sessionUser(user), linked: true };
}

async function findByEmail(identity: SsoIdentity) {
  const user = await prisma.user.findUnique({
    where: { email: identity.email! },
    select: { ...USER_SELECT, ssoAccounts: { where: { provider: identity.provider }, select: { id: true } } },
  });
  if (!user) return null;
  const { ssoAccounts, ...rest } = user;
  return { user: rest as UserRow, hasAccountForProvider: ssoAccounts.length > 0 };
}

/**
 * Manual link from /konto: the signed-in user attaches an identity they just
 * proved at the IdP. Any user may do this for themselves; it is the only way
 * an administrator gets linked. The address is not consulted at all.
 */
export async function linkSsoAccountManually(userId: string, identity: SsoIdentity): Promise<SsoResolution> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: USER_SELECT });
  if (!user) return { ok: false, reason: "unknown_user" };
  if (user.anonymizedAt) return { ok: false, reason: "anonymised" };
  if (!user.active) return { ok: false, reason: "inactive" };

  try {
    await prisma.$transaction(async (tx) => {
      await tx.account.create({
        data: { userId, provider: identity.provider, subject: identity.subject, email: identity.email },
      });
      await writeAudit(tx, {
        actorUserId: userId, action: "sso.linked", targetType: "User", targetId: userId,
        newValue: { provider: identity.provider, manual: true },
      });
    });
  } catch (e) {
    // Subject linked to someone else, or this user already has an identity here.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return { ok: false, reason: "subject_taken" };
    }
    throw e;
  }
  return { ok: true, user: sessionUser(user), linked: true };
}

export interface LinkedSsoAccount {
  id: string;
  provider: string;
  email: string | null;
  linkedAt: Date;
  lastLoginAt: Date | null;
}

export async function listSsoAccounts(userId: string): Promise<LinkedSsoAccount[]> {
  return prisma.account.findMany({
    where: { userId },
    orderBy: { linkedAt: "asc" },
    select: { id: true, provider: true, email: true, linkedAt: true, lastLoginAt: true },
  });
}

/** Which of these users have at least one linked identity (for list views). */
export async function usersWithSsoAccount(userIds: string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const rows = await prisma.account.findMany({
    where: { userId: { in: userIds } },
    select: { userId: true },
    distinct: ["userId"],
  });
  return new Set(rows.map((r) => r.userId));
}

/**
 * Remove a link. The caller decides who may (the user for themselves, an admin
 * for anyone); this writes the audit row. The next SSO login by that identity
 * is then treated as a first login again.
 */
export async function unlinkSsoAccount(args: { actorId: string; userId: string; provider: string }): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const res = await tx.account.deleteMany({ where: { userId: args.userId, provider: args.provider } });
    if (res.count === 0) return false;
    await writeAudit(tx, {
      actorUserId: args.actorId, action: "sso.unlinked", targetType: "User", targetId: args.userId,
      newValue: { provider: args.provider },
    });
    return true;
  });
}
