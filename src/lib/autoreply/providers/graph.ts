import {
  dropGraphToken,
  getGraphToken,
  GRAPH_ORIGIN,
  GRAPH_TIMEOUT_MS,
  GraphMailError,
  jsonOf,
  networkError,
  type FetchLike,
} from "@/lib/graph/token";
import type { GraphTransport } from "@/lib/mail/config";
import {
  AutoReplyError,
  isExternalAudience,
  type AutoReplyProvider,
  type CurrentReply,
  type ExternalAudience,
  type ScheduledReply,
} from "@/lib/autoreply/types";

// Out-of-office reply and forwarding through Microsoft Graph (app-only). The
// host is a constant; only the mailbox (a user id or an address) is put into a
// path, URL-encoded. Needs the application permission MailboxSettings.ReadWrite
// (README: scope it to the staff with RBAC for Applications). The error message
// of Graph is never kept: only the HTTP status and the error code.

const BASE = `${GRAPH_ORIGIN}/v1.0`;

/** The display name of the inbox rule the app creates, so an admin can recognise it. */
export const FORWARD_RULE_NAME = "Zeiterfassung: Weiterleitung während Abwesenheit";

// ── Requests (pure) ──────────────────────────────────────────────────────────

const mailboxUrl = (mailbox: string) => `${BASE}/users/${encodeURIComponent(mailbox)}`;

export const readUrl = (mailbox: string) => `${mailboxUrl(mailbox)}/mailboxSettings/automaticRepliesSetting`;
export const settingsUrl = (mailbox: string) => `${mailboxUrl(mailbox)}/mailboxSettings`;
export const rulesUrl = (mailbox: string) => `${mailboxUrl(mailbox)}/mailFolders/inbox/messageRules`;
export const ruleUrl = (mailbox: string, ruleId: string) => `${rulesUrl(mailbox)}/${encodeURIComponent(ruleId)}`;

/** "2026-12-24T23:00:00.0000000": Graph's dateTime, to be read together with timeZone "UTC". */
function graphDateTime(date: Date): { dateTime: string; timeZone: "UTC" } {
  return { dateTime: `${date.toISOString().slice(0, 19)}.0000000`, timeZone: "UTC" };
}

/** The PATCH body that schedules a reply. */
export function applyBody(reply: ScheduledReply) {
  return {
    automaticRepliesSetting: {
      status: "scheduled",
      scheduledStartDateTime: graphDateTime(reply.startUtc),
      scheduledEndDateTime: graphDateTime(reply.endUtc),
      internalReplyMessage: reply.internalHtml,
      externalReplyMessage: reply.externalHtml,
      externalAudience: reply.externalAudience,
    },
  };
}

/** The PATCH body that switches the reply off. */
export function clearBody() {
  return { automaticRepliesSetting: { status: "disabled" } };
}

/** The POST body of the forwarding rule: every new message goes to `to`, the original stays in the inbox. */
export function ruleBody(to: readonly string[]) {
  return {
    displayName: FORWARD_RULE_NAME,
    sequence: 1,
    isEnabled: true,
    // No conditions: every message.
    actions: { redirectTo: to.map((address) => ({ emailAddress: { address } })) },
    // Never forward automatic replies or already forwarded mail: no loops.
    exceptions: { isAutomaticForward: true, isAutomaticReply: true },
  };
}

/** A Graph dateTime/timeZone pair as a Date; undefined unless it is UTC and valid. */
function parseGraphDate(value: unknown): Date | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { dateTime, timeZone } = value as { dateTime?: unknown; timeZone?: unknown };
  if (typeof dateTime !== "string" || (timeZone !== "UTC" && timeZone !== undefined)) return undefined;
  const iso = /(Z|[+-]\d{2}:?\d{2})$/.test(dateTime) ? dateTime : `${dateTime}Z`;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** A GET response as the current reply. */
export function parseCurrent(body: Record<string, unknown>): CurrentReply {
  const status = body.status === "scheduled" || body.status === "alwaysEnabled" ? body.status : "disabled";
  const audience: ExternalAudience | undefined = isExternalAudience(body.externalAudience) ? body.externalAudience : undefined;
  return {
    status,
    startUtc: parseGraphDate(body.scheduledStartDateTime),
    endUtc: parseGraphDate(body.scheduledEndDateTime),
    internalHtml: typeof body.internalReplyMessage === "string" ? body.internalReplyMessage : undefined,
    externalHtml: typeof body.externalReplyMessage === "string" ? body.externalReplyMessage : undefined,
    externalAudience: audience,
  };
}

// ── Provider ─────────────────────────────────────────────────────────────────

type Stage = "read" | "apply" | "clear" | "forward" | "unforward";

export function createGraphProvider(transport: GraphTransport, fetchImpl: FetchLike = fetch): AutoReplyProvider {
  /** One authenticated call; a 401 means the cached token may be revoked: one retry with a fresh one. */
  async function call(stage: Stage, method: string, url: string, body?: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
    for (let attempt = 0; ; attempt++) {
      let token: string;
      try {
        token = await getGraphToken(transport, fetchImpl);
      } catch (e) {
        if (e instanceof GraphMailError) throw new AutoReplyError("token", e.status, e.code);
        throw e;
      }
      let res: Response;
      try {
        res = await fetchImpl(url, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
            // Dates in every response in UTC, so a read-back compares with what was written.
            Prefer: 'outlook.timezone="UTC"',
            ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          redirect: "error",
          signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS),
        });
      } catch (e) {
        const n = networkError("send", e);
        throw new AutoReplyError(stage, null, n.code);
      }
      if (res.status === 401 && attempt === 0) {
        dropGraphToken(transport);
        continue;
      }
      const json = await jsonOf(res);
      return { status: res.status, json };
    }
  }

  const fail = (stage: Stage, r: { status: number; json: Record<string, unknown> }): AutoReplyError => {
    const error = r.json.error as { code?: unknown } | undefined;
    return new AutoReplyError(stage, r.status, typeof error?.code === "string" ? error.code : "unknown");
  };

  return {
    kind: "graph",
    supportsForwarding: true,

    async read(mailbox) {
      const r = await call("read", "GET", readUrl(mailbox));
      if (r.status !== 200) throw fail("read", r);
      return parseCurrent(r.json);
    },

    async apply(mailbox, reply) {
      const r = await call("apply", "PATCH", settingsUrl(mailbox), applyBody(reply));
      if (r.status !== 200) throw fail("apply", r);
    },

    async clear(mailbox) {
      const r = await call("clear", "PATCH", settingsUrl(mailbox), clearBody());
      if (r.status !== 200) throw fail("clear", r);
    },

    async addForward(mailbox, to) {
      const r = await call("forward", "POST", rulesUrl(mailbox), ruleBody(to));
      if (r.status !== 201 && r.status !== 200) throw fail("forward", r);
      const id = r.json.id;
      if (typeof id !== "string" || !id) throw new AutoReplyError("forward", r.status, "no_rule_id");
      return { ruleId: id };
    },

    async removeForward(mailbox, ruleId) {
      const r = await call("unforward", "DELETE", ruleUrl(mailbox, ruleId));
      // 404: the employee already removed the rule. That is the end state we want.
      if (r.status !== 204 && r.status !== 200 && r.status !== 404) throw fail("unforward", r);
    },

    async test(mailbox) {
      const r = await call("read", "GET", readUrl(mailbox));
      if (r.status !== 200) throw fail("read", r);
    },
  };
}
