import { createHash } from "node:crypto";
import type { GraphTransport } from "@/lib/mail/config";
import { clientAssertion, parseGraphCertificate, tokenUrl } from "@/lib/mail/graph-cert";

// The app-only login to Microsoft Graph (client credentials), shared by the
// mail sender (@/lib/mail/graph) and the out-of-office provider
// (@/lib/autoreply/providers/graph). Both hosts are constants of the global
// Microsoft cloud, never configurable, so the SMTP SSRF guard has nothing to
// check. Only the tenant ID (GUID or domain) is put into a URL.

export const GRAPH_ORIGIN = "https://graph.microsoft.com";
const SCOPE = `${GRAPH_ORIGIN}/.default`;
export const GRAPH_TIMEOUT_MS = 20_000;
/** A token is dropped this long before it expires. */
const EXPIRY_MARGIN_MS = 5 * 60_000;

export type FetchLike = typeof fetch;

/**
 * Why a Graph call failed. Carries a status and a code only: Graph's error
 * message can contain the recipient or the mailbox, so it is never kept.
 */
export class GraphMailError extends Error {
  constructor(
    readonly stage: "token" | "send",
    /** HTTP status, null when there was no response (network, timeout, bad certificate). */
    readonly status: number | null,
    /** OAuth error or AADSTS number (token), Graph error.code (send), or a network code. */
    readonly code: string,
  ) {
    super(`Graph ${stage} ${status ?? "-"} ${code}`);
    this.name = "GraphMailError";
  }
}

// ── Request (pure) ──────────────────────────────────────────────────────────

/** The form body of the client-credentials request. */
export function tokenForm(transport: GraphTransport, assertion?: string): URLSearchParams {
  const form = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: transport.clientId,
    scope: SCOPE,
  });
  if (transport.credential.type === "secret") {
    form.set("client_secret", transport.credential.secret);
  } else {
    form.set("client_assertion_type", "urn:ietf:params:oauth:client-assertion-type:jwt-bearer");
    form.set("client_assertion", assertion ?? "");
  }
  return form;
}

// ── Token ────────────────────────────────────────────────────────────────────

const tokens = new Map<string, { token: string; expiresAt: number }>();

function cacheKey(t: GraphTransport): string {
  const secret = t.credential.type === "secret" ? t.credential.secret : t.credential.pem;
  return createHash("sha256").update(JSON.stringify([t.tenantId, t.clientId, t.credential.type, secret])).digest("hex");
}

/** For tests. */
export function clearGraphTokenCache(): void {
  tokens.clear();
}

/** Forget the cached token of one transport (a 401 can mean it was revoked). */
export function dropGraphToken(transport: GraphTransport): void {
  tokens.delete(cacheKey(transport));
}

/** A fetch that did not get an answer: a code for the log and the test result. */
export function networkError(stage: "token" | "send", e: unknown): GraphMailError {
  const err = e as { name?: string; code?: string; cause?: { code?: string } };
  if (err.name === "TimeoutError" || err.name === "AbortError") return new GraphMailError(stage, null, "ETIMEDOUT");
  return new GraphMailError(stage, null, err.cause?.code ?? err.code ?? "ENETWORK");
}

export async function jsonOf(res: Response): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await res.json();
    return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** An access token for Graph, from the cache while it is valid. Throws GraphMailError. */
export async function getGraphToken(transport: GraphTransport, fetchImpl: FetchLike = fetch, now = Date.now()): Promise<string> {
  const key = cacheKey(transport);
  const hit = tokens.get(key);
  if (hit && hit.expiresAt > now) return hit.token;

  let assertion: string | undefined;
  if (transport.credential.type === "certificate") {
    const cert = parseGraphCertificate(transport.credential.pem, new Date(now));
    if (!cert.ok) throw new GraphMailError("token", null, "invalid_certificate");
    assertion = clientAssertion(transport.tenantId, transport.clientId, cert, new Date(now));
  }

  let res: Response;
  try {
    res = await fetchImpl(tokenUrl(transport.tenantId), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: tokenForm(transport, assertion),
      redirect: "error",
      signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS),
    });
  } catch (e) {
    throw networkError("token", e);
  }
  const body = await jsonOf(res);
  const token = typeof body.access_token === "string" ? body.access_token : "";
  if (!res.ok || !token) {
    const aadsts = Array.isArray(body.error_codes) && typeof body.error_codes[0] === "number" ? `AADSTS${body.error_codes[0]}` : "";
    const code = aadsts || (typeof body.error === "string" ? body.error : "unknown");
    throw new GraphMailError("token", res.status, code);
  }
  const expiresIn = typeof body.expires_in === "number" ? body.expires_in : Number(body.expires_in) || 0;
  tokens.set(key, { token, expiresAt: now + expiresIn * 1000 - EXPIRY_MARGIN_MS });
  return token;
}

