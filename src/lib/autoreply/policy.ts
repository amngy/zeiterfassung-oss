// The admin policy for the automatic out-of-office reply (#93), the Setting row
// "autoReplyPolicy". Pure: no database, so every default and every rule is unit
// tested. Rows are read back through normalizeAutoReplyPolicy, so a stored value
// of an older or damaged shape can never break a page or the sync.

import { ABSENCE_KINDS } from "@/lib/time/absence-kinds";
import type { AbsenceKind } from "@/lib/time/types";
import { isExternalAudience, type ExternalAudience } from "@/lib/autoreply/types";

export type ReplyLanguage = "de" | "en" | "both";
export const REPLY_LANGUAGES: readonly ReplyLanguage[] = ["de", "en", "both"];

export function isReplyLanguage(value: unknown): value is ReplyLanguage {
  return typeof value === "string" && (REPLY_LANGUAGES as readonly string[]).includes(value);
}

export type PolicyMode = "optIn" | "optOut";

/** One language of one template: the text for colleagues and for everybody else. */
export interface TemplateText {
  internal: string;
  external: string;
}

export type TemplateName = "vacation" | "neutral";

/** Texts the admin edited. A missing name, language or field means the built-in default. */
export type TemplateOverrides = Partial<Record<TemplateName, Partial<Record<"de" | "en", Partial<TemplateText>>>>>;

export interface AutoReplyPolicy {
  /** optIn: only employees who switched it on. optOut: everybody who did not switch it off. */
  mode: PolicyMode;
  /** Absence kinds that trigger a reply. Hour-based absences never do. */
  types: AbsenceKind[];
  /** Vacation may be called vacation in the text; off = the neutral text for everything. */
  vacationWording: boolean;
  /** The widest external audience an employee may choose. */
  maxExternalAudience: ExternalAudience;
  /** A block that starts within this many days is written ahead of time. */
  lookAheadDays: number;
  defaultLanguage: ReplyLanguage;
  forwardingAllowed: boolean;
  /** Domains the substitute's address must be in; empty = the domain of the mail sender. */
  allowedForwardDomains: string[];
  templates: TemplateOverrides | null;
}

/** Sick leave and the other kinds a reply is useful for out of the box. */
export const DEFAULT_REPLY_TYPES: AbsenceKind[] = [
  "VACATION",
  "SICK",
  "CHILD_SICK",
  "SPECIAL_LEAVE",
  "EDUCATION_LEAVE",
  "TRAINING",
  "BUSINESS_TRIP",
];

export const DEFAULT_AUTOREPLY_POLICY: AutoReplyPolicy = {
  mode: "optIn",
  types: [...DEFAULT_REPLY_TYPES],
  vacationWording: true,
  maxExternalAudience: "all",
  lookAheadDays: 60,
  defaultLanguage: "both",
  forwardingAllowed: true,
  allowedForwardDomains: [],
  templates: null,
};

export const MAX_LOOK_AHEAD_DAYS = 365;
export const MAX_TEMPLATE_LENGTH = 2000;
export const MAX_FORWARD_DOMAINS = 20;

const DOMAIN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** A domain in lower case, or null when it is not one. Leading "@" is accepted. */
export function normalizeDomain(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const d = value.trim().replace(/^@/, "").toLowerCase();
  return DOMAIN.test(d) ? d : null;
}

function normalizeTemplates(value: unknown): TemplateOverrides | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out: TemplateOverrides = {};
  for (const name of ["vacation", "neutral"] as const) {
    const byLang = (value as Record<string, unknown>)[name];
    if (!byLang || typeof byLang !== "object") continue;
    for (const lang of ["de", "en"] as const) {
      const texts = (byLang as Record<string, unknown>)[lang];
      if (!texts || typeof texts !== "object") continue;
      for (const field of ["internal", "external"] as const) {
        const raw = (texts as Record<string, unknown>)[field];
        if (typeof raw !== "string") continue;
        const text = raw.replace(/\r\n?/g, "\n").trim().slice(0, MAX_TEMPLATE_LENGTH);
        if (!text) continue;
        ((out[name] ??= {})[lang] ??= {})[field] = text;
      }
    }
  }
  return Object.keys(out).length ? out : null;
}

/** A stored value laid over the defaults; anything unknown falls back. */
export function normalizeAutoReplyPolicy(value: unknown): AutoReplyPolicy {
  const d = DEFAULT_AUTOREPLY_POLICY;
  const v = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

  const types = Array.isArray(v.types)
    ? ABSENCE_KINDS.filter((k) => (v.types as unknown[]).includes(k))
    : [...d.types];
  const lookAhead = typeof v.lookAheadDays === "number" && Number.isFinite(v.lookAheadDays) ? Math.floor(v.lookAheadDays) : d.lookAheadDays;
  const domains = Array.isArray(v.allowedForwardDomains)
    ? [...new Set((v.allowedForwardDomains as unknown[]).map(normalizeDomain).filter((x): x is string => x !== null))].slice(0, MAX_FORWARD_DOMAINS)
    : [];

  return {
    mode: v.mode === "optOut" ? "optOut" : "optIn",
    types,
    vacationWording: typeof v.vacationWording === "boolean" ? v.vacationWording : d.vacationWording,
    maxExternalAudience: isExternalAudience(v.maxExternalAudience) ? v.maxExternalAudience : d.maxExternalAudience,
    lookAheadDays: Math.min(MAX_LOOK_AHEAD_DAYS, Math.max(0, lookAhead)),
    defaultLanguage: isReplyLanguage(v.defaultLanguage) ? v.defaultLanguage : d.defaultLanguage,
    forwardingAllowed: typeof v.forwardingAllowed === "boolean" ? v.forwardingAllowed : d.forwardingAllowed,
    allowedForwardDomains: domains,
    templates: normalizeTemplates(v.templates),
  };
}

// ── Employee profile ─────────────────────────────────────────────────────────

/** What an employee chose (a row of AutoReplyProfile, or nothing). */
export interface ProfileChoices {
  enabled: boolean | null;
  language: ReplyLanguage | null;
  substituteNote: string | null;
  externalAudience: ExternalAudience | null;
  mailboxOverride: string | null;
}

export const EMPTY_PROFILE: ProfileChoices = {
  enabled: null,
  language: null,
  substituteNote: null,
  externalAudience: null,
  mailboxOverride: null,
};

/** Whether the employee gets a reply: opt-in needs an explicit yes, opt-out only no "no". */
export function replyEnabled(policy: Pick<AutoReplyPolicy, "mode">, profile: Pick<ProfileChoices, "enabled">): boolean {
  return policy.mode === "optOut" ? profile.enabled !== false : profile.enabled === true;
}

const AUDIENCE_RANK: Record<ExternalAudience, number> = { none: 0, contactsOnly: 1, all: 2 };

/** The narrower of two audiences. */
export function narrowerAudience(a: ExternalAudience, b: ExternalAudience): ExternalAudience {
  return AUDIENCE_RANK[a] <= AUDIENCE_RANK[b] ? a : b;
}

/** The employee's choice, never wider than the policy allows (default: the maximum). */
export function effectiveAudience(policy: Pick<AutoReplyPolicy, "maxExternalAudience">, profile: Pick<ProfileChoices, "externalAudience">): ExternalAudience {
  return narrowerAudience(profile.externalAudience ?? policy.maxExternalAudience, policy.maxExternalAudience);
}

export function effectiveLanguage(policy: Pick<AutoReplyPolicy, "defaultLanguage">, profile: Pick<ProfileChoices, "language">): ReplyLanguage {
  return profile.language ?? policy.defaultLanguage;
}

// ── Forwarding target ────────────────────────────────────────────────────────

/** The part after the last "@", lower case; null for something that is not an address. */
export function emailDomain(address: string): string | null {
  const at = address.lastIndexOf("@");
  if (at <= 0 || at === address.length - 1) return null;
  return normalizeDomain(address.slice(at + 1));
}

/**
 * The domains a forwarding target may be in: the admin's list, else the domain
 * of the mail sender (`MAIL_FROM` or the stored sender). Empty when neither
 * exists, and then forwarding is blocked.
 */
export function allowedForwardDomains(policy: Pick<AutoReplyPolicy, "allowedForwardDomains">, senderAddress: string | null): string[] {
  if (policy.allowedForwardDomains.length > 0) return policy.allowedForwardDomains;
  const own = senderAddress ? emailDomain(senderAddress) : null;
  return own ? [own] : [];
}

/** Exact, case-insensitive domain match. A sub-domain is a different domain. */
export function forwardTargetAllowed(address: string, domains: readonly string[]): boolean {
  const domain = emailDomain(address.trim());
  return domain !== null && domains.includes(domain);
}
