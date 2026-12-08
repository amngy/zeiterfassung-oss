import { describe, expect, it } from "vitest";
import { PayrollRenderError } from "../target";
import { absenceDay, decode, employee, payrollMonth, settingsFor } from "../test-fixtures";
import { datevLodas, isoWeek, safeNote } from "./datev-lodas";

const settings = (patch?: Parameters<typeof settingsFor>[1]) =>
  settingsFor("datev-lodas", (s) => {
    s.absences.VACATION.lodasKey = "1";
    s.absences.VACATION.wageType = "440";
    s.wageTypes.worked = "441";
    patch?.(s);
  });

const anna = employee({
  paidHourly: true,
  workedHours: 20,
  absenceDays: [
    absenceDay({ dayKey: "2026-01-02", hours: 5, dayFraction: 0.63 }),
    absenceDay({ dayKey: "2026-01-03", kind: "VACATION", hours: 0, dayFraction: 0, workingDay: false }),
  ],
  absenceTotals: [{ kind: "VACATION", days: 0.63, hours: 5 }],
});

describe("DATEV LODAS", () => {
  it("renders the official sample rows exactly", () => {
    const text = decode(datevLodas.render(payrollMonth([{ ...anna, personnelNumber: "1001" }]), settings()).bytes);
    expect(text).toContain("20;1001;01/01/2026;02;01;'Fr';5,00;1;440;\r\n");
    expect(text).toContain("21;1001;01/01/2026;20,00;1;441;\r\n");
  });

  it("renders the whole file", () => {
    const file = datevLodas.render(payrollMonth([anna]), settings());
    expect(file.filename).toBe("Lohnexport_Muster GmbH_2026-01_datev-lodas.txt");
    expect(decode(file.bytes)).toBe(
      [
        "[Allgemein]",
        "Ziel=LODAS",
        "Version_SST=1.0",
        "BeraterNr=123456",
        "MandantenNr=12345",
        "Datumsformat=TT/MM/JJJJ",
        "Stringbegrenzer='",
        "",
        "[Satzbeschreibung]",
        "20;u_lod_bwd_buchung_kalendarium;pnr#bwd;abrechnung_zeitraum#bwd;kalendertag#bwd;kalenderwoche#bwd;wochentag#kal;stunden_pro_tag#bwd;as_kal#bwd;la_eigene#bwd;",
        "21;u_lod_bwd_buchung_standard;pnr#bwd;abrechnung_zeitraum#bwd;bs_wert_butab#bwd;bs_nr#bwd;la_eigene#bwd;",
        "",
        "[Bewegungsdaten]",
        "20;1001;01/01/2026;02;01;'Fr';5,00;1;440;",
        "21;1001;01/01/2026;20,00;1;441;",
        "",
        "[Hinweisdaten]",
        "Muster GmbH - Abrechnungsmonat 01/2026 - erzeugt von Zeiterfassung am 05.02.2026 09:30",
        "",
      ].join("\r\n"),
    );
  });

  it("writes [Entfernen] per exported employee only when asked", () => {
    const m = payrollMonth([anna, employee({ userId: "u2", name: "Nothing", personnelNumber: "1002" })]);
    expect(decode(datevLodas.render(m, settings()).bytes)).not.toContain("[Entfernen]");
    const text = decode(datevLodas.render(m, settings((s) => (s.datev.lodasRemoveExisting = true))).bytes);
    expect(text).toContain("[Entfernen]\r\n20;1001;01/01/2026;\r\n21;1001;01/01/2026;\r\n20;1002;01/01/2026;\r\n21;1002;01/01/2026;\r\n\r\n[Bewegungsdaten]");
    // Also the one whose rows are gone now, so the old ones leave LODAS.
    expect(text).toContain("20;1002;01/01/2026;\r\n21;1002;01/01/2026;\r\n");
    expect(text).not.toContain("20;1002;01/01/2026;01");
    const without = payrollMonth([anna, employee({ userId: "u3", name: "NoPnr", personnelNumber: null }), employee({ userId: "u4", name: "Bad", personnelNumber: "AB1" })]);
    const t2 = decode(datevLodas.render(without, settings((s) => (s.datev.lodasRemoveExisting = true))).bytes);
    expect(t2.split("[Entfernen]")[1]!.split("[Bewegungsdaten]")[0]).toBe("\r\n20;1001;01/01/2026;\r\n21;1001;01/01/2026;\r\n\r\n");
  });

  it("uses the company Personalnummer field and string delimiters", () => {
    const m = payrollMonth([{ ...anna, personnelNumber: "AB12" }]);
    const text = decode(datevLodas.render(m, settings((s) => (s.datev.companyPersonnelNumbers = true))).bytes);
    expect(text).toContain("BetrieblichePNrVerwenden=Ja\r\n");
    expect(text).toContain("20;u_lod_bwd_buchung_kalendarium;pnr_betriebliche#psd;");
    expect(text).toContain("21;u_lod_bwd_buchung_standard;pnr_betriebliche#psd;");
    expect(text).toContain("20;'AB12';01/01/2026;02;01;'Fr';5,00;1;440;");
    expect(text).toContain("21;'AB12';01/01/2026;20,00;1;441;");
  });

  it("writes overtime payout on its wage type and leaves worked hours out for salaried staff", () => {
    const m = payrollMonth([employee({ workedHours: 160, overtimePayoutHours: 7.5 })]);
    const text = decode(datevLodas.render(m, settings()).bytes);
    expect(text).toContain("21;1001;01/01/2026;7,50;1;442;");
    expect(text).not.toContain("160");
  });

  it("refuses values that must not reach the file", () => {
    const render = (s: ReturnType<typeof settings>, e = anna) => () => datevLodas.render(payrollMonth([e]), s);
    expect(render(settings((s) => (s.datev.beraterNr = "1234;5")))).toThrow(PayrollRenderError);
    expect(render(settings((s) => (s.absences.VACATION.lodasKey = "1;2")))).toThrow(PayrollRenderError);
    expect(render(settings(), { ...anna, personnelNumber: "10\n01" })).toThrow(PayrollRenderError);
    expect(render(settings(), { ...anna, personnelNumber: "AB12" })).toThrow(PayrollRenderError);
  });

  it("keeps the company note safe and in one line", () => {
    const m = { ...payrollMonth([anna]), companyName: "Evil [Bewegungsdaten]\r\n20;1;\"x\"; Müller & Söhne" };
    const text = decode(datevLodas.render(m, settings()).bytes);
    const note = text.split("\r\n").at(-2)!;
    expect(note).toBe("Evil Bewegungsdaten 20 1 x Müller Söhne - Abrechnungsmonat 01/2026 - erzeugt von Zeiterfassung am 05.02.2026 09:30");
    expect(safeNote("[x]")).toBe("x");
  });

  it("computes ISO calendar weeks", () => {
    expect(isoWeek("2026-01-02")).toBe(1);
    expect(isoWeek("2026-12-31")).toBe(53);
    expect(isoWeek("2027-01-01")).toBe(53);
    expect(isoWeek("2026-06-15")).toBe(25);
  });
});
