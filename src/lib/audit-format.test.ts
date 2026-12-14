import { describe, expect, it } from "vitest";
import {
  describeAction,
  summarizeDetail,
  toAuditRowView,
  type AuditRowInput,
} from "./audit-format";

describe("describeAction", () => {
  it("maps known actions to a German label + category", () => {
    expect(describeAction("user.deactivate")).toEqual({
      label: "Konto deaktiviert",
      category: "konto",
    });
    expect(describeAction("absence.approve").category).toBe("abwesenheit");
    // Leave-related user actions are grouped under Abwesenheiten, not Konten.
    expect(describeAction("user.entitlement.update").category).toBe("abwesenheit");
  });

  it("labels the calendar feed and API token actions", () => {
    expect(describeAction("token.calendar.rotate").label).toBe("Kalender-Abo erneuert");
    expect(describeAction("token.api.create").label).toBe("API-Token erstellt");
    expect(describeAction("settings.calendarFeed").category).toBe("einstellung");
    expect(
      summarizeDetail("settings.calendarFeed", null, { teamForEmployees: true, labelVacation: false }).text,
    ).toBe("Team-Kalender für Mitarbeitende: Ja · Urlaub benennen: Nein");
    expect(summarizeDetail("token.api.revoke", { label: "Intranet" }, null).text).toBe("Intranet");
    expect(summarizeDetail("token.api.create", null, { label: "Intranet" }).text).toBe("Intranet");
  });

  it("falls back gracefully for unknown keys", () => {
    expect(describeAction("settings.future")).toEqual({
      label: "Settings · Future",
      category: "einstellung",
    });
    expect(describeAction("mystery.action")).toEqual({
      label: "Mystery · Action",
      category: "system",
    });
  });
});

describe("summarizeDetail", () => {
  it("renders a time entry as a readable span", () => {
    const snap = {
      type: "WORK",
      start: "2026-06-15T06:00:00.000Z", // 08:00 Berlin (CEST)
      end: "2026-06-15T15:00:00.000Z", // 17:00 Berlin
    };
    expect(summarizeDetail("timeentry.create", null, snap)).toEqual({
      to: "Arbeit 15.06.2026 08:00–17:00",
    });
    expect(summarizeDetail("timeentry.correct", snap, { ...snap, end: null })).toEqual({
      from: "Arbeit 15.06.2026 08:00–17:00",
      to: "Arbeit 15.06.2026 08:00–offen",
    });
  });

  it("summarizes the bulk no-break confirmation and its undo", () => {
    expect(describeAction("timeentry.bulk_no_break")).toEqual({
      label: "Keine Pause bestätigt (Sammelaktion)",
      category: "zeit",
    });
    expect(
      summarizeDetail("timeentry.bulk_no_break", null, {
        fromKey: "2026-11-02",
        toKey: "2026-11-27",
        shifts: 3,
        minutes: 90,
      }),
    ).toEqual({ text: "02.11.2026–27.11.2026 · 3 Schichten · 90 Min. Pausenabzug entfallen" });
    expect(
      summarizeDetail("timeentry.bulk_no_break_revert", null, { reverted: 4, skipped: 2 }),
    ).toEqual({ text: "4 Einträge zurückgenommen · 2 bereits geändert, übersprungen" });
  });

  it("summarizes absences with range, days and note status", () => {
    expect(
      summarizeDetail("absence.vacation.request", null, {
        from: "2026-06-15",
        to: "2026-06-19",
        days: 5,
      }),
    ).toEqual({ text: "15.06.2026–19.06.2026 · 5 Tage" });

    expect(
      summarizeDetail("absence.sick.record", null, {
        from: "2026-06-15",
        to: "2026-06-15",
        days: 1,
        sickNoteOnFile: false,
      }),
    ).toEqual({ text: "15.06.2026 · 1 Tag · ohne AU" });

    expect(
      summarizeDetail(
        "absence.approve",
        { status: "PENDING", days: 5 },
        { status: "APPROVED", days: 5 },
      ),
    ).toEqual({ from: "beantragt", to: "genehmigt" });

    expect(
      summarizeDetail("absence.creditback", { days: 5 }, { days: 3, credit: 2 }),
    ).toEqual({ from: "5 Tage", to: "3 Tage" });
  });

  it("diffs only the fields that actually changed on a user update", () => {
    const before = {
      name: "Anna",
      email: "anna@firma.de",
      role: "EMPLOYEE",
      bundesland: "NW",
      isMinijob: false,
      exemptFromTimeRecording: false,
    };
    expect(
      summarizeDetail("user.update", before, { ...before, role: "ADMIN" }),
    ).toEqual({ text: "Rolle: Mitarbeiter:in → Administrator:in" });
  });

  it("describes new accounts, schedules and holidays", () => {
    expect(
      summarizeDetail("user.create", null, {
        name: "Max Muster",
        email: "max@firma.de",
        role: "EMPLOYEE",
        bundesland: "NW",
        weeklyHours: 40,
      }),
    ).toEqual({ text: "Max Muster · max@firma.de · Mitarbeiter:in · 40 h/Woche" });

    expect(
      summarizeDetail("user.schedule.add", null, {
        effectiveFrom: "2026-07-01",
        hours: { mon: 8, tue: 8, wed: 8, thu: 8, fri: 8, sat: 0, sun: 0 },
        weekly: 40,
      }),
    ).toEqual({ text: "ab 01.07.2026 · 40 h/Woche (Mo 8 · Di 8 · Mi 8 · Do 8 · Fr 8)" });

    expect(
      summarizeDetail("holiday.gifted.add", null, {
        dayKey: "2026-06-16",
        name: "Betriebsausflug",
        fraction: "FULL",
        recurringAnnually: false,
      }),
    ).toEqual({ text: "16.06.2026 · Betriebsausflug · ganzer Tag" });

    // Bundesland code is localized and "Feiertag(e)" is pluralized correctly.
    expect(
      summarizeDetail("holiday.seed", null, { region: "NW", year: 2026, created: 11 }),
    ).toEqual({ text: "Nordrhein-Westfalen 2026 · 11 Feiertage" });
    expect(
      summarizeDetail("holiday.seed", null, { region: "BY", year: 2026, created: 1 }),
    ).toEqual({ text: "Bayern 2026 · 1 Feiertag" });
  });

  it("uses singular/plural for half-day vacation requests", () => {
    const range = { from: "2026-06-15", to: "2026-06-19", days: 4.5 };
    expect(
      summarizeDetail("absence.vacation.request", null, { ...range, halfDayStart: true, halfDayEnd: false }),
    ).toEqual({ text: "15.06.2026–19.06.2026 · 4,5 Tage · mit halbem Tag" });
    expect(
      summarizeDetail("absence.vacation.request", null, { ...range, halfDayStart: true, halfDayEnd: true }),
    ).toEqual({ text: "15.06.2026–19.06.2026 · 4,5 Tage · mit halben Tagen" });
  });

  it("flips activation state", () => {
    expect(
      summarizeDetail("user.deactivate", { active: true }, { active: false }),
    ).toEqual({ from: "aktiv", to: "inaktiv" });
  });

  it("returns nothing to show for payload-free actions", () => {
    expect(summarizeDetail("user.password.reset", null, null)).toEqual({});
    expect(summarizeDetail("correction.approve", null, null)).toEqual({});
  });

  it("marks a no-break shift and a decision the only admin made on their own request", () => {
    expect(
      summarizeDetail("timeentry.correct", null, {
        type: "WORK",
        start: "2026-06-16T06:00:00.000Z",
        end: "2026-06-16T12:00:00.000Z",
        noBreak: true,
      }),
    ).toEqual({ from: undefined, to: "Arbeit 16.06.2026 08:00–14:00 · ohne Pause" });
    expect(
      summarizeDetail("absence.approve", { status: "PENDING" }, { status: "APPROVED", selfDecided: true }),
    ).toEqual({ from: "beantragt", to: "genehmigt (eigener Antrag, keine zweite Verwaltung)" });
    expect(summarizeDetail("correction.approve", null, { selfDecided: true }).text).toContain("eigener Antrag");
  });

  it("describes leave bookings, notices and the year-end close", () => {
    expect(summarizeDetail("leave.book", null, { year: 2026, kind: "BONUS", days: 2 })).toEqual({
      text: "2026 · Zusätzliche Tage · +2 Tage",
    });
    expect(summarizeDetail("leave.reverse", { kind: "PAYOUT", days: -1.5 }, null)).toEqual({
      from: "Abgeltung (Auszahlung) · −1,5 Tage",
      to: "storniert",
    });
    expect(summarizeDetail("leave.reminder", null, { year: 2026, days: 12 })).toEqual({
      text: "für 2026 · 12 Tage offen",
    });
    expect(
      summarizeDetail(
        "vacation.rollover",
        { year: 2026 },
        { year: 2027, carryOver: 3, reminderDocumented: false },
      ),
    ).toEqual({
      text: "2026 abgeschlossen · 3 Tage nach 2027 übertragen · ohne dokumentierten Urlaubshinweis",
    });
  });

  it("shows hours for hourly absences and from when settings apply", () => {
    expect(
      summarizeDetail("absence.admin.create", null, {
        type: "CIVIC_DUTY",
        from: "2026-06-16",
        to: "2026-06-16",
        days: 0,
        hours: 2.5,
      }).text,
    ).toBe("Ehrenamt / Behörde · 16.06.2026 · 2,5 h");
    expect(summarizeDetail("settings.breakPolicy", null, { enabled: true, effectiveFrom: "2026-12-01" })).toEqual({
      text: "Gilt ab 01.12.2026",
    });
    expect(summarizeDetail("settings.ruleProfile", null, { withdrawn: "2027-01-01" })).toEqual({
      text: "Geplante Änderung ab 01.01.2027 zurückgenommen",
    });
    expect(
      summarizeDetail(
        "user.update",
        { name: "A", exemptFromAutoBreak: false },
        { name: "A", exemptFromAutoBreak: true, exemptFromAutoBreakFrom: "2026-12-01" },
      ),
    ).toEqual({ text: "Ohne automatischen Pausenabzug: Nein → Ja ab 01.12.2026" });
  });
});

describe("toAuditRowView", () => {
  const base: AuditRowInput = {
    id: "a1",
    createdAt: new Date("2026-06-16T06:30:00.000Z"), // 08:30 Berlin
    action: "timeentry.create",
    actorName: "Admin",
    subjectName: "Anna",
    oldValue: null,
    newValue: { type: "WORK", start: "2026-06-16T06:00:00.000Z", end: null },
    reason: null,
  };

  it("formats timestamps in Europe/Berlin and keeps the category tone", () => {
    const vm = toAuditRowView(base);
    expect(vm.dateLabel).toBe("Di, 16.06.2026");
    expect(vm.timeLabel).toBe("08:30");
    expect(vm.tone).toBe("teal");
    expect(vm.actionLabel).toBe("Eintrag angelegt");
  });

  it("tints destructive actions red and defaults a missing actor to System", () => {
    const vm = toAuditRowView({
      ...base,
      action: "user.deactivate",
      actorName: null,
      oldValue: { active: true },
      newValue: { active: false },
    });
    expect(vm.tone).toBe("danger");
    expect(vm.actorName).toBe("System");
  });
});

describe("payroll export (#20)", () => {
  it("labels the export and its settings", () => {
    expect(describeAction("payroll.export")).toEqual({ label: "Lohnexport erzeugt", category: "zeit" });
    expect(describeAction("settings.payrollExport")).toEqual({
      label: "Einstellungen · Lohnexport",
      category: "einstellung",
    });
  });

  it("summarises an export with month, program and head count, never the file", () => {
    expect(
      summarizeDetail("payroll.export", null, { month: "2026-06", target: "datev-lodas", employees: 12, sha256: "ab" }).text,
    ).toBe("06/2026 · DATEV LODAS · 12 Mitarbeitende");
    expect(summarizeDetail("payroll.export", null, { month: "2026-06", target: "csv", employees: 1 }).text).toBe(
      "06/2026 · Lohnarten-CSV (konfigurierbar) · 1 Mitarbeiter:in",
    );
  });

  it("says what a save of the settings changed", () => {
    const before = { target: "none", datev: { beraterNr: "" }, csv: {}, wageTypes: {}, absences: {} };
    expect(
      summarizeDetail("settings.payrollExport", before, {
        ...before,
        target: "datev-lug",
        datev: { beraterNr: "123456" },
        wageTypes: { worked: "440" },
      }).text,
    ).toBe("Ziel: kein Export → DATEV Lohn und Gehalt · DATEV-Angaben geändert · Lohnarten geändert");
    expect(summarizeDetail("settings.payrollExport", null, { target: "overview" }).text).toBe("Ziel: Monatsübersicht");
  });

  it("shows the new employee fields in a user update", () => {
    expect(
      summarizeDetail(
        "user.update",
        { name: "A", personnelNumber: null, paidHourly: false, excludeFromPayrollExport: false },
        { name: "A", personnelNumber: "1001", paidHourly: true, excludeFromPayrollExport: false },
      ).text,
    ).toBe("Personalnummer: — → 1001 · Stundenlohn: Nein → Ja");
  });
});

describe("substitute actions", () => {
  it("labels them and shows whether somebody was named, never who", () => {
    expect(describeAction("absence.substitute.change")).toEqual({ label: "Vertretung geändert", category: "abwesenheit" });
    expect(describeAction("user.substitute.default").label).toBe("Standardvertretung geändert");
    expect(describeAction("settings.substitutePolicy").category).toBe("einstellung");
    expect(
      summarizeDetail("absence.substitute.change", { substituteUserId: null }, { substituteUserId: "u2" }),
    ).toEqual({ from: "keine Vertretung", to: "Vertretung eingetragen" });
    expect(summarizeDetail("settings.substitutePolicy", null, { vacation: "required" }).text).toBe("Vertretung bei Urlaub: Pflicht");
  });
});
