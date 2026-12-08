import { describe, expect, it } from "vitest";
import { absenceDay, decode, employee, payrollMonth, settingsFor } from "../test-fixtures";
import { overview } from "./overview";

describe("Monatsübersicht", () => {
  const month = payrollMonth([
    employee({
      name: "Anna Becker",
      workedHours: 150.5,
      overtimePayoutHours: 2,
      absenceDays: [absenceDay()],
      absenceTotals: [{ kind: "VACATION", days: 1, hours: 8 }],
    }),
    employee({ userId: "u2", name: "=cmd|' /C calc'!A0", personnelNumber: null, workedHours: 10 }),
    employee({ userId: "u3", name: 'Ö "Quote"; Semi', personnelNumber: "B7", absenceDays: [absenceDay({ kind: "SICK", hours: 8 })], absenceTotals: [{ kind: "SICK", days: 1, hours: 8 }] }),
  ]);

  it("lists one row per employee with a column pair for each kind that occurs", () => {
    const file = overview.render(month, settingsFor("overview"));
    expect(file.contentType).toBe("text/csv; charset=utf-8");
    expect([...file.bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(decode(file.bytes, "utf-8").split("\r\n")).toEqual([
      "Personalnummer;Name;Arbeitsstunden;Überstunden-Auszahlung (Std);Urlaub (Tage);Urlaub (Std);Krank (Tage);Krank (Std)",
      "1001;Anna Becker;150,50;2,00;1,00;8,00;;",
      // Names are escaped like in every CSV: formula guard first.
      ";'=cmd|' /C calc'!A0;10,00;0,00;;;;",
      'B7;"Ö ""Quote""; Semi";0,00;0,00;;;1,00;8,00',
      "",
    ]);
  });

  it("needs nothing from the settings and accepts a missing Personalnummer", () => {
    expect(overview.requirements(settingsFor("overview"))).toEqual([]);
    expect(overview.personnelNumberProblem(null, settingsFor("overview"))).toBeNull();
    expect(overview.absenceMappingProblem("VACATION", settingsFor("overview"))).toBeNull();
  });
});
