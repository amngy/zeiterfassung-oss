// Mail configuration, read from the environment. Pure: no I/O, so it is unit
// tested. Mail is optional: with SMTP_URL or MAIL_FROM unset (or malformed) the
// app behaves exactly as it did before mail existed.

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
function validSender(value: string): boolean {
  const address = /<([^<>]+)>\s*$/.exec(value)?.[1] ?? value;
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address.trim()) && !/[\r\n]/.test(value);
}

function parseAppOrigin(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** The mail settings, or null when mail is switched off or misconfigured. */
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

/** The mail settings of this process, or null when mail is disabled. */
export function mailConfig(): MailConfig | null {
  return parseMailConfig(process.env);
}

/** Origin for links in mails; only call when mail is enabled. */
export function mailLinkOrigin(): string {
  const config = mailConfig();
  if (!config) throw new Error("mail is not configured");
  return config.appOrigin;
}

export function mailEnabled(): boolean {
  return mailConfig() !== null;
}
