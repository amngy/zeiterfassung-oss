// Sends the mail of notifications. A row is claimed by an atomic update of
// `emailedAt` before it is sent and released again when sending fails, so two
// callers (the `after()` flush and an overlapping cron run) never mail the
// same item twice, and a failed mail is retried by the next cron run.
//
// Never throws, and logs codes only: no names, addresses or texts.

import { BRAND } from "@/config/brand";
import { prisma } from "@/lib/db";
import { leaveNoticeLetter } from "@/lib/exports/leave-notice";
import { sendMail, type OutgoingMail } from "@/lib/mail/send";
import { digestMail } from "@/lib/mail/templates";
import { digestLine, kindDef, mailFor, render, type RenderTarget } from "@/lib/notify/catalogue";
import { linkOrigin, mailOn } from "@/lib/notify/mail-env";
import { loadTargets } from "@/lib/notify/targets";

/** A mail is retried for this long, then given up on. */
const RETRY_WINDOW_MS = 3 * 86_400_000;

const USER = { id: true, name: true, email: true, active: true, anonymizedAt: true } as const;

function mayMail(u: { active: boolean; anonymizedAt: Date | null; email: string }): boolean {
  return u.active && !u.anonymizedAt && u.email.trim().length > 0;
}

/** Kinds that cannot be shown without the row they point at. */
const NEEDS_TARGET: Record<string, keyof RenderTarget> = {
  "absence.decided": "absence",
  "correction.decided": "correction",
};

function missingTarget(kind: string, t: RenderTarget): boolean {
  const need = NEEDS_TARGET[kind];
  return !!need && !t[need];
}

/**
 * Send the immediate mails of these notifications, or of every one that is
 * still unsent (`retry`: created within the retry window and not just now).
 */
export async function sendImmediate(args: { ids?: string[]; retry?: boolean; now?: Date }): Promise<number> {
  try {
    if (!(await mailOn())) return 0;
    const now = args.now ?? new Date();
    const rows = await prisma.notification.findMany({
      where: {
        email: "IMMEDIATE",
        emailedAt: null,
        ...(args.ids ? { id: { in: args.ids } } : {}),
        ...(args.retry
          ? { createdAt: { gte: new Date(now.getTime() - RETRY_WINDOW_MS), lt: new Date(now.getTime() - 2 * 60_000) } }
          : {}),
      },
      orderBy: { createdAt: "asc" },
      take: 200,
      include: { user: { select: USER } },
    });
    if (rows.length === 0) return 0;
    const targets = await loadTargets(rows);
    const origin = await linkOrigin();
    let sent = 0;

    for (const n of rows) {
      const claimed = await prisma.notification.updateMany({
        where: { id: n.id, emailedAt: null },
        data: { emailedAt: now },
      });
      if (claimed.count !== 1) continue;
      let ok = false;
      let skip = false;
      try {
        const t = targets.get(n.id) ?? {};
        if (!mayMail(n.user) || !kindDef(n.kind) || missingTarget(n.kind, t)) {
          skip = true; // nothing to send, and nothing to retry
        } else {
          const link = `${origin}${render(n, t).href}`;
          const mail: OutgoingMail = {
            to: n.user.email,
            ...mailFor(n, t, { appName: BRAND.appName, name: n.user.name, link }),
          };
          if (n.kind === "leave.notice") {
            const year = Number((n.params as { year?: unknown } | null)?.year);
            const letter = Number.isInteger(year) ? await leaveNoticeLetter(n.userId, year) : null;
            if (!letter) skip = true;
            else
              mail.attachments = [{ filename: letter.filename, content: letter.bytes, contentType: "application/pdf" }];
          }
          if (!skip) ok = await sendMail(mail);
        }
      } catch (e) {
        console.error("notify: building a mail failed", (e as { code?: string }).code ?? "");
      }
      if (ok) sent += 1;
      else if (!skip) {
        await prisma.notification.updateMany({ where: { id: n.id }, data: { emailedAt: null } });
      }
    }
    return sent;
  } catch (e) {
    console.error("notify: sending mails failed", (e as { code?: string }).code ?? "");
    return 0;
  }
}

/** One digest mail per person, listing what has not been mailed yet. Returns the mails sent. */
export async function sendDigests(now: Date = new Date()): Promise<number> {
  try {
    if (!(await mailOn())) return 0;
    const since = new Date(now.getTime() - RETRY_WINDOW_MS * 3);
    const rows = await prisma.notification.findMany({
      where: { email: "DIGEST", emailedAt: null, createdAt: { gte: since } },
      orderBy: { createdAt: "asc" },
      take: 2000,
      include: { user: { select: USER } },
    });
    if (rows.length === 0) return 0;
    const targets = await loadTargets(rows);
    const origin = await linkOrigin();
    const byUser = new Map<string, typeof rows>();
    for (const r of rows) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r]);

    let sent = 0;
    for (const [, items] of byUser) {
      const user = items[0]!.user;
      // Claimed first; whatever fails below is released again.
      const claimed: string[] = [];
      try {
        for (const n of items) {
          const c = await prisma.notification.updateMany({ where: { id: n.id, emailedAt: null }, data: { emailedAt: now } });
          if (c.count === 1) claimed.push(n.id);
        }
        if (claimed.length === 0) continue;
        const mine = items.filter((n) => claimed.includes(n.id));
        if (!mayMail(user)) continue;
        const lines = mine
          .map((n) => ({ n, t: targets.get(n.id) ?? {} }))
          .filter(({ n, t }) => !missingTarget(n.kind, t))
          .map(({ n, t }) => digestLine(n, t));
        if (lines.length === 0) continue;
        const ok = await sendMail({
          to: user.email,
          ...digestMail({ appName: BRAND.appName, name: user.name, items: lines, link: `${origin}/benachrichtigungen` }),
        });
        if (ok) sent += 1;
        else await prisma.notification.updateMany({ where: { id: { in: claimed } }, data: { emailedAt: null } });
      } catch (e) {
        console.error("notify: digest failed", (e as { code?: string }).code ?? "");
        if (claimed.length) await prisma.notification.updateMany({ where: { id: { in: claimed } }, data: { emailedAt: null } });
      }
    }
    return sent;
  } catch (e) {
    console.error("notify: digests failed", (e as { code?: string }).code ?? "");
    return 0;
  }
}
