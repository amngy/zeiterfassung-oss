// Mail configuration. Pure: no I/O, so it is unit tested. Mail is optional:
// with nothing configured the app behaves exactly as it did before mail
// existed. See ./runtime for the part that reads the database.
//
// Two sources, never mixed:
//  - environment: SMTP_URL, MAIL_FROM or any MAIL_GRAPH_* set. The whole block
//    comes from the environment, also when it is invalid (then mail is off);
//    the stored row is not looked at.
//  - app: the admin form (Einstellungen → E-Mail), stored in the database with
//    the password or Graph secret encrypted.
//
// Two transports: SMTP, and Microsoft Graph (app-only sendMail). This file
// stays free of node:crypto, the admin form imports it; the certificate itself
// is parsed in ./graph-cert.

import type SMTPTransport from "nodemailer/lib/smtp-transport";
import { z } from "zod";
import type { OpenResult } from "@/lib/secret-box";

export interface MailConfig {
  /** From SMTP_URL, or from the MAIL_GRAPH_* variables. */
  transport: MailTransport;
  /** Sender address: "name@firma.de" or "Zeiterfassung <name@firma.de>". */
  from: string;
  /**
   * Origin of every link in a mail, from AUTH_URL. Never taken from the
   * request: a forged Host or X-Forwarded-Host header on "Passwort vergessen"
   * would otherwise put a reset link to another site into a real mailbox.
   */
  appOrigin: string;
}

type MailEnv = Record<string, string | undefined>;

/** A plain address or "Name <address>" with exactly one @ in the address part. */
export function validSender(value: string): boolean {
  const address = /<([^<>]+)>\s*$/.exec(value)?.[1] ?? value;
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address.trim()) && !/[\r\n]/.test(value);
}

/** The address part of "name@firma.de" or "Name <name@firma.de>". */
export function senderAddress(from: string): string {
  return (/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from).trim();
}

/** The display name of "Name <name@firma.de>", or null. */
export function senderName(from: string): string | null {
  const m = /^(.*)<[^<>]+>\s*$/.exec(from);
  const name = m?.[1]?.trim().replace(/^"(.*)"$/, "$1").trim();
  return name ? name : null;
}

export function parseAppOrigin(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Why the environment's block is unusable (AUTH_URL aside). */
export type EnvProblem = "env-invalid" | "env-both";

export type EnvMail = { ok: true; transport: MailTransport; from: string } | { ok: false; problem: EnvProblem };

const blank = (v: string | undefined) => !v?.trim();

/** Any MAIL_GRAPH_* variable is set. */
export function graphEnvSet(env: MailEnv): boolean {
  return Object.keys(env).some((k) => k.startsWith("MAIL_GRAPH_") && !blank(env[k]));
}

/** The environment's transport and sender, without AUTH_URL. */
export function parseEnvMail(env: MailEnv): EnvMail {
  const invalid = { ok: false, problem: "env-invalid" } as const;
  const from = env.MAIL_FROM?.trim();
  const smtpUrl = env.SMTP_URL?.trim();
  const graph = graphEnvSet(env);
  if (smtpUrl && graph) return { ok: false, problem: "env-both" };
  if (!from || !validSender(from)) return invalid;

  if (graph) {
    const secret = env.MAIL_GRAPH_CLIENT_SECRET?.trim();
    const certificate = env.MAIL_GRAPH_CERTIFICATE?.trim();
    if (!secret === !certificate) return invalid; // exactly one
    const fields = validateGraphTransport({
      enabled: true,
      tenantId: env.MAIL_GRAPH_TENANT_ID ?? "",
      clientId: env.MAIL_GRAPH_CLIENT_ID ?? "",
      credential: secret ? "secret" : "certificate",
      from,
    });
    if (!fields.success) return invalid;
    const credential = secret
      ? validGraphSecret("secret", secret) && ({ type: "secret", secret } as const)
      : validGraphSecret("certificate", certificate!) && ({ type: "certificate", pem: normalizePem(certificate!) } as const);
    if (!credential) return invalid;
    return { ok: true, transport: { kind: "graph", tenantId: fields.data.tenantId, clientId: fields.data.clientId, credential }, from };
  }

  if (!smtpUrl) return invalid;
  try {
    const url = new URL(smtpUrl);
    if ((url.protocol !== "smtp:" && url.protocol !== "smtps:") || !url.hostname) return invalid;
  } catch {
    return invalid;
  }
  return { ok: true, transport: { kind: "url", url: smtpUrl }, from };
}

/** The environment's mail settings, or null when mail is switched off or misconfigured. */
export function parseMailConfig(env: MailEnv): MailConfig | null {
  const parsed = parseEnvMail(env);
  if (!parsed.ok) return null;
  const appOrigin = parseAppOrigin(env.AUTH_URL);
  if (!appOrigin) return null;
  return { transport: parsed.transport, from: parsed.from, appOrigin };
}

/** SMTP_URL, MAIL_FROM or a MAIL_GRAPH_* variable set: the environment decides, whatever the app stores. */
export function envMailSet(env: MailEnv): boolean {
  return !!(env.SMTP_URL?.trim() || env.MAIL_FROM?.trim()) || graphEnvSet(env);
}

/** What the read-only view shows of SMTP_URL. Never the password itself. */
export interface SmtpUrlSummary {
  host: string;
  port: number;
  /** smtps: is TLS; smtp: upgrades with STARTTLS when the server offers it. */
  security: "tls" | "starttls";
  user: string | null;
  passwordSet: boolean;
}

export function summarizeSmtpUrl(smtpUrl: string): SmtpUrlSummary | null {
  try {
    const url = new URL(smtpUrl);
    const tls = url.protocol === "smtps:";
    if (!tls && url.protocol !== "smtp:") return null;
    return {
      host: url.hostname,
      port: url.port ? Number(url.port) : tls ? 465 : 587,
      security: tls ? "tls" : "starttls",
      user: url.username ? decodeURIComponent(url.username) : null,
      passwordSet: url.password !== "",
    };
  } catch {
    return null;
  }
}

// ── The in-app form ──────────────────────────────────────────────────────────

export type SmtpSecurity = "starttls" | "tls" | "none";

export const SECURITY_LABEL: Record<SmtpSecurity, string> = {
  starttls: "STARTTLS (587)",
  tls: "TLS (465)",
  none: "Keine (nur internes Netz)",
};

/** Ports an SMTP server normally listens on (the form offers no others). */
export const SMTP_PORTS = [25, 465, 587, 2525] as const;

/** Last test mail: a MailTestResult code and an ISO time. */
type LastTest = { at: string; result: string };

/**
 * Stored in the Setting row "mailTransport". Secrets are only ever sealed. A
 * row without `transport` is an SMTP row from before Graph existed.
 */
export interface StoredSmtpTransport {
  transport: "smtp";
  enabled: boolean;
  host: string;
  port: number;
  security: SmtpSecurity;
  user: string | null;
  /** "v1.<keyId>.<iv>.<tag>.<ciphertext>", see @/lib/secret-box. */
  passwordEnc: string | null;
  from: string;
  lastTest?: LastTest;
}

export type GraphCredentialType = "secret" | "certificate";

export interface StoredGraphTransport {
  transport: "graph";
  enabled: boolean;
  tenantId: string;
  clientId: string;
  credential: GraphCredentialType;
  /** The sealed client secret or PEM (own purpose, see MAIL_GRAPH_PURPOSE). */
  secretEnc: string | null;
  from: string;
  lastTest?: LastTest;
}

export type StoredMailTransport = StoredSmtpTransport | StoredGraphTransport;

/** Binds a sealed password to this one field. */
export const MAIL_PASSWORD_PURPOSE = "zeiterfassung:setting:mailTransport:password:v1";
/** Binds a sealed Graph client secret or certificate PEM to this one field. */
export const MAIL_GRAPH_PURPOSE = "zeiterfassung:setting:mailTransport:graphSecret:v1";

const HOSTNAME = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;
const IPV6 = /^[0-9A-Fa-f:.]{2,45}$/;

const mailFields = z.object({
  enabled: z.boolean(),
  host: z
    .string()
    .trim()
    .min(1, "Bitte den Server angeben.")
    .refine((h) => HOSTNAME.test(h) || (h.includes(":") && IPV6.test(h)), "Bitte einen Servernamen oder eine IP-Adresse angeben."),
  port: z.coerce
    .number()
    .refine((p) => (SMTP_PORTS as readonly number[]).includes(p), "Erlaubt sind die Ports 25, 465, 587 und 2525."),
  security: z.enum(["starttls", "tls", "none"], "Bitte die Verschlüsselung wählen."),
  user: z
    .string()
    .trim()
    .max(255, "Der Benutzername ist zu lang.")
    .refine((u) => !/[\r\n\0]/.test(u), "Ungültiger Benutzername.")
    .transform((u) => (u === "" ? null : u)),
  from: z
    .string()
    .trim()
    .max(255, "Der Absender ist zu lang.")
    .refine(validSender, "Bitte einen Absender wie Zeiterfassung <no-reply@firma.de> angeben."),
});

export type MailFields = z.infer<typeof mailFields>;

/** Checks the admin form's fields (everything but the password). */
export function validateMailTransport(input: unknown) {
  return mailFields.safeParse(input);
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOMAIN = /^(?=.{1,253}$)([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;

// The tenant ends up in the token URL and the sender in the Graph path, so both
// are narrow: a GUID or a domain name, never anything with a slash or a dot-dot.
const graphFields = z.object({
  enabled: z.boolean(),
  tenantId: z
    .string()
    .trim()
    .refine((t) => GUID.test(t) || DOMAIN.test(t), "Bitte die Verzeichnis-ID (GUID) oder eine Domain wie firma.onmicrosoft.com angeben."),
  clientId: z.string().trim().refine((c) => GUID.test(c), "Bitte die Anwendungs-ID (GUID) angeben."),
  credential: z.enum(["secret", "certificate"], "Bitte die Anmeldeart wählen."),
  from: mailFields.shape.from,
});

export type GraphFields = z.infer<typeof graphFields>;

/** Checks the Graph part of the admin form (everything but the secret). */
export function validateGraphTransport(input: unknown) {
  return graphFields.safeParse(input);
}

const MAX_GRAPH_SECRET = 512;
const MAX_PEM = 16_000;

/** Literal "\n" (one-line environment values) and CRLF become real newlines. */
export function normalizePem(value: string): string {
  return value.trim().replace(/\\r\\n|\\n/g, "\n").replace(/\r\n/g, "\n");
}

/** Cheap shape check; ./graph-cert does the real parsing when a token is requested. */
function pemShapeOk(value: string): boolean {
  const pem = normalizePem(value);
  return (
    pem.length <= MAX_PEM &&
    /-----BEGIN (RSA )?PRIVATE KEY-----/.test(pem) &&
    /-----BEGIN CERTIFICATE-----/.test(pem) &&
    !/\0/.test(pem)
  );
}

/** The client secret or PEM rules, shared by the save, the test action and the environment. */
export function validGraphSecret(credential: GraphCredentialType, value: string): boolean {
  if (credential === "certificate") return pemShapeOk(value);
  return value.length > 0 && value.length <= MAX_GRAPH_SECRET && !/[\r\n\0]/.test(value);
}

const MAX_PASSWORD = 256;

/** The password rules, shared by the save and the test action. */
export function validPassword(password: string): boolean {
  return password.length > 0 && password.length <= MAX_PASSWORD && !/[\r\n\0]/.test(password);
}

/**
 * Whether an empty password field may fall back to the stored password. Only
 * for the same server: otherwise anyone with an admin session could point the
 * host at a server of their own and receive the stored password, which the
 * form never shows.
 */
export function mayReuseStoredPassword(
  stored: ({ transport?: "smtp"; host: string } | { transport: "graph" }) | null,
  host: string,
): boolean {
  return !!stored && stored.transport !== "graph" && stored.host.trim().toLowerCase() === host.trim().toLowerCase();
}

/**
 * Same idea for the Graph secret: it only goes back to the same tenant and
 * application, and only as the same kind of credential.
 */
export function mayReuseStoredGraphSecret(
  stored: Pick<StoredGraphTransport, "transport" | "tenantId" | "clientId" | "credential"> | { transport: "smtp" } | null,
  next: Pick<GraphFields, "tenantId" | "clientId" | "credential">,
): boolean {
  return (
    !!stored &&
    stored.transport === "graph" &&
    stored.tenantId.trim().toLowerCase() === next.tenantId.trim().toLowerCase() &&
    stored.clientId.trim().toLowerCase() === next.clientId.trim().toLowerCase() &&
    stored.credential === next.credential
  );
}

/** A stored row from the database, or null when it does not have the expected shape. */
export function parseStoredMailTransport(value: unknown): StoredMailTransport | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const last = raw.lastTest as { at?: unknown; result?: unknown } | undefined;
  const lastTest =
    last && typeof last.at === "string" && typeof last.result === "string" ? { at: last.at, result: last.result } : undefined;
  const sealed = (v: unknown) => (typeof v === "string" && v ? v : null);

  if (raw.transport === "graph") {
    const fields = graphFields.safeParse(raw);
    if (!fields.success) return null;
    return { transport: "graph", ...fields.data, secretEnc: sealed(raw.secretEnc), ...(lastTest ? { lastTest } : {}) };
  }
  if (raw.transport !== undefined && raw.transport !== "smtp") return null;
  const fields = mailFields.safeParse({ ...raw, user: raw.user ?? "" });
  if (!fields.success) return null;
  return { transport: "smtp", ...fields.data, passwordEnc: sealed(raw.passwordEnc), ...(lastTest ? { lastTest } : {}) };
}

// ── Resolution ───────────────────────────────────────────────────────────────

/** Connection settings of the app form, password in plain text (memory only). */
export interface AppSmtp {
  host: string;
  port: number;
  security: SmtpSecurity;
  user: string | null;
  password: string | null;
}

export type GraphCredential = { type: "secret"; secret: string } | { type: "certificate"; pem: string };

/** Microsoft Graph, app-only. Credential in plain text (memory only). */
export interface GraphTransport {
  kind: "graph";
  tenantId: string;
  clientId: string;
  credential: GraphCredential;
}

export type MailTransport = { kind: "url"; url: string } | ({ kind: "fields" } & AppSmtp) | GraphTransport;

export interface ActiveMail {
  transport: MailTransport;
  from: string;
  appOrigin: string;
}

/** Why mail is off although something is configured. */
export type MailProblem =
  | "env-invalid" // SMTP_URL / MAIL_FROM / MAIL_GRAPH_* set, but one is missing or malformed
  | "env-both" // SMTP_URL together with MAIL_GRAPH_*
  | "auth-url" // AUTH_URL missing or invalid: links would have no safe origin
  | "key" // the password or secret was sealed with another key
  | "password" // the stored password or secret cannot be read
  | "secret" // an enabled Graph row has no secret
  | "certificate" // the Graph certificate is expired, not yet valid or does not match its key
  | "stored-invalid"; // the stored row has an unexpected shape

export interface MailResolution {
  mode: "env" | "app" | "off";
  /** Set only when mail can be sent. */
  config: ActiveMail | null;
  problem: MailProblem | null;
  /** Origin from AUTH_URL, null when missing or invalid. */
  appOrigin: string | null;
}

/**
 * Which settings apply. The environment wins as a whole block: with SMTP_URL,
 * MAIL_FROM or a MAIL_GRAPH_* variable set the stored row is ignored, even when
 * the environment is incomplete (then mail is off). Otherwise an enabled stored
 * row whose secret can be read. AUTH_URL must be valid either way.
 */
export function resolveMailTransport(
  env: MailEnv,
  stored: unknown,
  decrypt: (sealed: string, purpose: string) => OpenResult,
): MailResolution {
  const appOrigin = parseAppOrigin(env.AUTH_URL);
  const result = (
    mode: MailResolution["mode"],
    config: ActiveMail | null,
    problem: MailProblem | null,
  ): MailResolution => ({ mode, config, problem, appOrigin });

  if (envMailSet(env)) {
    const parsed = parseEnvMail(env);
    if (!parsed.ok) return result("env", null, parsed.problem);
    if (!appOrigin) return result("env", null, "auth-url");
    return result("env", { transport: parsed.transport, from: parsed.from, appOrigin }, null);
  }

  if (stored === null || stored === undefined) return result("off", null, null);
  const row = parseStoredMailTransport(stored);
  if (!row) return result("off", null, "stored-invalid");
  if (!row.enabled) return result("off", null, null);
  if (!appOrigin) return result("app", null, "auth-url");

  if (row.transport === "graph") {
    if (!row.secretEnc) return result("app", null, "secret");
    const opened = decrypt(row.secretEnc, MAIL_GRAPH_PURPOSE);
    if (!opened.ok) return result("app", null, opened.reason === "key" ? "key" : "password");
    const credential: GraphCredential =
      row.credential === "secret" ? { type: "secret", secret: opened.value } : { type: "certificate", pem: normalizePem(opened.value) };
    const { tenantId, clientId, from } = row;
    return result("app", { transport: { kind: "graph", tenantId, clientId, credential }, from, appOrigin }, null);
  }

  let password: string | null = null;
  if (row.passwordEnc) {
    const opened = decrypt(row.passwordEnc, MAIL_PASSWORD_PURPOSE);
    if (!opened.ok) return result("app", null, opened.reason === "key" ? "key" : "password");
    password = opened.value;
  }
  const { host, port, security, user, from } = row;
  return result("app", { transport: { kind: "fields", host, port, security, user, password }, from, appOrigin }, null);
}

// ── nodemailer options for the app form ──────────────────────────────────────

/**
 * Options that connect to `ip` (already checked, see ./net-guard) while the TLS
 * certificate is verified against the typed host name. STARTTLS is required,
 * not opportunistic; "none" never upgrades. Certificates are always verified.
 */
export function appTransportOptions(smtp: AppSmtp, ip: string): SMTPTransport.Options {
  const literal = /^[0-9.]+$/.test(smtp.host) || smtp.host.includes(":");
  return {
    host: ip,
    port: smtp.port,
    secure: smtp.security === "tls",
    requireTLS: smtp.security === "starttls",
    ignoreTLS: smtp.security === "none",
    ...(smtp.user && smtp.password ? { auth: { user: smtp.user, pass: smtp.password } } : {}),
    ...(literal ? {} : { tls: { servername: smtp.host } }),
  };
}
