// German labels of the out-of-office admin page (#93). Plain data, no I/O, so
// both the server page and the client forms can import it.

import type { AutoReplyProblem } from "@/lib/autoreply/config";
import type { PolicyMode, ReplyLanguage } from "@/lib/autoreply/policy";
import type { ExternalAudience } from "@/lib/autoreply/types";
import type { StateKind } from "@/lib/autoreply/reconcile";

export const MODE_LABEL: Record<PolicyMode, string> = {
  optIn: "Mitarbeitende schalten es selbst ein",
  optOut: "Für alle an, abschaltbar",
};

export const LANGUAGE_LABEL: Record<ReplyLanguage, string> = {
  de: "Deutsch",
  en: "Englisch",
  both: "Deutsch und Englisch",
};

export const AUDIENCE_LABEL: Record<ExternalAudience, string> = {
  none: "Nur intern",
  contactsOnly: "Nur Kontakte",
  all: "Alle",
};

/** Absence kinds that always get the neutral text (the backend names no kind except vacation). */
export const PROTECTED_KINDS = ["SICK", "CHILD_SICK", "MATERNITY_PROTECTION", "PARENTAL_LEAVE", "CARE_LEAVE"] as const;

/** Why the reply is off although a provider is configured. */
export const PROBLEM_TEXT: Record<AutoReplyProblem, string> = {
  "env-invalid":
    "Eine AUTOREPLY_*-Variable fehlt oder ist ungültig. Solange das so ist, ist die Abwesenheitsnotiz aus. Die Einstellungen aus der Anwendung werden dann nicht verwendet.",
  "fake-forbidden": "Der Testanbieter ist ohne AUTOREPLY_FAKE=1 nicht erlaubt. Die Abwesenheitsnotiz ist aus.",
  key: "Das gespeicherte Geheimnis kann mit dem aktuellen Schlüssel nicht gelesen werden. Bitte neu eingeben. Die Abwesenheitsnotiz ist bis dahin aus.",
  secret: "Für die Verbindung ist kein Geheimnis gespeichert. Bitte eingeben. Die Abwesenheitsnotiz ist bis dahin aus.",
  unreadable: "Das gespeicherte Geheimnis kann nicht gelesen werden. Bitte neu eingeben. Die Abwesenheitsnotiz ist bis dahin aus.",
  "stored-invalid": "Die gespeicherten Einstellungen sind unvollständig. Bitte erneut speichern.",
};

/** The state of one employee's mailbox, in words. */
export const STATE_LABEL: Record<StateKind | "NONE", string> = {
  SCHEDULED: "geplant",
  ACTIVE: "aktiv",
  MANUAL: "manuell",
  CLEARED: "–",
  ERROR: "Fehler",
  NONE: "–",
};

/** Environment variables that set the connection (names only are ever shown). */
export const ENV_NAMES = [
  "AUTOREPLY_PROVIDER",
  "AUTOREPLY_GRAPH_TENANT_ID",
  "AUTOREPLY_GRAPH_CLIENT_ID",
  "AUTOREPLY_GRAPH_CLIENT_SECRET",
  "AUTOREPLY_GRAPH_CERTIFICATE",
  "AUTOREPLY_GOOGLE_SERVICE_ACCOUNT",
  "AUTOREPLY_FAKE",
] as const;

/** The README section the cron warning points to. */
export const README_CRON = "README.md, Abschnitt „Notifications: schedule (optional)“";
