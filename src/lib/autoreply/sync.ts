// The reconcile step of the automatic out-of-office reply and forwarding (#93).
//
// For each employee the app remembers what it last wrote (AutoReplyState),
// works out what the mailbox should hold now (./desired) and writes only the
// difference. It runs after every absence change, after a profile or policy
// save (via ./trigger, after the response), and from the cron for everything
// that happens with time: a reply that is due, a forwarding rule that starts or
// ends, a retry. A run that finds nothing to change makes no provider call.
//
// Rules that matter:
//  - A reply set by hand is never overwritten. Before every write or clear the
//    mailbox is read; if it is on and is not what the app wrote, the state is
//    MANUAL and nothing is written until the mailbox reads off again.
//  - The forwarding rule exists only while the block runs. The app deletes it;
//    a 404 on delete (the employee removed it) counts as done.
//  - Errors keep a code only, back off (10 min, 1 h, 6 h) and, from the third
//    failure on, tell the employee. A failed rule deletion also tells the admins.
//  - One run per employee at a time (a database advisory lock).

import type { AutoReplyState, AutoReplyStateKind } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { computeDesired, loadUserFacts, mailboxOf, type Desired } from "@/lib/autoreply/desired";
import { isInert, matchesFingerprint } from "@/lib/autoreply/fingerprint";
import {
  noticeFailed,
  noticeForwardBlocked,
  noticeForwardDeleteFailed,
  noticeReleaseFailed,
  noticeReminder,
} from "@/lib/autoreply/notices";
import { planForUser } from "@/lib/autoreply/plan-data";
import { replyEnabled, type AutoReplyPolicy } from "@/lib/autoreply/policy";
import { getProfile } from "@/lib/autoreply/profile";
import {
  backoffMs,
  cronSkips,
  errorCode,
  forwardStep,
  MANUAL_RECHECK_MS,
  NOTIFY_AFTER_ATTEMPTS,
  replyStep,
  stateKind,
  type Written,
} from "@/lib/autoreply/reconcile";
import { getActiveProvider, type ActiveProvider } from "@/lib/autoreply/runtime";
import type { AutoReplyProvider } from "@/lib/autoreply/types";
import { getAppSettings } from "@/lib/settings";
import { addDaysToKey, berlinDayKey } from "@/lib/time";

export type SyncReason = "absence" | "profile" | "policy" | "cron" | "admin" | "reactivate" | "setup";

export interface SyncOptions {
  reason: SyncReason;
  now?: Date;
  /** Who caused it (an admin pressing "Jetzt synchronisieren"); null for the system. */
  actorId?: string | null;
}

export type ReplyOutcome = "none" | "set" | "cleared" | "unchanged" | "manual" | "error";
export type ForwardOutcome = "none" | "created" | "removed" | "replaced" | "unchanged" | "blocked" | "error";

export interface SyncOutcome {
  userId: string;
  /** The reply step; "none" also covers "nothing to do". */
  reply: ReplyOutcome;
  forward: ForwardOutcome;
  /** No provider is set up, the user is gone, or the cron is waiting for a backoff. */
  skipped?: "provider-off" | "no-user" | "backoff";
  errorCode?: string;
}

// ── Locking ──────────────────────────────────────────────────────────────────

/** Runs `fn` while holding a per-employee advisory lock (released when the transaction ends). */
async function withUserLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`autoreply:${userId}`}))`;
      return fn();
    },
    // A sync makes up to four provider calls of 20 s each.
    { timeout: 120_000, maxWait: 30_000 },
  );
}

// ── State helpers ────────────────────────────────────────────────────────────

interface Stored {
  provider: string;
  mailbox: string;
  startUtc: Date | null;
  endUtc: Date | null;
  fingerprint: string | null;
  state: AutoReplyStateKind;
  forwardRuleId: string | null;
  forwardTo: string | null;
  forwardCreatedAt: Date | null;
  lastErrorCode: string | null;
  attempts: number;
  nextAttemptAt: Date | null;
}

function fresh(provider: string, mailbox: string): Stored {
  return {
    provider,
    mailbox,
    startUtc: null,
    endUtc: null,
    fingerprint: null,
    state: "CLEARED",
    forwardRuleId: null,
    forwardTo: null,
    forwardCreatedAt: null,
    lastErrorCode: null,
    attempts: 0,
    nextAttemptAt: null,
  };
}

function storedOf(row: AutoReplyState): Stored {
  const { userId: _u, updatedAt: _t, ...rest } = row;
  return rest;
}

const written = (s: Stored): Written => ({ fingerprint: s.fingerprint, startUtc: s.startUtc, endUtc: s.endUtc });

const dayOf = (d: Date | null) => (d ? berlinDayKey(d) : null);
/** The last day away of a window that ends at midnight (or noon) of the return day. */
const lastDayOf = (end: Date | null) => (end ? berlinDayKey(new Date(end.getTime() - 1)) : null);

async function audit(
  action: "autoreply.set" | "autoreply.clear" | "autoreply.manual" | "autoreply.forward.set" | "autoreply.forward.clear",
  userId: string,
  actorId: string | null,
  value: { from: string | null; to: string | null; back?: string | null; reason?: string; substituteUserId?: string },
): Promise<void> {
  // Dates only: never a text, a mailbox or an address.
  await writeAudit(prisma, {
    actorUserId: actorId,
    action,
    targetType: "User",
    targetId: userId,
    newValue: { ...value },
  });
}

/** An error that must not stop the run: logged by code, kept in the state row. */
function logFailure(what: string, e: unknown): void {
  console.error(`autoreply: ${what} failed`, errorCode(e));
}

// ── The reconcile ────────────────────────────────────────────────────────────

/**
 * Brings one employee's mailbox in line with their approved absences. Safe to
 * call at any time and from several places at once: a run without a difference
 * makes no provider call.
 */
export async function syncAutoReply(userId: string, opts: SyncOptions): Promise<SyncOutcome> {
  const active = await getActiveProvider();
  if (!active) return { userId, reply: "none", forward: "none", skipped: "provider-off" };
  return withUserLock(userId, () => reconcile(userId, active, opts));
}

async function reconcile(userId: string, active: ActiveProvider, opts: SyncOptions): Promise<SyncOutcome> {
  const now = opts.now ?? new Date();
  const actorId = opts.actorId ?? null;
  const { provider, config } = active;
  const out: SyncOutcome = { userId, reply: "none", forward: "none" };

  const [settings, user, profile, row] = await Promise.all([
    getAppSettings(),
    loadUserFacts(userId),
    getProfile(userId),
    prisma.autoReplyState.findUnique({ where: { userId } }),
  ]);
  if (!user) return { ...out, skipped: "no-user" };
  const policy = settings.autoReplyPolicy;
  const mailbox = mailboxOf(user, profile, provider.kind, config.kind === "graph" ? config.tenantId : undefined);

  let st: Stored = row ? storedOf(row) : fresh(provider.kind, mailbox);

  // The mailbox or the provider changed under a reply we wrote: take the old one down first.
  if (row && (row.provider !== provider.kind || row.mailbox !== mailbox) && (row.fingerprint || row.forwardRuleId)) {
    if (row.provider === provider.kind) {
      try {
        await cleanupMailbox(provider, userId, st, { now, actorId, reason: "Postfach geändert" });
      } catch (e) {
        return persistFailure(userId, st, e, now, out);
      }
    } else {
      // The old provider is gone; its reply and rule cannot be reached any more.
      console.error("autoreply: provider changed, leftovers of the old one are not removed");
    }
    st = fresh(provider.kind, mailbox);
  } else if (row && (row.provider !== provider.kind || row.mailbox !== mailbox)) {
    st = fresh(provider.kind, mailbox);
  }

  if (cronSkips({ reason: opts.reason, state: row?.state ?? null, nextAttemptAt: st.nextAttemptAt, now })) {
    return { ...out, skipped: "backoff" };
  }

  const desired = await computeDesired({ user, profile, policy, now, provider });
  const priorState = st.state;
  // The window of what was in the mailbox before this run, for the audit trail.
  const prior = { from: dayOf(st.startUtc), to: lastDayOf(st.endUtc) };

  let manual = false;
  let replyError: unknown = null;
  let forwardError: unknown = null;
  let deleteFailedRule: string | null = null;

  // ── The reply ──
  try {
    const manualRecheckDue = opts.reason !== "cron" || !st.nextAttemptAt || st.nextAttemptAt <= now;
    const step = replyStep({
      desired: desired?.fingerprint ?? null,
      stored: written(st),
      storedState: priorState,
      now,
      manualRecheckDue,
    });

    if (step === "wait-manual") {
      manual = true;
      out.reply = "manual";
    } else if (step === "forget") {
      st = { ...st, fingerprint: null, startUtc: null, endUtc: null };
    } else if (step === "write" && desired) {
      const result = await writeReply(provider, userId, mailbox, st, desired, now, actorId, priorState === "MANUAL");
      st = result.stored;
      manual = result.manual;
      out.reply = result.outcome;
    } else if (step === "clear") {
      const result = await clearReply(provider, userId, mailbox, st, now, actorId, priorState === "MANUAL");
      st = result.stored;
      manual = result.manual;
      out.reply = result.outcome;
    }
  } catch (e) {
    replyError = e;
    out.reply = "error";
    logFailure("reply", e);
  }

  // ── The forwarding rule ──
  const wantTo = desired && desired.forward.running ? desired.forward.target : null;
  const fstep = forwardStep({ wantTo, haveRuleId: st.forwardRuleId, haveTo: st.forwardTo });
  try {
    if ((fstep === "remove" || fstep === "replace") && st.forwardRuleId) {
      const ruleId = st.forwardRuleId;
      deleteFailedRule = ruleId;
      await provider.removeForward?.(mailbox, ruleId);
      deleteFailedRule = null;
      st = { ...st, forwardRuleId: null, forwardTo: null, forwardCreatedAt: null };
      await audit("autoreply.forward.clear", userId, actorId, {
        from: desired?.block.firstDayKey ?? prior.from,
        to: desired?.block.lastDayKey ?? prior.to,
        reason: fstep === "replace" ? "Vertretung geändert" : desired ? "Weiterleitung nicht mehr gewünscht" : "Abwesenheit beendet oder geändert",
      });
      out.forward = fstep === "replace" ? "replaced" : "removed";
    }
    if ((fstep === "add" || fstep === "replace") && wantTo && provider.addForward && desired) {
      const { ruleId } = await provider.addForward(mailbox, [wantTo]);
      st = { ...st, forwardRuleId: ruleId, forwardTo: wantTo, forwardCreatedAt: now };
      await audit("autoreply.forward.set", userId, actorId, {
        from: desired.block.firstDayKey,
        to: desired.block.lastDayKey,
        substituteUserId: desired.substitute?.id,
      });
      out.forward = fstep === "replace" ? "replaced" : "created";
    }
    if (fstep === "unchanged") out.forward = "unchanged";
    if (desired?.forward.blockedBy === "domain" && out.forward === "none") out.forward = "blocked";
  } catch (e) {
    forwardError = e;
    out.forward = "error";
    logFailure("forward", e);
  }

  // ── Remember what happened ──
  const error = replyError ?? forwardError;
  if (error) {
    const attempts = st.attempts + 1;
    st = { ...st, attempts, lastErrorCode: errorCode(error), nextAttemptAt: new Date(now.getTime() + backoffMs(attempts)) };
    out.errorCode = st.lastErrorCode ?? undefined;
  } else if (manual) {
    st = { ...st, attempts: 0, lastErrorCode: null, nextAttemptAt: new Date(now.getTime() + MANUAL_RECHECK_MS) };
  } else {
    st = { ...st, attempts: 0, lastErrorCode: null, nextAttemptAt: null };
  }
  st = { ...st, state: stateKind({ written: written(st), manual: manual && !error, error: !!error, now }) };
  await save(userId, st, row !== null);

  // ── Tell people (after the row is saved, so a notification failure changes nothing) ──
  if (desired?.forward.blockedBy === "domain" && desired.substitute) {
    await noticeForwardBlocked(userId, desired.substitute.id, { from: desired.block.firstDayKey, to: desired.block.lastDayKey });
  }
  if (error && st.attempts >= NOTIFY_AFTER_ATTEMPTS) {
    const from = desired?.block.firstDayKey ?? prior.from;
    const to = desired?.block.lastDayKey ?? prior.to;
    if (from && to) await noticeFailed(userId, { from, to });
    if (deleteFailedRule && forwardError) await noticeForwardDeleteFailed(userId, deleteFailedRule);
  }
  return out;
}

/** Records a failure when the run could not even start (the old mailbox could not be cleaned). */
async function persistFailure(userId: string, st: Stored, e: unknown, now: Date, out: SyncOutcome): Promise<SyncOutcome> {
  logFailure("cleanup", e);
  const attempts = st.attempts + 1;
  const next: Stored = {
    ...st,
    attempts,
    lastErrorCode: errorCode(e),
    nextAttemptAt: new Date(now.getTime() + backoffMs(attempts)),
    state: "ERROR",
  };
  await save(userId, next, true);
  return { ...out, reply: "error", forward: "none", errorCode: next.lastErrorCode ?? undefined };
}

async function save(userId: string, st: Stored, exists: boolean): Promise<void> {
  const clean = !st.fingerprint && !st.forwardRuleId && st.state === "CLEARED" && !st.lastErrorCode;
  if (clean) {
    if (exists) await prisma.autoReplyState.deleteMany({ where: { userId } });
    return;
  }
  await prisma.autoReplyState.upsert({ where: { userId }, create: { userId, ...st }, update: st });
}

// ── Reply steps (provider I/O) ───────────────────────────────────────────────

interface StepResult {
  stored: Stored;
  manual: boolean;
  outcome: ReplyOutcome;
}

/** Read first; write only over nothing, an expired reply or our own. */
async function writeReply(
  provider: AutoReplyProvider,
  userId: string,
  mailbox: string,
  st: Stored,
  desired: Desired,
  now: Date,
  actorId: string | null,
  wasManual: boolean,
): Promise<StepResult> {
  const current = await provider.read(mailbox);
  const ours = matchesFingerprint(provider.kind, current, st.fingerprint);
  if (ours && st.fingerprint === desired.fingerprint) {
    // Nothing differs (a reply set by hand was put back, or we were never in doubt).
    return { stored: st, manual: false, outcome: "unchanged" };
  }
  if (!ours && !isInert(current, now)) {
    if (!wasManual) {
      await audit("autoreply.manual", userId, actorId, { from: desired.block.firstDayKey, to: desired.block.lastDayKey });
    }
    return { stored: st, manual: true, outcome: "manual" };
  }
  await provider.apply(mailbox, desired.reply);
  await audit("autoreply.set", userId, actorId, {
    from: desired.block.firstDayKey,
    to: desired.block.lastDayKey,
    back: desired.block.returnDayKey,
  });
  return {
    stored: { ...st, startUtc: desired.reply.startUtc, endUtc: desired.reply.endUtc, fingerprint: desired.fingerprint },
    manual: false,
    outcome: "set",
  };
}

/** Read first; switch off only our own reply. */
async function clearReply(
  provider: AutoReplyProvider,
  userId: string,
  mailbox: string,
  st: Stored,
  now: Date,
  actorId: string | null,
  wasManual: boolean,
): Promise<StepResult> {
  const forgotten = { ...st, fingerprint: null, startUtc: null, endUtc: null };
  const current = await provider.read(mailbox);
  if (isInert(current, now)) return { stored: forgotten, manual: false, outcome: "none" };
  if (matchesFingerprint(provider.kind, current, st.fingerprint)) {
    await provider.clear(mailbox);
    await audit("autoreply.clear", userId, actorId, { from: dayOf(st.startUtc), to: lastDayOf(st.endUtc), reason: "Abwesenheit geändert oder storniert" });
    return { stored: forgotten, manual: false, outcome: "cleared" };
  }
  if (!wasManual) await audit("autoreply.manual", userId, actorId, { from: dayOf(st.startUtc), to: lastDayOf(st.endUtc) });
  return { stored: st, manual: true, outcome: "manual" };
}

/**
 * Takes down what the app put into a mailbox: the forwarding rule, then the
 * reply if it is still ours and has not run out. Throws on a provider failure.
 */
async function cleanupMailbox(
  provider: AutoReplyProvider,
  userId: string,
  st: Pick<Stored, "mailbox" | "fingerprint" | "startUtc" | "endUtc" | "forwardRuleId">,
  ctx: { now: Date; actorId: string | null; reason: string },
): Promise<void> {
  if (st.forwardRuleId && provider.removeForward) {
    await provider.removeForward(st.mailbox, st.forwardRuleId);
    await audit("autoreply.forward.clear", userId, ctx.actorId, { from: dayOf(st.startUtc), to: lastDayOf(st.endUtc), reason: ctx.reason });
  }
  if (st.fingerprint && st.endUtc && st.endUtc > ctx.now) {
    const current = await provider.read(st.mailbox);
    if (!isInert(current, ctx.now) && matchesFingerprint(provider.kind, current, st.fingerprint)) {
      await provider.clear(st.mailbox);
      await audit("autoreply.clear", userId, ctx.actorId, { from: dayOf(st.startUtc), to: lastDayOf(st.endUtc), reason: ctx.reason });
    }
  }
}

// ── Deactivation and anonymisation ───────────────────────────────────────────

/**
 * Before an account is deactivated or anonymised: switch the reply off, delete
 * the forwarding rule, then drop the state (and, when anonymising, the
 * profile). A failing mail system never throws: the admins are told and the
 * rows go anyway, so the account change cannot be held up by the mail provider.
 */
export async function releaseUser(userId: string, opts: { actorId: string | null; anonymize: boolean; now?: Date }): Promise<void> {
  const now = opts.now ?? new Date();
  const active = await getActiveProvider();
  await withUserLock(userId, async () => {
    const row = await prisma.autoReplyState.findUnique({ where: { userId } });
    const pending = !!row && (!!row.forwardRuleId || (!!row.fingerprint && !!row.endUtc && row.endUtc > now));
    if (row && pending) {
      let failed = false;
      if (!active || row.provider !== active.provider.kind) failed = true;
      else {
        try {
          await cleanupMailbox(active.provider, userId, row, { now, actorId: opts.actorId, reason: opts.anonymize ? "Konto anonymisiert" : "Konto deaktiviert" });
        } catch (e) {
          failed = true;
          logFailure("release", e);
        }
      }
      if (failed) await noticeReleaseFailed(userId, berlinDayKey(now));
    }
    await prisma.autoReplyState.deleteMany({ where: { userId } });
    if (opts.anonymize) await prisma.autoReplyProfile.deleteMany({ where: { userId } });
  });
}

// ── The cron ─────────────────────────────────────────────────────────────────

export interface SyncAllResult {
  /** Employees looked at. */
  checked: number;
  /** Replies written or switched off, rules created or deleted. */
  changed: number;
  manual: number;
  errors: number;
  /** Left alone because of a backoff. */
  waiting: number;
  /** "Abwesenheitsnotiz setzen" reminders created (provider off). */
  reminders: number;
}

const NOTHING: SyncAllResult = { checked: 0, changed: 0, manual: 0, errors: 0, waiting: 0, reminders: 0 };

/**
 * Employees the cron has to look at: everybody with a state row, and everybody
 * the policy enables who has an approved absence of an enabled kind that has
 * not ended long ago. Nobody else can need a write.
 */
async function candidates(policy: AutoReplyPolicy, now: Date): Promise<string[]> {
  const todayKey = berlinDayKey(now);
  const [states, absent, profiles] = await Promise.all([
    prisma.autoReplyState.findMany({ select: { userId: true } }),
    prisma.absence.findMany({
      where: {
        status: "APPROVED",
        hours: null,
        type: { in: policy.types },
        endDate: { gte: new Date(`${addDaysToKey(todayKey, -10)}T00:00:00.000Z`) },
        user: { active: true, anonymizedAt: null },
      },
      distinct: ["userId"],
      select: { userId: true },
    }),
    prisma.autoReplyProfile.findMany({ select: { userId: true, enabled: true } }),
  ]);
  const enabled = new Map(profiles.map((p) => [p.userId, p.enabled]));
  const ids = new Set(states.map((s) => s.userId));
  for (const a of absent) {
    if (replyEnabled(policy, { enabled: enabled.get(a.userId) ?? null })) ids.add(a.userId);
  }
  return [...ids];
}

/**
 * One cron pass (and a policy or provider change): reconcile everybody who can
 * need it. Without a provider, the working day before an absence starts the
 * employee gets a reminder to set the reply by hand.
 */
export async function syncAllDue(now: Date = new Date(), opts: { reason?: SyncReason } = {}): Promise<SyncAllResult> {
  const result = { ...NOTHING };
  const { autoReplyPolicy: policy } = await getAppSettings();
  const active = await getActiveProvider();
  const ids = await candidates(policy, now);

  for (const userId of ids) {
    result.checked++;
    try {
      if (!active) {
        if (await remind(userId, policy, now)) result.reminders++;
        continue;
      }
      const o = await syncAutoReply(userId, { reason: opts.reason ?? "cron", now });
      if (o.skipped === "backoff") result.waiting++;
      if (o.reply === "set" || o.reply === "cleared" || ["created", "removed", "replaced"].includes(o.forward)) result.changed++;
      if (o.reply === "manual") result.manual++;
      if (o.reply === "error" || o.forward === "error") result.errors++;
    } catch (e) {
      // One person's failure must not stop the rest.
      result.errors++;
      logFailure("sync", e);
    }
  }
  return result;
}

/** The reminder for one employee when no provider is set. True when one was created (or already existed today). */
async function remind(userId: string, policy: AutoReplyPolicy, now: Date): Promise<boolean> {
  const profile = await getProfile(userId);
  if (!replyEnabled(policy, profile)) return false;
  const { block, isWorkingDay } = await planForUser(userId, now, policy);
  if (!block || block.startUtc <= now) return false;
  // "The working day before": the last working day before the day the block starts.
  let before = addDaysToKey(berlinDayKey(block.startUtc), -1);
  for (let i = 0; i < 14 && !isWorkingDay(before); i++) before = addDaysToKey(before, -1);
  if (before !== berlinDayKey(now)) return false;
  await noticeReminder(userId, { from: block.firstDayKey, to: block.lastDayKey, back: block.returnDayKey });
  return true;
}
