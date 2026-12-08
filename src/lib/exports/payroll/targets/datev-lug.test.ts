import { describe, expect, it } from "vitest";
import { PayrollRenderError } from "../target";
import { absenceDay, decode, employee, payrollMonth, settingsFor } from "../test-fixtures";
import { datevLug, LUG_INI_FILENAME } from "./datev-lug";

const settings = (patch?: Parameters<typeof settingsFor>[1]) =>
  settingsFor("datev-lug", (s) => {
    s.absences.VACATION.wageType = "1600";
    s.absences.SICK.wageType = "";
    patch?.(s);
  });

describe("DATEV Lohn und Gehalt", () => {
  it("renders the documented example rows", () => {
    const m = payrollMonth([
      employee({
        personnelNumber: "47511",
        paidHourly: true,
        absenceDays: [
          absenceDay({ dayKey: "2026-01-04", hours: 7.5, dayFraction: 1 }),
          absenceDay({ dayKey: "2026-01-25", kind: "SICK", hours: 0, dayFraction: 0, workingDay: false }),
        ],
        absenceTotals: [{ kind: "VACATION", days: 1, hours: 7.5 }, { kind: "SICK", days: 0, hours: 0 }],
      }),
      employee({ userId: "u2", name: "Zed", personnelNumber: "1510", paidHourly: true, workedHours: 120 }),
    ]);
    const lines = decode(datevLug.render(m, settings((s) => (s.wageTypes.worked = "1000"))).bytes).split("\r\n");
    expect(lines).toEqual([
      "123456;12345;01/2026",
      "47511;4;U;1600;7,50;1,00;;;;;;",
      "47511;25;K;;;;;;;;;",
      "1510;;;1000;;;120,00;;;;;",
      "",
    ]);
  });

  it("writes half days and partial hours as the share of the day, and overtime as a monthly value", () => {
    const m = payrollMonth([
      employee({
        personnelNumber: "7",
        overtimePayoutHours: 3.25,
        absenceDays: [
          absenceDay({ dayKey: "2026-01-12", hours: 4, dayFraction: 0.5 }),
          absenceDay({ dayKey: "2026-01-13", kind: "SICK", hours: 3, dayFraction: 0.38 }),
        ],
        absenceTotals: [{ kind: "VACATION", days: 0.5, hours: 4 }, { kind: "SICK", days: 0.38, hours: 3 }],
      }),
    ]);
    expect(decode(datevLug.render(m, settings()).bytes).split("\r\n").slice(1, -1)).toEqual([
      "7;12;U;1600;4,00;0,50;;;;;;",
      "7;13;K;;3,00;0,38;;;;;;",
      "7;;;442;;;3,25;;;;;",
    ]);
  });

  it("marks company Personalnummern in the header", () => {
    const m = payrollMonth([employee({ personnelNumber: "AB12", overtimePayoutHours: 1 })]);
    const lines = decode(datevLug.render(m, settings((s) => (s.datev.companyPersonnelNumbers = true))).bytes).split("\r\n");
    expect(lines[0]).toBe("123456;12345;01/2026;x");
    expect(lines[1]).toBe("AB12;;;442;;;1,00;;;;;");
  });

  it("leaves out people with nothing to export, even without a Personalnummer", () => {
    const m = payrollMonth([employee({ personnelNumber: null })]);
    expect(decode(datevLug.render(m, settings()).bytes)).toBe("123456;12345;01/2026\r\n");
  });

  it("refuses unsafe values", () => {
    const base = employee({ overtimePayoutHours: 1, absenceDays: [absenceDay()], absenceTotals: [{ kind: "VACATION", days: 1, hours: 8 }] });
    const render = (s: ReturnType<typeof settings>, e = base) => () => datevLug.render(payrollMonth([e]), s);
    expect(render(settings((s) => (s.absences.VACATION.lugKey = "U;")))).toThrow(PayrollRenderError);
    expect(render(settings((s) => (s.absences.VACATION.wageType = "16 00")))).toThrow(PayrollRenderError);
    expect(render(settings((s) => (s.datev.mandantenNr = "12\n")))).toThrow(PayrollRenderError);
    expect(render(settings(), { ...base, personnelNumber: "1;2" })).toThrow(PayrollRenderError);
  });

  it("only accepts whole or half vacation days", () => {
    expect(datevLug.absenceDayProblem!(absenceDay({ dayFraction: 0.5 }))).toBeNull();
    expect(datevLug.absenceDayProblem!(absenceDay({ dayFraction: 0.38 }))).toContain("ganzen oder halben");
    expect(datevLug.absenceDayProblem!(absenceDay({ kind: "SICK", dayFraction: 0.38 }))).toBeNull();
  });

  it("offers the static INI file", () => {
    const [ini] = datevLug.extraFiles!(settings());
    expect(ini!.filename).toBe(LUG_INI_FILENAME);
    expect(decode(ini!.bytes)).toBe(
      [
        "; INI-Datei mit Formatbeschreibungen zum Einlesen von Zeitwirtschaftsdaten",
        "[Allgemein]",
        "",
        "Feldanzahl = 11",
        "Feldtrennzeichen = Strichpunkt",
        "Satztrennzeichen = Enter/Return",
        "Anderes Trennzeichen =",
        "Zahlenkomma = ,",
        "Datumstrennzeichen = /",
        "",
        "[Feldinhalt]",
        "",
        "Feld1 = Personalnummer",
        "Feld2 = Kalendertag",
        "Feld3 = Ausfallschlüssel",
        "Feld4 = Lohnartennummer",
        "Feld5 = Stundenanzahl",
        "Feld6 = Tagesanzahl",
        "Feld7 = Wert",
        "Feld8 = Abweichender Faktor",
        "Feld9 = Abweichende Lohnveränderung",
        "Feld10 = Kostenstellennummer",
        "Feld11 = Kostenträger",
        "",
      ].join("\r\n"),
    );
    // "ü" is one Windows-1252 byte.
    expect(ini!.bytes.includes(0xfc)).toBe(true);
  });
});
