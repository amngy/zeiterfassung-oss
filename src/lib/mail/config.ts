// Mail configuration. Pure: no I/O, so it is unit tested. Mail is optional:
// with nothing configured the app behaves exactly as it did before mail
// existed. See ./runtime for the part that reads the database.
//
// Two sources, never mixed:
//  - environment: SMTP_URL or MAIL_FROM set. The whole block comes from the
//    environment, also when it is invalid (then mail is off); the stored row
//    is not looked at.
//  - app: the admin form (Einstellungen → E-Mail), stored in the database with
//    the password encrypted.

import type SMTPTransport from "nodemailer/lib/smtp-transport";
import { z } from "zod";
import type { OpenResult } from "@/lib/secret-box";

export interface MailConfig {
  /** nodemailer connection URL: smtp://user:pass@host:587 or smtps://… */
  smtpUrl: string;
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

/** The environment's mail settings, or null when mail is switched off or misconfigured. */
export function parseMailConfig(env: MailEnv): MailConfig | null {
  const smtpUrl = env.SMTP_URL?.trim();
  const from = env.MAIL_FROM?.trim();
  if (!smtpUrl || !from) return null;
  try {
    const url = new URL(smtpUrl);
    if ((url.protocol !== "smtp:" && url.protocol !== "smtps:") || !url.hostname) return null;
  } catch {
    return null;
  }
  if (!validSender(from)) return null;
  const appOrigin = parseAppOrigin(env.AUTH_URL);
  if (!appOrigin) return null;
  return { smtpUrl, from, appOrigin };
}

/** SMTP_URL or MAIL_FROM set: the environment decides, whatever the app stores. */
export function envMailSet(env: MailEnv): boolean {
  return !!(env.SMTP_URL?.trim() || env.MAIL_FROM?.trim());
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

/** Stored in the Setting row "mailTransport". The password is only ever sealed. */
export interface StoredMailTransport {
  enabled: boolean;
  host: string;
  port: number;
  security: SmtpSecurity;
  user: string | null;
  /** "v1.<keyId>.<iv>.<tag>.<ciphertext>", see @/lib/secret-box. */
  passwordEnc: string | null;
  from: string;
  /** Outcome of the last test mail: a MailTestResult code and an ISO time. */
  lastTest?: { at: string; result: string };
}

/** Binds a sealed password to this one field. */
export const MAIL_PASSWORD_PURPOSE = "zeiterfassung:setting:mailTransport:password:v1";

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
export function mayReuseStoredPassword(stored: Pick<StoredMailTransport, "host"> | null, host: string): boolean {
  return !!stored && stored.host.trim().toLowerCase() === host.trim().toLowerCase();
}

/** A stored row from the database, or null when it does not have the expected shape. */
export function parseStoredMailTransport(value: unknown): StoredMailTransport | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const fields = mailFields.safeParse({ ...raw, user: raw.user ?? "" });
  if (!fields.success) return null;
  const passwordEnc = typeof raw.passwordEnc === "string" && raw.passwordEnc ? raw.passwordEnc : null;
  const last = raw.lastTest as { at?: unknown; result?: unknown } | undefined;
  const lastTest =
    last && typeof last.at === "string" && typeof last.result === "string" ? { at: last.at, result: last.result } : undefined;
  return { ...fields.data, passwordEnc, ...(lastTest ? { lastTest } : {}) };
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

export type MailTransport = { kind: "url"; url: string } | ({ kind: "fields" } & AppSmtp);

export interface ActiveMail {
  transport: MailTransport;
  from: string;
  appOrigin: string;
}

/** Why mail is off although something is configured. */
export type MailProblem =
  | "env-invalid" // SMTP_URL / MAIL_FROM set, but one is missing or malformed
  | "auth-url" // AUTH_URL missing or invalid: links would have no safe origin
  | "key" // the password was sealed with another key
  | "password" // the stored password cannot be read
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
 * Which settings apply. The environment wins as a whole block: with SMTP_URL or
 * MAIL_FROM set the stored row is ignored, even when the environment is
 * incomplete (then mail is off). Otherwise an enabled stored row whose password
 * can be read. AUTH_URL must be valid either way.
 */
export function resolveMailTransport(
  env: MailEnv,
  stored: unknown,
  decrypt: (sealed: string) => OpenResult,
): MailResolution {
  const appOrigin = parseAppOrigin(env.AUTH_URL);
  const result = (
    mode: MailResolution["mode"],
    config: ActiveMail | null,
    problem: MailProblem | null,
  ): MailResolution => ({ mode, config, problem, appOrigin });

  if (envMailSet(env)) {
    const parsed = parseMailConfig(env);
    if (parsed) return result("env", { transport: { kind: "url", url: parsed.smtpUrl }, from: parsed.from, appOrigin: parsed.appOrigin }, null);
    const envValid = parseMailConfig({ ...env, AUTH_URL: "http://localhost" }) !== null;
    return result("env", null, envValid ? "auth-url" : "env-invalid");
  }

  if (stored === null || stored === undefined) return result("off", null, null);
  const row = parseStoredMailTransport(stored);
  if (!row) return result("off", null, "stored-invalid");
  if (!row.enabled) return result("off", null, null);
  if (!appOrigin) return result("app", null, "auth-url");

  let password: string | null = null;
  if (row.passwordEnc) {
    const opened = decrypt(row.passwordEnc);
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
