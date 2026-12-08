import { describe, expect, it } from "vitest";
import { PayrollRenderError } from "../target";
import { absenceDay, decode, employee, payrollMonth, settingsFor } from "../test-fixtures";
import { lohnartenCsv } from "./csv";

const settings = (patch?: Parameters<typeof settingsFor>[1]) =>
  settingsFor("csv", (s) => {
    s.absences.VACATION.wageType = "U1";
    s.absences.SICK.wageType = "K1";
    patch?.(s);
  });

const month = payrollMonth([
  employee({
    paidHourly: true,
    workedHours: 120.5,
    overtimePayoutHours: 7.5,
    absenceDays: [absenceDay({ hours: 8 }), absenceDay({ dayKey: "2026-01-05", hours: 4, dayFraction: 0.5 })],
    absenceTotals: [{ kind: "VACATION", days: 1.5, hours: 12 }],
  }),
  employee({ userId: "u2", name: "Zed", personnelNumber: "B7" }),
]);

describe("Lohnarten-CSV", () => {
  it("renders the Lexware preset: year, month, number, wage type, value; no header", () => {
    const file = lohnartenCsv.render(month, settings());
    expect(file.contentType).toBe("text/csv; charset=windows-1252");
    expect(file.filename).toBe("Lohnexport_Muster GmbH_2026-01_csv.csv");
    expect(decode(file.bytes)).toBe("2026;1;1001;L100;120,50\r\n2026;1;1001;L200;7,50\r\n2026;1;1001;U1;12,00\r\n");
  });

  it("writes days instead of hours for a kind set to days", () => {
    const text = decode(lohnartenCsv.render(month, settings((s) => (s.absences.VACATION.unit = "days"))).bytes);
    expect(text).toContain("2026;1;1001;U1;1,50\r\n");
  });

  it("follows the custom columns, delimiter and header", () => {
    const s = settings((c) => {
      c.csv = {
        preset: "custom",
        columns: ["companyNumber", "personnelNumber", "monthStart", "monthEnd", "empty", "wageType", "value"],
        delimiter: ",",
        header: true,
        encoding: "utf-8",
        companyNumber: "F42",
      };
    });
    expect(decode(lohnartenCsv.render(month, s).bytes, "utf-8").split("\r\n").slice(0, 3)).toEqual([
      "Firmennummer,Personalnummer,Monatsbeginn,Monatsende,,Lohnart,Wert",
      // The decimal comma forces quotes with a comma delimiter.
      'F42,1001,01.01.2026,31.01.2026,,L100,"120,50"',
      'F42,1001,01.01.2026,31.01.2026,,L200,"7,50"',
    ]);
  });

  it("applies the chosen encoding: BOM for utf-8-bom, none otherwise", () => {
    const m = payrollMonth([employee({ overtimePayoutHours: 1 })]);
    const render = (encoding: "windows-1252" | "utf-8" | "utf-8-bom") =>
      lohnartenCsv.render(
        m,
        settings((c) => {
          c.csv = { ...c.csv, preset: "custom", header: false, encoding, columns: ["personnelNumber", "wageType", "value"] };
        }),
      );
    expect([...render("utf-8-bom").bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect([...render("utf-8").bytes.slice(0, 3)]).toEqual([...new TextEncoder().encode("100")]);
    expect(render("windows-1252").contentType).toBe("text/csv; charset=windows-1252");
    expect(decode(render("utf-8-bom").bytes, "utf-8")).toBe("1001;L200;1,00\r\n");
  });

  it("skips people and kinds with nothing to write", () => {
    const text = decode(lohnartenCsv.render(month, settings()).bytes);
    expect(text).not.toContain("B7");
    const zero = payrollMonth([employee({ absenceDays: [absenceDay({ kind: "SICK", hours: 0, dayFraction: 0, workingDay: false })], absenceTotals: [{ kind: "SICK", days: 0, hours: 0 }] })]);
    expect(decode(lohnartenCsv.render(zero, settings()).bytes)).toBe("");
  });

  it("refuses a column set without the required columns and unsafe values", () => {
    const bad = (patch: Parameters<typeof settingsFor>[1]) => () => lohnartenCsv.render(month, settings(patch));
    expect(bad((s) => ((s.csv.preset = "custom"), (s.csv.columns = ["year", "value"])))).toThrow(PayrollRenderError);
    expect(bad((s) => (s.csv.companyNumber = "A;B"))).toThrow(PayrollRenderError);
    expect(bad((s) => (s.wageTypes.worked = "=1+1"))).toThrow(PayrollRenderError);
    expect(bad((s) => (s.wageTypes.worked = 'L"1'))).toThrow(PayrollRenderError);
    expect(() => lohnartenCsv.render(payrollMonth([employee({ personnelNumber: "1;2", overtimePayoutHours: 1 })]), settings())).toThrow(PayrollRenderError);
  });

  it("asks for the Lohnart of a kind that occurs", () => {
    expect(lohnartenCsv.absenceMappingProblem("VACATION", settings((s) => (s.absences.VACATION.wageType = "")))).toContain("Lohnart");
    expect(lohnartenCsv.absenceMappingProblem("VACATION", settings())).toBeNull();
  });
});
