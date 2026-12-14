// The shapes shared by the out-of-office modules (#93): what the app wants in a
// mailbox, what a mailbox holds, and the one interface every mail system
// (Microsoft 365, Google Workspace, the e2e fake) implements. Pure types plus
// the error class; no I/O.

/** Who gets the external reply. Ordered from narrowest to widest. */
export type ExternalAudience = "none" | "contactsOnly" | "all";

export const EXTERNAL_AUDIENCES: readonly ExternalAudience[] = ["none", "contactsOnly", "all"];

export function isExternalAudience(value: unknown): value is ExternalAudience {
  return typeof value === "string" && (EXTERNAL_AUDIENCES as readonly string[]).includes(value);
}

/** What the app wants written into one mailbox. */
export interface ScheduledReply {
  startUtc: Date;
  endUtc: Date;
  /** Google only (Gmail has one subject); Graph ignores it. */
  subject: string;
  internalHtml: string;
  externalHtml: string;
  /** For systems that take plain text only (Gmail). */
  plainText: string;
  externalAudience: ExternalAudience;
}

/** What a mailbox holds right now. Fields the provider cannot read stay undefined. */
export interface CurrentReply {
  status: "disabled" | "alwaysEnabled" | "scheduled";
  startUtc?: Date;
  endUtc?: Date;
  internalHtml?: string;
  externalHtml?: string;
  plainText?: string;
  externalAudience?: ExternalAudience;
}

export type AutoReplyProviderKind = "graph" | "google" | "fake";

export type AutoReplyStage = "token" | "read" | "apply" | "clear" | "forward" | "unforward" | "config";

/**
 * Why a provider call failed. Carries a stage, an HTTP status and a code only:
 * a provider's error message can contain the mailbox or the message text, so it
 * is never kept (same rule as GraphMailError).
 */
export class AutoReplyError extends Error {
  constructor(
    readonly stage: AutoReplyStage,
    /** HTTP status, null when there was no response (network, timeout, bad key). */
    readonly status: number | null,
    /** The provider's error code or a network code. Never a message. */
    readonly code: string,
  ) {
    super(`AutoReply ${stage} ${status ?? "-"} ${code}`);
    this.name = "AutoReplyError";
  }
}

export interface AutoReplyProvider {
  readonly kind: AutoReplyProviderKind;
  /** Whether addForward/removeForward exist. */
  readonly supportsForwarding: boolean;
  read(mailbox: string): Promise<CurrentReply>;
  apply(mailbox: string, reply: ScheduledReply): Promise<void>;
  clear(mailbox: string): Promise<void>;
  /** Creates the rule that redirects new mail; returns its id. */
  addForward?(mailbox: string, to: string[]): Promise<{ ruleId: string }>;
  /** Deletes the rule; a rule that is already gone (404) counts as done. */
  removeForward?(mailbox: string, ruleId: string): Promise<void>;
  /** A read-only round trip, for the admin's connection test. */
  test(mailbox: string): Promise<void>;
}
