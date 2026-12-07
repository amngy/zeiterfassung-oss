// Outcome of a test mail, in plain German categories. The raw server reply is
// never shown: it can contain addresses, and showing it would turn the button
// into a network probe. Pure, so it is unit tested.

export type MailTestResult =
  | "sent"
  | "unreachable"
  | "timeout"
  | "tls"
  | "auth"
  | "sender"
  | "recipient"
  | "blocked"
  | "insecure"
  | "failed";

export const MAIL_TEST_LABEL: Record<MailTestResult, string> = {
  sent: "Gesendet",
  unreachable: "Server nicht erreichbar",
  timeout: "Zeitüberschreitung",
  tls: "TLS-Fehler",
  auth: "Anmeldung abgelehnt",
  sender: "Absender abgelehnt",
  recipient: "Empfänger abgelehnt",
  blocked: "Serveradresse nicht erlaubt",
  insecure: "Verschlüsselung erforderlich",
  failed: "Senden fehlgeschlagen",
};

export function isMailTestResult(value: string): value is MailTestResult {
  return value in MAIL_TEST_LABEL;
}

const UNREACHABLE = new Set(["ECONNREFUSED", "ENOTFOUND", "EHOSTUNREACH", "ENETUNREACH", "ECONNRESET", "EDNS", "EAI_AGAIN"]);
const TIMEOUT = new Set(["ETIMEDOUT", "ETIMEOUT", "ESOCKETTIMEDOUT"]);

/** Category of a nodemailer error, from its code (and command) only. */
export function classifyMailError(error: unknown): MailTestResult {
  const err = (error ?? {}) as { code?: unknown; command?: unknown; message?: unknown };
  const code = typeof err.code === "string" ? err.code : "";
  if (TIMEOUT.has(code)) return "timeout";
  if (UNREACHABLE.has(code)) return "unreachable";
  if (code === "EAUTH") return "auth";
  if (code === "EENVELOPE") return err.command === "MAIL FROM" ? "sender" : "recipient";
  if (
    /^(ERR_SSL|ERR_TLS|CERT_|UNABLE_TO_|DEPTH_ZERO|SELF_SIGNED|HOSTNAME_MISMATCH|ERR_OSSL)/.test(code) ||
    // nodemailer wraps TLS failures in ESOCKET; its message names TLS or the certificate.
    (code === "ESOCKET" && /ssl|tls|cert|handshake|wrong version/i.test(String(err.message ?? ""))) ||
    (code === "EPROTOCOL" && /starttls|tls/i.test(String(err.message ?? "")))
  ) {
    return "tls";
  }
  if (code === "ESOCKET") return "unreachable";
  if (err.command === "MAIL FROM") return "sender";
  return "failed";
}

// ── Rate limit: 5 tests per 10 minutes per admin, in memory ──────────────────
// One instance is the normal setup; on several, the worst case is a few more tests.

export const TEST_LIMIT = 5;
export const TEST_WINDOW_MS = 10 * 60_000;

const attempts = new Map<string, number[]>();

/** Counts a test for `adminId`; false when the limit is reached. */
export function allowMailTest(adminId: string, now = Date.now()): boolean {
  const recent = (attempts.get(adminId) ?? []).filter((t) => now - t < TEST_WINDOW_MS);
  if (recent.length >= TEST_LIMIT) {
    attempts.set(adminId, recent);
    return false;
  }
  recent.push(now);
  attempts.set(adminId, recent);
  return true;
}
