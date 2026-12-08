import { describe, expect, it } from "vitest";
import { ABSENCE_KINDS } from "@/lib/time/absence-kinds";
import { parsePayrollSettingsInput } from "./input";
import { getPayrollTarget, payrollSettingsProblems } from "./registry";
import {
  CSV_PRESET_LEXWARE,
  DEFAULT_PAYROLL_EXPORT,
  defaultPayrollExport,
  effectiveCsv,
  normalizePayrollExport,
} from "./settings";
import { settingsFor } from "./test-fixtures";
import { LENIENT_PROFILE, datevPersonnelNumberProblem, personnelNumberProblem, validatePayrollSettings } from "./validate";


// Everything that would shift fields, end a row or run as a formula.
const HOSTILE = [";", ",", "'", '"', "\n", "\r", "\t", " ", "=1+1", "+1", "-1", "@SUM", "[x]", "1;2", "a b", "ä", "\u0000", "١٢٣"];

describe("defaults", () => {
  it("follow the spec", () => {
    const d = defaultPayrollExport();
    expect(d.target).toBe("none");
    expect(d.absences.TRAINING.mode).toBe("asWorked");
    expect(d.absences.BUSINESS_TRIP.mode).toBe("asWorked");
    expect(d.absences.TIME_OFF_IN_LIEU.mode).toBe("skip");
    expect(d.absences.VACATION.mode).toBe("export");
    expect(Object.fromEntries(ABSENCE_KINDS.map((k) => [k, d.absences[k].lugKey]))).toMatchObject({
      VACATION: "U", SICK: "K", CHILD_SICK: "PK", SPECIAL_LEAVE: "SU", UNPAID_LEAVE: "UU",
      PARENTAL_LEAVE: "EZ", MATERNITY_PROTECTION: "MS", CARE_LEAVE: "PZ", EDUCATION_LEAVE: "", CIVIC_DUTY: "",
    });
    expect(ABSENCE_KINDS.every((k) => d.absences[k].lodasKey === "" && d.absences[k].wageType === "" && d.absences[k].unit === "hours")).toBe(true);
    expect(d.csv).toMatchObject({ preset: "lexware", delimiter: ";", header: false, encoding: "windows-1252" });
    expect(d.csv.columns).toEqual(["year", "month", "personnelNumber", "wageType", "value"]);
  });

  it("are never shared between callers", () => {
    const a = defaultPayrollExport();
    a.absences.VACATION.wageType = "x";
    expect(defaultPayrollExport().absences.VACATION.wageType).toBe("");
    expect(DEFAULT_PAYROLL_EXPORT.absences.VACATION.wageType).toBe("");
  });

  it("let the Lexware preset override the editable csv fields", () => {
    const csv = { ...defaultPayrollExport().csv, delimiter: "," as const, header: true, encoding: "utf-8" as const, columns: ["value" as const] };
    expect(effectiveCsv(csv)).toMatchObject(CSV_PRESET_LEXWARE);
    expect(effectiveCsv({ ...csv, preset: "custom" })).toMatchObject({ delimiter: ",", header: true });
  });
});

describe("normalizePayrollExport", () => {
  it("fills in missing and mistyped fields from the defaults and drops unknown ones", () => {
    const n = normalizePayrollExport({
      target: "datev-lug",
      datev: { beraterNr: 5, mandantenNr: "12" },
      csv: { columns: ["value", "bogus"], delimiter: "|" },
      absences: { VACATION: { mode: "skip", unit: "weeks", wageType: "1600" }, BOGUS: {} },
      extra: true,
    });
    expect(n.target).toBe("datev-lug");
    expect(n.datev).toMatchObject({ beraterNr: "", mandantenNr: "12" });
    expect(n.csv.columns).toEqual(["value"]);
    expect(n.csv.delimiter).toBe(";");
    expect(n.absences.VACATION).toMatchObject({ mode: "skip", unit: "hours", wageType: "1600", lugKey: "U" });
    expect(n.absences.SICK.lugKey).toBe("K");
    expect(n).not.toHaveProperty("extra");
  });

  it("gives the defaults for anything that is not an object", () => {
    expect(normalizePayrollExport(null)).toEqual(defaultPayrollExport());
    expect(normalizePayrollExport("x")).toEqual(defaultPayrollExport());
    expect(normalizePayrollExport([])).toEqual(defaultPayrollExport());
  });
});

describe("validatePayrollSettings", () => {
  const valid = (id: "datev-lodas" | "csv") => settingsFor(id);

  it("accepts complete settings for each target", () => {
    for (const id of ["datev-lodas", "datev-lug", "csv", "overview"] as const) {
      expect(payrollSettingsProblems(settingsFor(id)), id).toEqual([]);
    }
  });

  it("requires Berater- and Mandantennummer for DATEV, in range", () => {
    const missing = settingsFor("datev-lug", (s) => ((s.datev.beraterNr = ""), (s.datev.mandantenNr = "")));
    expect(payrollSettingsProblems(missing)).toEqual(["Die Beraternummer fehlt.", "Die Mandantennummer fehlt."]);
    for (const [berater, ok] of [["123", false], ["1234", true], ["1234567", true], ["12345678", false]] as const) {
      expect(payrollSettingsProblems(settingsFor("datev-lug", (s) => (s.datev.beraterNr = berater))).length === 0, berater).toBe(ok);
    }
    for (const [mandant, ok] of [["0", true], ["99999", true], ["123456", false], ["", false]] as const) {
      expect(payrollSettingsProblems(settingsFor("datev-lug", (s) => (s.datev.mandantenNr = mandant))).length === 0, mandant).toBe(ok);
    }
    // The csv does not need the account.
    expect(payrollSettingsProblems(settingsFor("csv", (s) => (s.datev.beraterNr = "")))).toEqual([]);
  });

  it("takes wage types 1 to 9999 for DATEV and 1 to 10 letters or digits for the csv", () => {
    const worked = (id: "datev-lodas" | "csv", v: string) => payrollSettingsProblems(settingsFor(id, (s) => (s.wageTypes.worked = v))).length === 0;
    for (const v of ["1", "9999", "440"]) expect(worked("datev-lodas", v), v).toBe(true);
    for (const v of ["0", "10000", "0440", "A1", "4 4"]) expect(worked("datev-lodas", v), v).toBe(false);
    for (const v of ["A1", "1234567890", "L100"]) expect(worked("csv", v), v).toBe(true);
    for (const v of ["12345678901", "A-1", "ä"]) expect(worked("csv", v), v).toBe(false);
  });

  it("takes one or two letters or digits as Ausfallschlüssel", () => {
    const key = (field: "lugKey" | "lodasKey", v: string) =>
      payrollSettingsProblems(settingsFor("datev-lug", (s) => (s.absences.SICK[field] = v))).length === 0;
    for (const f of ["lugKey", "lodasKey"] as const) {
      for (const v of ["", "K", "K6", "6"]) expect(key(f, v), `${f} ${v}`).toBe(true);
      for (const v of ["K66", "K;"]) expect(key(f, v), `${f} ${v}`).toBe(false);
    }
  });

  it("rejects delimiters, quotes, line breaks, blanks and formula characters in every free field", () => {
    const fields: [string, (s: ReturnType<typeof valid>, v: string) => void, "datev-lodas" | "csv"][] = [
      ["Beraternummer", (s, v) => (s.datev.beraterNr = v), "datev-lodas"],
      ["Mandantennummer", (s, v) => (s.datev.mandantenNr = v), "datev-lodas"],
      ["Lohnart Arbeitsstunden", (s, v) => (s.wageTypes.worked = v), "datev-lodas"],
      ["Lohnart Überstunden", (s, v) => (s.wageTypes.overtimePayout = v), "datev-lodas"],
      ["Lohnart Arbeitsstunden (csv)", (s, v) => (s.wageTypes.worked = v), "csv"],
      ["Firmennummer", (s, v) => (s.csv.companyNumber = v), "csv"],
      ...ABSENCE_KINDS.flatMap((k) => [
        [`Lohnart ${k}`, (s: ReturnType<typeof valid>, v: string) => (s.absences[k].wageType = v), "datev-lodas"] as [string, (s: ReturnType<typeof valid>, v: string) => void, "datev-lodas"],
        [`Lohnart ${k} (csv)`, (s: ReturnType<typeof valid>, v: string) => (s.absences[k].wageType = v), "csv"] as [string, (s: ReturnType<typeof valid>, v: string) => void, "csv"],
        [`LuG ${k}`, (s: ReturnType<typeof valid>, v: string) => (s.absences[k].lugKey = v), "datev-lodas"] as [string, (s: ReturnType<typeof valid>, v: string) => void, "datev-lodas"],
        [`LODAS ${k}`, (s: ReturnType<typeof valid>, v: string) => (s.absences[k].lodasKey = v), "datev-lodas"] as [string, (s: ReturnType<typeof valid>, v: string) => void, "datev-lodas"],
      ]),
    ];
    for (const [name, set, id] of fields) {
      for (const bad of HOSTILE) {
        const s = settingsFor(id);
        set(s, bad);
        expect(payrollSettingsProblems(s).length, `${name}: ${JSON.stringify(bad)}`).toBeGreaterThan(0);
      }
    }
  });

  it("checks the csv columns", () => {
    const check = (columns: string[]) =>
      payrollSettingsProblems(settingsFor("csv", (s) => ((s.csv.preset = "custom"), (s.csv.columns = columns as never))));
    expect(check(["personnelNumber", "wageType", "value"])).toEqual([]);
    expect(check(["year", "value"])).toEqual(["Die Spalten Personalnummer, Lohnart und Wert müssen enthalten sein."]);
    expect(check(["personnelNumber", "wageType", "value", ...Array(17).fill("empty")])).toEqual([]);
    expect(check(["personnelNumber", "wageType", "value", ...Array(18).fill("empty")])[0]).toContain("Höchstens 20");
    expect(check(["personnelNumber", "wageType", "value", "formula"])[0]).toContain("Ungültige Spalte");
  });

  it("checks the Personalnummer", () => {
    for (const v of ["1", "A1b2", "12345678901234567890"]) expect(personnelNumberProblem(v), v).toBeNull();
    for (const v of ["", " 1", "1 ", "123456789012345678901", ...HOSTILE]) expect(personnelNumberProblem(v), JSON.stringify(v)).not.toBeNull();
    for (const v of ["1", "99999", "1001"]) expect(datevPersonnelNumberProblem(v, false), v).toBeNull();
    for (const v of ["0", "00123", "100000", "AB1", "1;2", ""]) expect(datevPersonnelNumberProblem(v, false), v).not.toBeNull();
    expect(datevPersonnelNumberProblem("AB12", true)).toBeNull();
    expect(datevPersonnelNumberProblem("A;B", true)).not.toBeNull();
  });

  it("uses only format rules while no target is chosen", () => {
    expect(validatePayrollSettings(defaultPayrollExport(), LENIENT_PROFILE)).toEqual([]);
    expect(getPayrollTarget("none")).toBeNull();
  });
});

describe("parsePayrollSettingsInput", () => {
  it("accepts a valid object, trims typed values and fixes the csv fields of the preset", () => {
    const input = structuredClone(settingsFor("datev-lodas"));
    input.datev.beraterNr = " 123456 ";
    input.csv = { ...input.csv, preset: "lexware", delimiter: ",", header: true };
    const r = parsePayrollSettingsInput(input);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.settings.datev.beraterNr).toBe("123456");
      expect(r.settings.csv).toMatchObject({ delimiter: ";", header: false });
    }
  });

  it("refuses wrong types, missing parts and unknown targets", () => {
    for (const bad of [null, "x", {}, { ...settingsFor("csv"), target: "lexoffice" }, { ...settingsFor("csv"), datev: { beraterNr: 1 } }]) {
      const r = parsePayrollSettingsInput(bad);
      expect(r.ok).toBe(false);
    }
  });

  it("refuses values that validation rejects, and says why", () => {
    const input = settingsFor("datev-lug", (s) => (s.absences.VACATION.lugKey = "U;"));
    const r = parsePayrollSettingsInput(input);
    expect(r).toEqual({ ok: false, errors: [expect.stringContaining("Urlaub: Der Ausfallschlüssel (Lohn und Gehalt)")] });
  });
});
