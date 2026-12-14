// What the pages of the out-of-office feature show (#93): the employee's preview
// of the next reply and its state, and the admin's overview. Read-only; no
// secret, no message text of anybody else, no absence type ever leaves here.

import { prisma } from "@/lib/db";
import { computeDesired, loadUserFacts, mailboxOf, type ForwardBlock } from "@/lib/autoreply/desired";
import { planForUser } from "@/lib/autoreply/plan-data";
import { replyEnabled, effectiveAudience, effectiveLanguage, type AutoReplyPolicy, type ProfileChoices, type ReplyLanguage } from "@/lib/autoreply/policy";
import { getProfile } from "@/lib/autoreply/profile";
import type { StateKind } from "@/lib/autoreply/reconcile";
import { getAutoReplyResolution, getActiveProvider } from "@/lib/autoreply/runtime";
import { readStoredAutoReply } from "@/lib/autoreply/store";
import { htmlToText } from "@/lib/autoreply/templates";
import type { AutoReplyProviderKind, ExternalAudience } from "@/lib/autoreply/types";
import { cronLastRun, cronStale } from "@/lib/notify/cron";
import { getAppSettings } from "@/lib/settings";

export interface PreviewBlock {
  /** First and last day away ("YYYY-MM-DD"), and the day back. */
  fromKey: string;
  toKey: string;
  returnDayKey: string;
  startUtc: Date;
  endUtc: Date;
  /** The text does not say "vacation". */
  neutral: boolean;
  /** The absence asks for forwarding to the substitute. */
  forwardRequested: boolean;
  substitute: { id: string; name: string } | null;
}

export interface AutoReplyPreview {
  provider: { configured: boolean; kind: AutoReplyProviderKind | null; supportsForwarding: boolean };
  /** The employee's saved choices and what applies after the policy. */
  profile: ProfileChoices;
  effective: { enabled: boolean; language: ReplyLanguage; audience: ExternalAudience };
  policy: Pick<AutoReplyPolicy, "mode" | "forwardingAllowed" | "maxExternalAudience" | "defaultLanguage">;
  /** The next block (running now or starting within the look-ahead), or null. */
  block: PreviewBlock | null;
  /** The exact text that would be written, HTML stripped. Null without a block. */
  text: { subject: string; internal: string; external: string } | null;
  /** Whether and why the mail would (not) be forwarded. */
  forward: { requested: boolean; blockedBy: ForwardBlock | null; target: string | null; running: boolean } | null;
  state: {
    kind: StateKind | "NONE";
    startUtc: Date | null;
    endUtc: Date | null;
    lastErrorCode: string | null;
    forwardTo: string | null;
    forwardCreatedAt: Date | null;
  };
}

/**
 * The employee's "Mein Konto" card: what the next reply says, whether mail is
 * forwarded, and what the app last did. Shows the text also while the reply is
 * not switched on or no provider is set (then it is the suggestion to copy).
 */
export async function autoReplyPreview(userId: string, now: Date = new Date()): Promise<AutoReplyPreview> {
  const [settings, active, profile, user, row] = await Promise.all([
    getAppSettings(),
    getActiveProvider(),
    getProfile(userId),
    loadUserFacts(userId),
    prisma.autoReplyState.findUnique({ where: { userId } }),
  ]);
  const policy = settings.autoReplyPolicy;
  const kind = active?.provider.kind ?? null;
  const supportsForwarding = active?.provider.supportsForwarding ?? false;

  const desired = user
    ? await computeDesired({ user, profile, policy, now, provider: { kind: kind ?? "fake", supportsForwarding }, ignoreEnabled: true })
    : null;
  const stateKind: StateKind | "NONE" = row?.state ?? "NONE";

  return {
    provider: { configured: active !== null, kind, supportsForwarding },
    profile,
    effective: {
      enabled: replyEnabled(policy, profile),
      language: effectiveLanguage(policy, profile),
      audience: effectiveAudience(policy, profile),
    },
    policy: {
      mode: policy.mode,
      forwardingAllowed: policy.forwardingAllowed,
      maxExternalAudience: policy.maxExternalAudience,
      defaultLanguage: policy.defaultLanguage,
    },
    block: desired
      ? {
          fromKey: desired.block.firstDayKey,
          toKey: desired.block.lastDayKey,
          returnDayKey: desired.block.returnDayKey,
          startUtc: desired.block.startUtc,
          endUtc: desired.block.endUtc,
          neutral: desired.block.neutral,
          forwardRequested: desired.block.forward,
          substitute: desired.substitute ? { id: desired.substitute.id, name: desired.substitute.name } : null,
        }
      : null,
    text: desired
      ? {
          subject: desired.texts.subject,
          internal: htmlToText(desired.texts.internalHtml),
          external: htmlToText(desired.texts.externalHtml),
        }
      : null,
    forward: desired ? { ...desired.forward } : null,
    state: {
      kind: stateKind,
      startUtc: row?.startUtc ?? null,
      endUtc: row?.endUtc ?? null,
      lastErrorCode: row?.lastErrorCode ?? null,
      forwardTo: row?.forwardTo ?? null,
      forwardCreatedAt: row?.forwardCreatedAt ?? null,
    },
  };
}

/**
 * Whether the forms offer the "forward mail to the substitute" checkbox: the
 * active provider can forward and the policy allows it. Pages call this so
 * the checkbox only appears where it has an effect.
 */
export async function forwardingOffered(): Promise<boolean> {
  const [settings, active] = await Promise.all([getAppSettings(), getActiveProvider()]);
  return active !== null && active.provider.supportsForwarding && settings.autoReplyPolicy.forwardingAllowed;
}

// ── Admin ────────────────────────────────────────────────────────────────────

/** What the admin form shows of the connection. Never a secret or ciphertext. */
export interface ConnectionView {
  /** "env": set by environment variables, the form is read-only. */
  mode: "env" | "app" | "off";
  envLocked: boolean;
  /** The provider that is actually in use, or null. */
  activeKind: AutoReplyProviderKind | null;
  /** Why the reply is off although something is configured (a code of AutoReplyProblem). */
  problem: string | null;
  /** The Graph credentials are those of the mail settings (MAIL_GRAPH_*). */
  graphFromMail: boolean;
  /** The values of the stored row (app mode), for the form. */
  stored: {
    provider: "graph" | "google";
    enabled: boolean;
    tenantId: string | null;
    clientId: string | null;
    credential: "secret" | "certificate" | null;
    secretSet: boolean;
    clientEmail: string | null;
    lastTest: { at: string; result: string } | null;
  } | null;
}

export interface StatusRow {
  userId: string;
  name: string;
  email: string;
  /** The reply is on for this person (profile and policy mode). */
  enabled: boolean;
  /** Next block: first and last day away and the day back; null when none is due. */
  block: { fromKey: string; toKey: string; returnDayKey: string } | null;
  state: StateKind | "NONE";
  lastErrorCode: string | null;
  attempts: number;
  nextAttemptAt: Date | null;
  /** The address the rule forwards to now, or null. */
  forwardTo: string | null;
  /** The forwarding rule was requested for the next block. */
  forwardRequested: boolean;
  /** The admin's or employee's mailbox override (an address), or null: the login address is used. */
  mailboxOverride: string | null;
}

export interface AutoReplyOverview {
  connection: ConnectionView;
  policy: AutoReplyPolicy;
  rows: StatusRow[];
  cron: { lastRun: Date | null; stale: boolean };
}

async function connectionView(): Promise<ConnectionView> {
  const resolution = await getAutoReplyResolution();
  const stored = await readStoredAutoReply();
  return {
    mode: resolution.mode,
    envLocked: resolution.mode === "env",
    activeKind: resolution.config?.kind ?? null,
    problem: resolution.problem,
    graphFromMail: resolution.graphFromMail === true,
    stored: stored
      ? {
          provider: stored.provider,
          enabled: stored.enabled,
          tenantId: stored.provider === "graph" ? stored.tenantId : null,
          clientId: stored.provider === "graph" ? stored.clientId : null,
          credential: stored.provider === "graph" ? stored.credential : null,
          secretSet: stored.provider === "graph" ? !!stored.secretEnc : !!stored.serviceAccountEnc,
          clientEmail: stored.provider === "google" ? stored.clientEmail : null,
          lastTest: stored.lastTest ?? null,
        }
      : null,
  };
}

/**
 * The admin page: the connection, the policy, one row per employee for whom the
 * reply is on or who has a state, and whether the cron runs. No message text.
 */
export async function autoReplyOverview(now: Date = new Date()): Promise<AutoReplyOverview> {
  const [settings, connection, lastRun, users] = await Promise.all([
    getAppSettings(),
    connectionView(),
    cronLastRun(),
    prisma.user.findMany({
      where: { active: true, anonymizedAt: null },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: { id: true, name: true, email: true, autoReplyProfile: true, autoReplyState: true },
    }),
  ]);
  const policy = settings.autoReplyPolicy;
  const rows: StatusRow[] = [];
  for (const u of users) {
    const profile = u.autoReplyProfile;
    const enabled = replyEnabled(policy, { enabled: profile?.enabled ?? null });
    const state = u.autoReplyState;
    if (!enabled && !state) continue;
    const { block } = enabled ? await planForUser(u.id, now, policy) : { block: null };
    rows.push({
      userId: u.id,
      name: u.name,
      email: u.email,
      enabled,
      block: block ? { fromKey: block.firstDayKey, toKey: block.lastDayKey, returnDayKey: block.returnDayKey } : null,
      state: state?.state ?? "NONE",
      lastErrorCode: state?.lastErrorCode ?? null,
      attempts: state?.attempts ?? 0,
      nextAttemptAt: state?.nextAttemptAt ?? null,
      forwardTo: state?.forwardTo ?? null,
      forwardRequested: block?.forward ?? false,
      mailboxOverride: u.autoReplyProfile?.mailboxOverride ?? null,
    });
  }
  return { connection, policy, rows, cron: { lastRun, stale: cronStale(lastRun, now) } };
}

/** The mailbox the admin's own connection test reads: the same rule as for any employee. */
export async function ownMailboxFor(userId: string): Promise<{ mailbox: string; kind: AutoReplyProviderKind } | null> {
  const active = await getActiveProvider();
  const user = await loadUserFacts(userId);
  if (!active || !user) return null;
  const profile = await getProfile(userId);
  const tenantId = active.config.kind === "graph" ? active.config.tenantId : undefined;
  return { mailbox: mailboxOf(user, profile, active.provider.kind, tenantId), kind: active.provider.kind };
}
