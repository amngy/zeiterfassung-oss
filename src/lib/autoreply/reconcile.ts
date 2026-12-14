// The decisions of the reconcile step (#93), pure: given what the app wants and
// what it last wrote, what has to happen? @/lib/autoreply/sync does the I/O and
// follows these answers, so every branch is unit tested without a mail system.

import { AutoReplyError } from "@/lib/autoreply/types";

export type StateKind = "SCHEDULED" | "ACTIVE" | "MANUAL" | "CLEARED" | "ERROR";

const MINUTE = 60_000;

/** Wait after the 1st, 2nd and 3rd (and every later) failure: 10 minutes, 1 hour, 6 hours. */
export const BACKOFF_MS = [10 * MINUTE, 60 * MINUTE, 360 * MINUTE] as const;

/** From the failure with this number (1-based) on, the employee is told. */
export const NOTIFY_AFTER_ATTEMPTS = 3;

/** How long a reply that was set by hand is left alone before the mailbox is looked at again (cron only). */
export const MANUAL_RECHECK_MS = 60 * MINUTE;

export function backoffMs(attempts: number): number {
  const i = Math.min(Math.max(attempts, 1), BACKOFF_MS.length) - 1;
  return BACKOFF_MS[i]!;
}

/** A short code for the state row and the admin list: stage, status, code. Never a provider message. */
export function errorCode(e: unknown): string {
  if (e instanceof AutoReplyError) return `${e.stage}.${e.status ?? "net"}.${e.code}`.slice(0, 100);
  return "internal";
}

/** What the mailbox contains, as the app knows it. */
export interface Written {
  fingerprint: string | null;
  startUtc: Date | null;
  endUtc: Date | null;
}

/** The state to show: error beats manual beats the life cycle of the reply written. */
export function stateKind(args: { written: Written; manual: boolean; error: boolean; now: Date }): StateKind {
  if (args.error) return "ERROR";
  if (args.manual) return "MANUAL";
  const { fingerprint, startUtc, endUtc } = args.written;
  if (!fingerprint || !startUtc || !endUtc) return "CLEARED";
  if (endUtc <= args.now) return "CLEARED";
  return startUtc <= args.now ? "ACTIVE" : "SCHEDULED";
}

export type ReplyStep =
  /** Nothing to do, no provider call. */
  | "none"
  /** Write `desired`, after looking at the mailbox. */
  | "write"
  /** Switch the reply off, after looking at the mailbox. */
  | "clear"
  /** The reply we wrote has run out by itself: just forget it. */
  | "forget"
  /** The mailbox was set by hand and is not looked at again yet. */
  | "wait-manual";

/**
 * What to do about the reply. `desired` is the fingerprint of what should be in
 * the mailbox (null: nothing). `manualRecheckDue` tells whether a reply that
 * was found set by hand may be looked at again now (a user action always may;
 * the cron once an hour).
 */
export function replyStep(args: {
  desired: string | null;
  stored: Written;
  storedState: StateKind | null;
  now: Date;
  manualRecheckDue: boolean;
}): ReplyStep {
  const { desired, stored, storedState, now } = args;
  const manual = storedState === "MANUAL";
  if (desired !== null) {
    if (stored.fingerprint === desired && !manual) return "none";
    if (manual && !args.manualRecheckDue) return "wait-manual";
    return "write";
  }
  if (!stored.fingerprint) return "none";
  // Our window is over: Exchange and Gmail switch the reply off themselves.
  if (stored.endUtc && stored.endUtc <= now) return "forget";
  if (manual && !args.manualRecheckDue) return "wait-manual";
  return "clear";
}

export type ForwardStep = "none" | "add" | "remove" | "replace" | "unchanged";

/** What to do about the inbox rule. `wantTo` is the address it should forward to now, or null. */
export function forwardStep(args: { wantTo: string | null; haveRuleId: string | null; haveTo: string | null }): ForwardStep {
  const { wantTo, haveRuleId, haveTo } = args;
  if (!wantTo) return haveRuleId ? "remove" : "none";
  if (!haveRuleId) return "add";
  return haveTo?.toLowerCase() === wantTo.toLowerCase() ? "unchanged" : "replace";
}

/**
 * Whether the cron leaves this person alone this time: a failure waits for its
 * backoff. (A reply set by hand is not skipped here: the reply step itself looks
 * at the mailbox only once an hour, while a forwarding rule still starts and
 * ends on time.) Anything a person or an admin triggers always runs.
 */
export function cronSkips(args: { reason: string; state: StateKind | null; nextAttemptAt: Date | null; now: Date }): boolean {
  if (args.reason !== "cron" || args.state !== "ERROR") return false;
  return args.nextAttemptAt !== null && args.nextAttemptAt > args.now;
}
