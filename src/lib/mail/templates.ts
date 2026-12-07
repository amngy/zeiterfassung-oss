// Text of every e-mail the app sends. Pure (no database, no environment) so
// the wording is unit tested. Plain text, German, formal address. Links are
// absolute and built by the caller from the request origin.
//
// NEVER put sick-leave details into a mail: for absences of type SICK /
// CHILD_SICK and the sick-related kinds the notification layer sends
// `noDetailMail` (see @/lib/notify/catalogue), and none of the specific
// templates has a field for a diagnosis, a note or a type that could carry one.

export interface MailText {
  subject: string;
  text: string;
}

function closing(appName: string): string {
  return `Mit freundlichen Grüßen\n${appName}\n\nDiese Nachricht wurde automatisch versendet. Bitte nicht darauf antworten.`;
}

/** "in 60 Minuten" / "in 7 Tagen". */
export function lifetimeLabel(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes >= 24 * 60 && minutes % (24 * 60) === 0) {
    const days = minutes / (24 * 60);
    return days === 1 ? "1 Tag" : `${days} Tage`;
  }
  if (minutes >= 120 && minutes % 60 === 0) return `${minutes / 60} Stunden`;
  return minutes === 1 ? "1 Minute" : `${minutes} Minuten`;
}

export function passwordResetMail(args: {
  appName: string;
  name: string;
  link: string;
  validFor: string;
}): MailText {
  return {
    subject: `${args.appName}: Passwort zurücksetzen`,
    text: [
      `Hallo ${args.name},`,
      "",
      "für Ihr Konto wurde ein neues Passwort angefordert. Über diesen Link können Sie es festlegen:",
      "",
      args.link,
      "",
      `Der Link ist ${args.validFor} gültig und kann nur einmal verwendet werden.`,
      "Haben Sie kein neues Passwort angefordert, können Sie diese Nachricht ignorieren. Ihr bisheriges Passwort bleibt dann unverändert.",
      "",
      closing(args.appName),
    ].join("\n"),
  };
}

export function inviteMail(args: {
  appName: string;
  name: string;
  email: string;
  link: string;
  validFor: string;
}): MailText {
  return {
    subject: `${args.appName}: Einladung`,
    text: [
      `Hallo ${args.name},`,
      "",
      `für Sie wurde ein Konto in der ${args.appName} angelegt. Ihre Anmeldung erfolgt mit der E-Mail-Adresse ${args.email}. Über diesen Link legen Sie Ihr Passwort fest:`,
      "",
      args.link,
      "",
      `Der Link ist ${args.validFor} gültig und kann nur einmal verwendet werden.`,
      "",
      closing(args.appName),
    ].join("\n"),
  };
}

export function absenceDecisionMail(args: {
  appName: string;
  name: string;
  approved: boolean;
  /** "Urlaub" etc., never a sick-leave type. */
  typeLabel: string;
  /** "Mo, 03.08.2026 bis Fr, 07.08.2026" or a single day. */
  period: string;
  /** "5" / "2,5"; null for hour-based absences. */
  days: string | null;
  link: string;
}): MailText {
  const verdict = args.approved ? "genehmigt" : "abgelehnt";
  return {
    subject: `${args.appName}: Antrag ${verdict}`,
    text: [
      `Hallo ${args.name},`,
      "",
      `Ihr Antrag (${args.typeLabel}) wurde ${verdict}.`,
      "",
      `Zeitraum: ${args.period}`,
      ...(args.approved && args.days ? [`Arbeitstage: ${args.days}`] : []),
      "",
      `Details finden Sie unter ${args.link}`,
      "",
      closing(args.appName),
    ].join("\n"),
  };
}

export function correctionDecisionMail(args: {
  appName: string;
  name: string;
  approved: boolean;
  /** "Mo, 03.08.2026, 08:00 bis 16:30 Uhr (Arbeit)". */
  summary: string;
  decisionNote: string | null;
  link: string;
}): MailText {
  const verdict = args.approved ? "genehmigt" : "abgelehnt";
  return {
    subject: `${args.appName}: Korrekturantrag ${verdict}`,
    text: [
      `Hallo ${args.name},`,
      "",
      `Ihr Korrekturantrag wurde ${verdict}.`,
      "",
      `Antrag: ${args.summary}`,
      ...(args.decisionNote ? [`Anmerkung der Verwaltung: ${args.decisionNote}`] : []),
      "",
      `Details finden Sie unter ${args.link}`,
      "",
      closing(args.appName),
    ].join("\n"),
  };
}

export function leaveNoticeMail(args: { appName: string; name: string; year: number }): MailText {
  return {
    subject: `${args.appName}: Hinweis auf Ihren Resturlaub ${args.year}`,
    text: [
      `Hallo ${args.name},`,
      "",
      `im Anhang finden Sie den Hinweis auf Ihren Resturlaub ${args.year} als PDF. Bitte lesen Sie ihn und planen Sie Ihren Urlaub rechtzeitig.`,
      "",
      closing(args.appName),
    ].join("\n"),
  };
}

/** A notification without its own template: title, optional line, link. */
export function genericNotificationMail(args: {
  appName: string;
  name: string;
  title: string;
  body: string | null;
  link: string;
}): MailText {
  return {
    subject: `${args.appName}: ${args.title}`,
    text: [
      `Hallo ${args.name},`,
      "",
      args.title,
      ...(args.body ? [args.body] : []),
      "",
      `Details finden Sie unter ${args.link}`,
      "",
      closing(args.appName),
    ].join("\n"),
  };
}

/** For anything sick-related: says only that there is a message, never what about. */
export function noDetailMail(args: { appName: string; name: string; link: string }): MailText {
  return {
    subject: `${args.appName}: Neue Meldung`,
    text: [
      `Hallo ${args.name},`,
      "",
      `Neue Meldung in der ${args.appName}.`,
      "",
      `Sie finden sie unter ${args.link}`,
      "",
      closing(args.appName),
    ].join("\n"),
  };
}

/** The daily digest: what has not been mailed yet, one line per item. */
export function digestMail(args: {
  appName: string;
  name: string;
  items: { title: string; body?: string }[];
  link: string;
}): MailText {
  const n = args.items.length;
  return {
    subject: `${args.appName}: ${n === 1 ? "Eine neue Meldung" : `${n} neue Meldungen`}`,
    text: [
      `Hallo ${args.name},`,
      "",
      n === 1 ? "es gibt eine neue Meldung:" : `es gibt ${n} neue Meldungen:`,
      "",
      ...args.items.map((i) => `- ${i.title}${i.body ? `: ${i.body}` : ""}`),
      "",
      `Alle Meldungen finden Sie unter ${args.link}`,
      "",
      closing(args.appName),
    ].join("\n"),
  };
}

export function testMail(args: { appName: string; name: string }): MailText {
  return {
    subject: `${args.appName}: Testmail`,
    text: [
      `Hallo ${args.name},`,
      "",
      "diese Testmail bestätigt, dass der E-Mail-Versand der Zeiterfassung funktioniert.",
      "",
      closing(args.appName),
    ].join("\n"),
  };
}

/** To the other administrators when the mail settings were changed. Never names a password or server. */
export function mailSettingsChangedMail(args: {
  appName: string;
  name: string;
  actorName: string;
  link: string;
}): MailText {
  return {
    subject: `${args.appName}: E-Mail-Einstellungen geändert`,
    text: [
      `Hallo ${args.name},`,
      "",
      `Die E-Mail-Einstellungen wurden von ${args.actorName} geändert. Alle weiteren Nachrichten (Passwort zurücksetzen, Einladungen, Benachrichtigungen) werden über die neuen Einstellungen versendet.`,
      "",
      `Sind Sie damit nicht einverstanden oder wissen Sie nichts davon, prüfen Sie bitte die Einstellungen und das Protokoll: ${args.link}`,
      "",
      closing(args.appName),
    ].join("\n"),
  };
}
