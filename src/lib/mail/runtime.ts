import {
  envMailSet,
  resolveMailTransport,
  type ActiveMail,
  type MailResolution,
} from "@/lib/mail/config";
import { parseGraphCertificate } from "@/lib/mail/graph-cert";
import { openMailSecret, readRawMailTransport } from "@/lib/mail/store";

// The mail settings of this process. The environment is read on every call; the
// database row only in app mode and at most every 30 seconds per instance. A
// save clears the cache of the instance that handled it; other instances pick
// the change up within 30 seconds.

const TTL_MS = 30_000;

let cached: { at: number; value: MailResolution } | null = null;

async function load(): Promise<MailResolution> {
  // Environment mode never touches the database: the stored row is not a fallback.
  const stored = envMailSet(process.env) ? null : await readRawMailTransport();
  return withUsableCertificate(resolveMailTransport(process.env, stored, openMailSecret));
}

/**
 * A Graph certificate that cannot sign (expired, key does not match) switches
 * mail off, so pages do not offer "Passwort vergessen" or invitations that
 * would never arrive. Checked here because ./config stays free of node:crypto.
 */
function withUsableCertificate(resolution: MailResolution): MailResolution {
  const t = resolution.config?.transport;
  if (t?.kind !== "graph" || t.credential.type !== "certificate") return resolution;
  if (parseGraphCertificate(t.credential.pem).ok) return resolution;
  return { ...resolution, config: null, problem: "certificate" };
}

export async function getMailResolution(): Promise<MailResolution> {
  if (envMailSet(process.env)) return load();
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  const value = await load();
  cached = { at: Date.now(), value };
  return value;
}

/** Forget the cached row, after a save. */
export function clearMailConfigCache(): void {
  cached = null;
}

/** The settings mail is sent with, or null when mail is off. */
export async function getMailConfig(): Promise<ActiveMail | null> {
  return (await getMailResolution()).config;
}

export async function mailEnabled(): Promise<boolean> {
  return (await getMailConfig()) !== null;
}

/** Origin for links in mails; only call when mail is enabled. */
export async function mailLinkOrigin(): Promise<string> {
  const config = await getMailConfig();
  if (!config) throw new Error("mail is not configured");
  return config.appOrigin;
}
