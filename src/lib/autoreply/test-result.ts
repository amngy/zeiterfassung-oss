// The outcome of the admin's connection test, in plain German categories (#93).
// The raw reply of the provider is never shown: it can contain the mailbox or
// the tenant. Pure, so it is unit tested.

import { AutoReplyError } from "@/lib/autoreply/types";

export type ConnectionTestResult = "ok" | "unreachable" | "timeout" | "tls" | "auth" | "permission" | "mailbox" | "failed";

export const CONNECTION_TEST_LABEL: Record<ConnectionTestResult, string> = {
  ok: "Verbindung hergestellt, das eigene Postfach konnte gelesen werden",
  unreachable: "Server nicht erreichbar",
  timeout: "Zeitüberschreitung",
  tls: "TLS-Fehler",
  auth: "Anmeldung abgelehnt (Mandant, Anwendung oder Geheimnis prüfen)",
  permission: "Keine Berechtigung für das Postfach (MailboxSettings.ReadWrite, Bereich der Anwendung, bzw. domänenweite Delegation prüfen)",
  mailbox: "Postfach nicht gefunden",
  failed: "Test fehlgeschlagen",
};

const UNREACHABLE = new Set(["ECONNREFUSED", "ENOTFOUND", "EHOSTUNREACH", "ENETUNREACH", "ECONNRESET", "EDNS", "EAI_AGAIN", "ENETWORK"]);
const TLS_CODE = /^(ERR_SSL|ERR_TLS|CERT_|UNABLE_TO_|DEPTH_ZERO|SELF_SIGNED|HOSTNAME_MISMATCH|ERR_OSSL)/;
const MAILBOX_CODES = new Set(["ErrorInvalidUser", "MailboxNotEnabledForRESTAPI", "ResourceNotFound", "ErrorNonExistentMailbox", "NOT_FOUND"]);
const PERMISSION_CODES = new Set(["Authorization_RequestDenied", "ErrorAccessDenied", "AccessDenied", "PERMISSION_DENIED", "unauthorized_client", "ErrorInsufficientPermissionsToSync"]);

/** Category of a failed provider call, from stage, status and code only. */
export function classifyConnectionError(e: unknown): ConnectionTestResult {
  if (!(e instanceof AutoReplyError)) return "failed";
  if (e.status === null) {
    if (e.code === "invalid_certificate" || e.code === "invalid_key") return "auth";
    if (e.code === "ETIMEDOUT" || /TIMEOUT/.test(e.code)) return "timeout";
    if (TLS_CODE.test(e.code)) return "tls";
    return UNREACHABLE.has(e.code) || e.code.startsWith("E") ? "unreachable" : "failed";
  }
  if (e.stage === "token") return e.code === "unauthorized_client" ? "permission" : "auth";
  if (PERMISSION_CODES.has(e.code) || e.status === 403) return "permission";
  if (MAILBOX_CODES.has(e.code) || e.status === 404) return "mailbox";
  if (e.status === 401) return "permission";
  return "failed";
}
