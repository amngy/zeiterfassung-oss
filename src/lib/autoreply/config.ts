// Which mail system the out-of-office reply is written to (#93), and how it logs
// in. Pure: no I/O, so it is unit tested. See ./runtime for the part that reads
// the database.
//
// Two sources, never mixed (same rule as the mail settings, #85):
//  - environment: AUTOREPLY_PROVIDER or any AUTOREPLY_* variable set. The whole
//    block comes from the environment, also when it is invalid (then the reply
//    is off); the stored row is not looked at.
//  - app: the admin form, stored in the Setting row "autoReplyTransport" with
//    the secret sealed.
//
// Variables:
//   AUTOREPLY_PROVIDER             off | graph | google | fake
//   AUTOREPLY_GRAPH_TENANT_ID, AUTOREPLY_GRAPH_CLIENT_ID,
//   AUTOREPLY_GRAPH_CLIENT_SECRET or AUTOREPLY_GRAPH_CERTIFICATE
//                                  with provider graph; when none of them is
//                                  set, the MAIL_GRAPH_* values of the mail
//                                  settings are used (one app registration)
//   AUTOREPLY_GOOGLE_SERVICE_ACCOUNT  the service account's JSON key
//   AUTOREPLY_FAKE=1               only with provider fake: an in-memory
//                                  provider for the end-to-end tests. NEVER use
//                                  it in production: nothing reaches a mailbox.

import {
  normalizePem,
  parseEnvMail,
  validateGraphTransport,
  validGraphSecret,
  type GraphCredential,
  type GraphCredentialType,
  type GraphFields,
} from "@/lib/mail/config";
import type { OpenResult } from "@/lib/secret-box";
import type { AutoReplyProviderKind } from "@/lib/autoreply/types";

type Env = Record<string, string | undefined>;

const blank = (v: string | undefined) => !v?.trim();

export interface GraphReplyConfig {
  kind: "graph";
  tenantId: string;
  clientId: string;
  credential: GraphCredential;
}

export interface GoogleReplyConfig {
  kind: "google";
  clientEmail: string;
  /** PEM, in memory only. */
  privateKey: string;
}

export interface FakeReplyConfig {
  kind: "fake";
}

export type AutoReplyConfig = GraphReplyConfig | GoogleReplyConfig | FakeReplyConfig;

/** Why the reply is off although something is configured. */
export type AutoReplyProblem =
  | "env-invalid" // an AUTOREPLY_* variable is missing or malformed
  | "fake-forbidden" // provider fake without AUTOREPLY_FAKE=1
  | "key" // the secret was sealed with another key
  | "secret" // an enabled row has no secret
  | "unreadable" // the stored secret cannot be read
  | "stored-invalid"; // the stored row has an unexpected shape

export interface AutoReplyResolution {
  mode: "env" | "app" | "off";
  /** Set only when replies can be written. */
  config: AutoReplyConfig | null;
  problem: AutoReplyProblem | null;
  /** Graph credentials came from MAIL_GRAPH_* (environment mode). */
  graphFromMail?: boolean;
}

// ── Google service account ───────────────────────────────────────────────────

export interface ServiceAccount {
  clientEmail: string;
  privateKey: string;
}

const MAX_KEY_JSON = 16_000;

/** The `client_email` and `private_key` of a service account JSON key; null when it is not one. */
export function parseServiceAccount(json: string): ServiceAccount | null {
  if (!json || json.length > MAX_KEY_JSON) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { client_email: email, private_key: key } = raw as Record<string, unknown>;
  if (typeof email !== "string" || typeof key !== "string") return null;
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email.trim())) return null;
  const pem = normalizePem(key);
  if (!/-----BEGIN (RSA )?PRIVATE KEY-----[\s\S]+-----END (RSA )?PRIVATE KEY-----/.test(pem)) return null;
  return { clientEmail: email.trim(), privateKey: pem };
}

// ── Environment ──────────────────────────────────────────────────────────────

/** Any AUTOREPLY_* variable is set: the environment decides, whatever the app stores. */
export function envAutoReplySet(env: Env): boolean {
  return Object.keys(env).some((k) => k.startsWith("AUTOREPLY_") && !blank(env[k]));
}

function graphFromFields(fields: {
  tenantId: string;
  clientId: string;
  secret?: string;
  certificate?: string;
}): GraphReplyConfig | null {
  const secret = fields.secret?.trim();
  const certificate = fields.certificate?.trim();
  if (!secret === !certificate) return null; // exactly one
  const credentialType: GraphCredentialType = secret ? "secret" : "certificate";
  const parsed = validateGraphTransport({
    enabled: true,
    tenantId: fields.tenantId,
    clientId: fields.clientId,
    credential: credentialType,
    from: "zeiterfassung@example.com",
  });
  if (!parsed.success) return null;
  const credential: GraphCredential | false = secret
    ? validGraphSecret("secret", secret) && { type: "secret", secret }
    : validGraphSecret("certificate", certificate!) && { type: "certificate", pem: normalizePem(certificate!) };
  if (!credential) return null;
  return { kind: "graph", tenantId: parsed.data.tenantId, clientId: parsed.data.clientId, credential };
}

/** The environment's configuration, or why it is unusable. `off` is a valid answer. */
export function parseEnvAutoReply(
  env: Env,
): { ok: true; config: AutoReplyConfig | null; graphFromMail?: boolean } | { ok: false; problem: AutoReplyProblem } {
  const invalid = { ok: false, problem: "env-invalid" } as const;
  const provider = env.AUTOREPLY_PROVIDER?.trim().toLowerCase();
  if (!provider || provider === "off") return provider === "off" ? { ok: true, config: null } : invalid;

  if (provider === "fake") {
    return env.AUTOREPLY_FAKE?.trim() === "1" ? { ok: true, config: { kind: "fake" } } : { ok: false, problem: "fake-forbidden" };
  }

  if (provider === "google") {
    const account = parseServiceAccount(env.AUTOREPLY_GOOGLE_SERVICE_ACCOUNT ?? "");
    return account ? { ok: true, config: { kind: "google", clientEmail: account.clientEmail, privateKey: account.privateKey } } : invalid;
  }

  if (provider === "graph") {
    const own = ["TENANT_ID", "CLIENT_ID", "CLIENT_SECRET", "CERTIFICATE"].some((k) => !blank(env[`AUTOREPLY_GRAPH_${k}`]));
    if (own) {
      const config = graphFromFields({
        tenantId: env.AUTOREPLY_GRAPH_TENANT_ID ?? "",
        clientId: env.AUTOREPLY_GRAPH_CLIENT_ID ?? "",
        secret: env.AUTOREPLY_GRAPH_CLIENT_SECRET,
        certificate: env.AUTOREPLY_GRAPH_CERTIFICATE,
      });
      return config ? { ok: true, config } : invalid;
    }
    // The app registration of the mail settings (#88) is reused.
    const mail = parseEnvMail(env);
    if (!mail.ok || mail.transport.kind !== "graph") return invalid;
    const { tenantId, clientId, credential } = mail.transport;
    return { ok: true, config: { kind: "graph", tenantId, clientId, credential }, graphFromMail: true };
  }
  return invalid;
}

// ── Stored row ───────────────────────────────────────────────────────────────

type LastTest = { at: string; result: string };

/** Setting row "autoReplyTransport". Secrets are only ever sealed. */
export interface StoredGraphReply {
  provider: "graph";
  enabled: boolean;
  tenantId: string;
  clientId: string;
  credential: GraphCredentialType;
  secretEnc: string | null;
  lastTest?: LastTest;
}

export interface StoredGoogleReply {
  provider: "google";
  enabled: boolean;
  /** Shown on the settings page; the key itself stays sealed. */
  clientEmail: string;
  serviceAccountEnc: string | null;
  lastTest?: LastTest;
}

export type StoredAutoReply = StoredGraphReply | StoredGoogleReply;

/** Binds a sealed Graph secret or certificate PEM to this one field. */
export const AUTOREPLY_GRAPH_PURPOSE = "zeiterfassung:setting:autoReplyTransport:graphSecret:v1";
/** Binds a sealed Google service account key to this one field. */
export const AUTOREPLY_GOOGLE_PURPOSE = "zeiterfassung:setting:autoReplyTransport:googleKey:v1";

/** Checks the Graph part of the admin form (everything but the secret). */
export function validateGraphReplyFields(input: {
  enabled: boolean;
  tenantId: unknown;
  clientId: unknown;
  credential: unknown;
}) {
  return validateGraphTransport({ ...input, from: "zeiterfassung@example.com" });
}

export type GraphReplyFields = Pick<GraphFields, "enabled" | "tenantId" | "clientId" | "credential">;

function sealed(v: unknown): string | null {
  return typeof v === "string" && v ? v : null;
}

/** A stored row, or null when it does not have the expected shape. */
export function parseStoredAutoReply(value: unknown): StoredAutoReply | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const last = raw.lastTest as { at?: unknown; result?: unknown } | undefined;
  const lastTest = last && typeof last.at === "string" && typeof last.result === "string" ? { at: last.at, result: last.result } : undefined;
  if (raw.provider === "graph") {
    const f = validateGraphReplyFields({ enabled: raw.enabled === true, tenantId: raw.tenantId, clientId: raw.clientId, credential: raw.credential });
    if (!f.success) return null;
    return {
      provider: "graph",
      enabled: f.data.enabled,
      tenantId: f.data.tenantId,
      clientId: f.data.clientId,
      credential: f.data.credential,
      secretEnc: sealed(raw.secretEnc),
      ...(lastTest ? { lastTest } : {}),
    };
  }
  if (raw.provider === "google") {
    if (typeof raw.clientEmail !== "string" || !raw.clientEmail.trim()) return null;
    return {
      provider: "google",
      enabled: raw.enabled === true,
      clientEmail: raw.clientEmail.trim(),
      serviceAccountEnc: sealed(raw.serviceAccountEnc),
      ...(lastTest ? { lastTest } : {}),
    };
  }
  return null;
}

// ── Resolution ───────────────────────────────────────────────────────────────

/**
 * Which settings apply. The environment wins as a whole block: with any
 * AUTOREPLY_* variable set the stored row is ignored, even when the environment
 * is incomplete (then the reply is off). Otherwise an enabled stored row whose
 * secret can be read.
 */
export function resolveAutoReplyConfig(
  env: Env,
  stored: unknown,
  decrypt: (sealed: string, purpose: string) => OpenResult,
): AutoReplyResolution {
  const result = (
    mode: AutoReplyResolution["mode"],
    config: AutoReplyConfig | null,
    problem: AutoReplyProblem | null,
    extra: Partial<AutoReplyResolution> = {},
  ): AutoReplyResolution => ({ mode, config, problem, ...extra });

  if (envAutoReplySet(env)) {
    const parsed = parseEnvAutoReply(env);
    if (!parsed.ok) return result("env", null, parsed.problem);
    return result("env", parsed.config, null, parsed.graphFromMail ? { graphFromMail: true } : {});
  }

  if (stored === null || stored === undefined) return result("off", null, null);
  const row = parseStoredAutoReply(stored);
  if (!row) return result("off", null, "stored-invalid");
  if (!row.enabled) return result("off", null, null);

  if (row.provider === "graph") {
    if (!row.secretEnc) return result("app", null, "secret");
    const opened = decrypt(row.secretEnc, AUTOREPLY_GRAPH_PURPOSE);
    if (!opened.ok) return result("app", null, opened.reason === "key" ? "key" : "unreadable");
    const credential: GraphCredential =
      row.credential === "secret" ? { type: "secret", secret: opened.value } : { type: "certificate", pem: normalizePem(opened.value) };
    return result("app", { kind: "graph", tenantId: row.tenantId, clientId: row.clientId, credential }, null);
  }

  if (!row.serviceAccountEnc) return result("app", null, "secret");
  const opened = decrypt(row.serviceAccountEnc, AUTOREPLY_GOOGLE_PURPOSE);
  if (!opened.ok) return result("app", null, opened.reason === "key" ? "key" : "unreadable");
  const account = parseServiceAccount(opened.value);
  if (!account) return result("app", null, "unreadable");
  return result("app", { kind: "google", clientEmail: account.clientEmail, privateKey: account.privateKey }, null);
}

/** The provider kind of a configuration, for state rows and the admin page. */
export function providerKind(config: AutoReplyConfig | null): AutoReplyProviderKind | null {
  return config?.kind ?? null;
}
