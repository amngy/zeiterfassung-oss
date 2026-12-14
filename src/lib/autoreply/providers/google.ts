import { createPrivateKey, sign } from "node:crypto";
import {
  AutoReplyError,
  type AutoReplyProvider,
  type CurrentReply,
  type ExternalAudience,
  type ScheduledReply,
} from "@/lib/autoreply/types";

// Out-of-office reply through the Gmail API of Google Workspace: a service
// account with domain-wide delegation signs a JWT (RS256) that names the
// employee as `sub`, and exchanges it for an access token with the scope
// gmail.settings.basic. Hosts are constants. Forwarding is not supported (it
// needs a verified forwarding address and a second scope). Not tested against a
// real domain. The error message of Google is never kept: only status and code.

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const VACATION_URL = "https://gmail.googleapis.com/gmail/v1/users/me/settings/vacation";
const SCOPE = "https://www.googleapis.com/auth/gmail.settings.basic";
const TIMEOUT_MS = 20_000;
const EXPIRY_MARGIN_MS = 5 * 60_000;
const ASSERTION_TTL_S = 3000;

type FetchLike = typeof fetch;

export interface GoogleCredentials {
  clientEmail: string;
  /** PEM of the service account's private key. */
  privateKey: string;
}

const b64 = (value: string | Buffer) => Buffer.from(value).toString("base64url");

/** The signed JWT that is exchanged for a token: `iss` is the service account, `sub` the employee. */
export function signAssertion(creds: GoogleCredentials, subject: string, now: Date): string {
  const iat = Math.floor(now.getTime() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const claims = { iss: creds.clientEmail, sub: subject, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + ASSERTION_TTL_S };
  const data = `${b64(JSON.stringify(header))}.${b64(JSON.stringify(claims))}`;
  const signature = sign("RSA-SHA256", Buffer.from(data), createPrivateKey(creds.privateKey));
  return `${data}.${b64(signature)}`;
}

export function tokenForm(assertion: string): URLSearchParams {
  return new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion });
}

/** The PUT body: the reply for the window, to everybody, contacts or the own domain only. */
export function vacationBody(reply: ScheduledReply) {
  return {
    enableAutoReply: true,
    responseSubject: reply.subject,
    responseBodyPlainText: reply.plainText,
    restrictToDomain: reply.externalAudience === "none",
    restrictToContacts: reply.externalAudience === "contactsOnly",
    startTime: String(reply.startUtc.getTime()),
    endTime: String(reply.endUtc.getTime()),
  };
}

export function clearVacationBody() {
  return { enableAutoReply: false };
}

function parseMillis(value: unknown): Date | undefined {
  const n = typeof value === "string" ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isFinite(n) && n > 0 ? new Date(n) : undefined;
}

/** A GET response as the current reply. */
export function parseVacation(body: Record<string, unknown>): CurrentReply {
  const audience: ExternalAudience = body.restrictToDomain === true ? "none" : body.restrictToContacts === true ? "contactsOnly" : "all";
  if (body.enableAutoReply !== true) return { status: "disabled" };
  const startUtc = parseMillis(body.startTime);
  const endUtc = parseMillis(body.endTime);
  return {
    status: startUtc && endUtc ? "scheduled" : "alwaysEnabled",
    startUtc,
    endUtc,
    plainText: typeof body.responseBodyPlainText === "string" ? body.responseBodyPlainText : undefined,
    externalAudience: audience,
  };
}

async function jsonOf(res: Response): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await res.json();
    return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function networkError(stage: "token" | "read" | "apply" | "clear", e: unknown): AutoReplyError {
  const err = e as { name?: string; code?: string; cause?: { code?: string } };
  if (err.name === "TimeoutError" || err.name === "AbortError") return new AutoReplyError(stage, null, "ETIMEDOUT");
  return new AutoReplyError(stage, null, err.cause?.code ?? err.code ?? "ENETWORK");
}

export function createGoogleProvider(creds: GoogleCredentials, fetchImpl: FetchLike = fetch): AutoReplyProvider {
  /** One token per employee: the delegated subject is part of the grant. */
  const tokens = new Map<string, { token: string; expiresAt: number }>();

  async function token(subject: string): Promise<string> {
    const now = Date.now();
    const hit = tokens.get(subject);
    if (hit && hit.expiresAt > now) return hit.token;

    let assertion: string;
    try {
      assertion = signAssertion(creds, subject, new Date(now));
    } catch {
      throw new AutoReplyError("token", null, "invalid_key");
    }
    let res: Response;
    try {
      res = await fetchImpl(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: tokenForm(assertion),
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw networkError("token", e);
    }
    const body = await jsonOf(res);
    const access = typeof body.access_token === "string" ? body.access_token : "";
    if (!res.ok || !access) throw new AutoReplyError("token", res.status, typeof body.error === "string" ? body.error : "unknown");
    const expiresIn = typeof body.expires_in === "number" ? body.expires_in : Number(body.expires_in) || 0;
    tokens.set(subject, { token: access, expiresAt: now + expiresIn * 1000 - EXPIRY_MARGIN_MS });
    return access;
  }

  async function call(stage: "read" | "apply" | "clear", mailbox: string, method: "GET" | "PUT", body?: unknown) {
    for (let attempt = 0; ; attempt++) {
      const access = await token(mailbox);
      let res: Response;
      try {
        res = await fetchImpl(VACATION_URL, {
          method,
          headers: {
            Authorization: `Bearer ${access}`,
            Accept: "application/json",
            ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          redirect: "error",
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (e) {
        throw networkError(stage, e);
      }
      if (res.status === 401 && attempt === 0) {
        tokens.delete(mailbox);
        continue;
      }
      const json = await jsonOf(res);
      if (res.status !== 200) {
        const error = json.error as { status?: unknown } | undefined;
        throw new AutoReplyError(stage, res.status, typeof error?.status === "string" ? error.status : "unknown");
      }
      return json;
    }
  }

  return {
    kind: "google",
    supportsForwarding: false,
    async read(mailbox) {
      return parseVacation(await call("read", mailbox, "GET"));
    },
    async apply(mailbox, reply) {
      await call("apply", mailbox, "PUT", vacationBody(reply));
    },
    async clear(mailbox) {
      await call("clear", mailbox, "PUT", clearVacationBody());
    },
    async test(mailbox) {
      await call("read", mailbox, "GET");
    },
  };
}
