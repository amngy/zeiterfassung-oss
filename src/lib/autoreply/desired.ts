// What the mailbox of one employee should hold right now (#93): the plan from
// their absences, the texts from the templates, the fingerprint, and whether a
// forwarding rule is wanted. Read-only; the sync and the previews both use it.

import { prisma } from "@/lib/db";
import { getProfile } from "@/lib/autoreply/profile";
import { replyFingerprint } from "@/lib/autoreply/fingerprint";
import { planForUser } from "@/lib/autoreply/plan-data";
import type { PlannedBlock } from "@/lib/autoreply/plan";
import {
  allowedForwardDomains,
  effectiveAudience,
  effectiveLanguage,
  forwardTargetAllowed,
  replyEnabled,
  type AutoReplyPolicy,
  type ProfileChoices,
  type ReplyLanguage,
} from "@/lib/autoreply/policy";
import { buildReplyTexts, buildScheduledReply, type ReplyTexts } from "@/lib/autoreply/templates";
import { chooseMailbox } from "@/lib/autoreply/mailbox";
import type { AutoReplyProviderKind, ExternalAudience, ScheduledReply } from "@/lib/autoreply/types";
import { senderAddress, validSender } from "@/lib/mail/config";
import { readStoredMailTransport } from "@/lib/mail/store";

/** The address of the mail sender (`MAIL_FROM` or the stored sender), whose domain is the default for forwarding. */
export async function mailSenderAddress(): Promise<string | null> {
  const env = process.env.MAIL_FROM?.trim();
  if (env) return validSender(env) ? senderAddress(env) : null;
  try {
    const stored = await readStoredMailTransport();
    return stored && validSender(stored.from) ? senderAddress(stored.from) : null;
  } catch {
    return null;
  }
}

export interface SubstitutePerson {
  id: string;
  name: string;
  email: string;
}

/** Why a requested forwarding rule is not created. */
export type ForwardBlock = "policy" | "provider" | "domain";

export interface ForwardPlan {
  /** The block asks for forwarding and has a substitute who can be reached. */
  requested: boolean;
  blockedBy: ForwardBlock | null;
  /** The address to forward to, when nothing blocks it. */
  target: string | null;
  /** The block is running: only then the rule exists. */
  running: boolean;
}

export interface Desired {
  block: PlannedBlock;
  reply: ScheduledReply;
  texts: ReplyTexts;
  fingerprint: string;
  language: ReplyLanguage;
  audience: ExternalAudience;
  substitute: SubstitutePerson | null;
  forward: ForwardPlan;
}

export interface UserFacts {
  id: string;
  name: string;
  email: string;
  active: boolean;
  anonymized: boolean;
  accounts: { provider: string; subject: string }[];
}

export async function loadUserFacts(userId: string): Promise<UserFacts | null> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true, active: true, anonymizedAt: true, ssoAccounts: { select: { provider: true, subject: true } } },
  });
  return u ? { id: u.id, name: u.name, email: u.email, active: u.active, anonymized: !!u.anonymizedAt, accounts: u.ssoAccounts } : null;
}

/** The mailbox that belongs to the employee for this provider. */
export function mailboxOf(user: UserFacts, profile: ProfileChoices, kind: AutoReplyProviderKind, tenantId?: string): string {
  return chooseMailbox({ kind, override: profile.mailboxOverride, email: user.email, accounts: user.accounts, tenantId });
}

export interface DesiredArgs {
  user: UserFacts;
  profile: ProfileChoices;
  policy: AutoReplyPolicy;
  now: Date;
  provider: { kind: AutoReplyProviderKind; supportsForwarding: boolean };
  /** Previews show the text although the employee has not switched the reply on. */
  ignoreEnabled?: boolean;
}

/** The desired state, or null when nothing should be in the mailbox. */
export async function computeDesired(args: DesiredArgs): Promise<Desired | null> {
  const { user, profile, policy, now, provider } = args;
  if (!user.active || user.anonymized) return null;
  if (!args.ignoreEnabled && !replyEnabled(policy, profile)) return null;

  const { block } = await planForUser(user.id, now, policy);
  if (!block) return null;

  const person = block.substituteUserId
    ? await prisma.user.findUnique({
        where: { id: block.substituteUserId },
        select: { id: true, name: true, email: true, active: true, anonymizedAt: true },
      })
    : null;
  // A substitute who left is not named, and gets no mail.
  const substitute: SubstitutePerson | null =
    person && person.active && !person.anonymizedAt && person.id !== user.id ? { id: person.id, name: person.name, email: person.email } : null;

  const language = effectiveLanguage(policy, profile);
  const audience = effectiveAudience(policy, profile);
  const people = { name: user.name, substitute, note: profile.substituteNote };
  const texts = buildReplyTexts({ block, people, language, overrides: policy.templates });
  const reply = buildScheduledReply({ block, people, language, audience, overrides: policy.templates });

  const requested = block.forward && substitute !== null;
  let blockedBy: ForwardBlock | null = null;
  if (requested) {
    if (!policy.forwardingAllowed) blockedBy = "policy";
    else if (!provider.supportsForwarding) blockedBy = "provider";
    else if (!forwardTargetAllowed(substitute!.email, allowedForwardDomains(policy, await mailSenderAddress()))) blockedBy = "domain";
  }
  return {
    block,
    reply,
    texts,
    fingerprint: replyFingerprint(provider.kind, reply),
    language,
    audience,
    substitute,
    forward: {
      requested,
      blockedBy,
      target: requested && !blockedBy ? substitute!.email : null,
      running: block.startUtc <= now && now < block.endUtc,
    },
  };
}

/** Loads the facts and computes in one step. */
export async function computeDesiredFor(userId: string, policy: AutoReplyPolicy, now: Date, provider: DesiredArgs["provider"], ignoreEnabled = false) {
  const user = await loadUserFacts(userId);
  if (!user) return null;
  const profile = await getProfile(userId);
  return { user, profile, desired: await computeDesired({ user, profile, policy, now, provider, ignoreEnabled }) };
}
