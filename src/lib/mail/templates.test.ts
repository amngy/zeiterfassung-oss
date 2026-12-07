import { describe, expect, it } from "vitest";
import {
  absenceDecisionMail,
  correctionDecisionMail,
  inviteMail,
  leaveNoticeMail,
  lifetimeLabel,
  mailSettingsChangedMail,
  passwordResetMail,
  testMail,
} from "./templates";

const app = "Zeiterfassung";
const all = (m: { subject: string; text: string }) => `${m.subject}\n${m.text}`;

describe("lifetimeLabel", () => {
  it("reads minutes, hours and days", () => {
    expect(lifetimeLabel(60 * 60_000)).toBe("60 Minuten");
    expect(lifetimeLabel(3 * 3_600_000)).toBe("3 Stunden");
    expect(lifetimeLabel(7 * 86_400_000)).toBe("7 Tage");
    expect(lifetimeLabel(86_400_000)).toBe("1 Tag");
  });
});

describe("password mails", () => {
  it("reset mail carries the link and lifetime", () => {
    const m = passwordResetMail({ appName: app, name: "Anna", link: "https://x.de/passwort-setzen/t", validFor: "60 Minuten" });
    expect(m.text).toContain("https://x.de/passwort-setzen/t");
    expect(m.text).toContain("60 Minuten");
    expect(m.text).toContain("Hallo Anna");
  });

  it("invitation names the login address", () => {
    const m = inviteMail({ appName: app, name: "Ben", email: "ben@firma.de", link: "https://x.de/passwort-setzen/t", validFor: "7 Tage" });
    expect(m.text).toContain("ben@firma.de");
    expect(m.text).toContain("7 Tage");
  });
});

describe("decision mails", () => {
  it("absence: approved names period and days, rejected has no day count", () => {
    const base = { appName: app, name: "Anna", typeLabel: "Urlaub", period: "Mo, 03.08.2026 bis Fr, 07.08.2026", days: "5", link: "https://x.de/abwesenheit" };
    const yes = absenceDecisionMail({ ...base, approved: true });
    expect(yes.subject).toContain("genehmigt");
    expect(yes.text).toContain("Arbeitstage: 5");
    const no = absenceDecisionMail({ ...base, approved: false });
    expect(no.subject).toContain("abgelehnt");
    expect(no.text).not.toContain("Arbeitstage");
  });

  it("correction: includes the decision note when there is one", () => {
    const base = { appName: app, name: "Anna", approved: false, summary: "Mo, 03.08.2026, 08:00 bis 16:30 Uhr (Arbeit)", link: "https://x.de/zeiten" };
    expect(correctionDecisionMail({ ...base, decisionNote: "Beleg fehlt" }).text).toContain("Anmerkung der Verwaltung: Beleg fehlt");
    expect(correctionDecisionMail({ ...base, decisionNote: null }).text).not.toContain("Anmerkung");
  });

  it("leave notice mentions the attachment and year", () => {
    const m = leaveNoticeMail({ appName: app, name: "Anna", year: 2026 });
    expect(m.subject).toContain("2026");
    expect(m.text).toContain("Anhang");
  });
});

describe("wording rules", () => {
  it("uses no em dashes and never mentions sickness", () => {
    const mails = [
      passwordResetMail({ appName: app, name: "A", link: "l", validFor: "v" }),
      inviteMail({ appName: app, name: "A", email: "a@b.de", link: "l", validFor: "v" }),
      absenceDecisionMail({ appName: app, name: "A", approved: true, typeLabel: "Urlaub", period: "p", days: "1", link: "l" }),
      correctionDecisionMail({ appName: app, name: "A", approved: true, summary: "s", decisionNote: "n", link: "l" }),
      leaveNoticeMail({ appName: app, name: "A", year: 2026 }),
      testMail({ appName: app, name: "A" }),
      mailSettingsChangedMail({ appName: app, name: "A", actorName: "B", link: "l" }),
    ];
    for (const m of mails) {
      expect(all(m)).not.toContain("—");
      expect(all(m).toLowerCase()).not.toMatch(/krank|au-|attest/);
    }
  });
});

describe("mail settings notice", () => {
  it("names who changed it and links to the settings, without any server detail", () => {
    const m = mailSettingsChangedMail({
      appName: app,
      name: "Anna",
      actorName: "Bernd Beispiel",
      link: "https://x.de/admin/e-mail",
    });
    expect(m.text).toContain("von Bernd Beispiel geändert");
    expect(m.text).toContain("https://x.de/admin/e-mail");
    expect(m.subject).toContain("E-Mail-Einstellungen");
  });
});
