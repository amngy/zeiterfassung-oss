import { describe, expect, it } from "vitest";
import { buildPayrollMonth, type PayrollMonthInput } from "./build";
import { getPayrollTarget } from "./registry";
import { absent, employeeInput, monthDays, settingsFor } from "./test-fixtures";

const NOW = "2026-02-05";

function build(
  employees: ReturnType<typeof employeeInput>[],
  opts: { target?: "datev-lodas" | "datev-lug" | "csv" | "overview" | "none"; patch?: Parameters<typeof settingsFor>[1]; monthKey?: string; todayKey?: string } = {},
) {
  const targetId = opts.target ?? "datev-lug";
  const input: PayrollMonthInput = {
    monthKey: opts.monthKey ?? "2026-01",
    companyName: "Muster GmbH",
    generatedAt: "05.02.2026 09:30",
    todayKey: opts.todayKey ?? NOW,
    settings: settingsFor(targetId === "none" ? "datev-lug" : targetId, opts.patch),
    target: targetId === "none" ? null : getPayrollTarget(targetId),
    employees,
  };
  if (targetId === "none") input.settings.target = "none";
  return buildPayrollMonth(input);
}

describe("buildPayrollMonth", () => {
  it("builds a whole vacation day and a half day from the timesheet figures", () => {
    const m = build([
      employeeInput({
        days: monthDays("2026-01", {
          "2026-01-05": absent("VACATION", {}, 8),
          "2026-01-06": absent("VACATION", { fraction: 0.5 }, 4),
        }),
      }),
    ]);
    const e = m.employees[0]!;
    expect(e.absenceDays).toEqual([
      { dayKey: "2026-01-05", kind: "VACATION", hours: 8, dayFraction: 1, workingDay: true },
      { dayKey: "2026-01-06", kind: "VACATION", hours: 4, dayFraction: 0.5, workingDay: true },
    ]);
    expect(e.absenceTotals).toEqual([{ kind: "VACATION", days: 1.5, hours: 12 }]);
    expect(m.problems).toEqual([]);
  });

  it("gives an hourly absence its share of the day's Soll", () => {
    const m = build([
      employeeInput({
        days: monthDays("2026-01", {
          "2026-01-07": absent("SPECIAL_LEAVE", { fraction: 0, hoursMs: 2 * 3_600_000 }, 2),
        }),
      }),
    ]);
    expect(m.employees[0]!.absenceDays).toEqual([
      { dayKey: "2026-01-07", kind: "SPECIAL_LEAVE", hours: 2, dayFraction: 0.25, workingDay: true },
    ]);
  });

  it("reports a part-worked sick day with the hours that were credited", () => {
    const m = build([
      employeeInput({ days: monthDays("2026-01", { "2026-01-08": { ...absent("SICK", {}, 3), workedHours: 5 } }) }),
    ]);
    const d = m.employees[0]!.absenceDays[0]!;
    expect(d).toMatchObject({ kind: "SICK", hours: 3, dayFraction: 0.38, workingDay: true });
  });

  it("reports every calendar day of a sickness over a weekend, the non-working ones without hours", () => {
    const sick = absent("SICK", {}, 8);
    const m = build([
      employeeInput({
        days: monthDays("2026-01", {
          "2026-01-09": sick, // Friday
          "2026-01-10": { absence: { kind: "SICK", fraction: 1 } }, // Saturday
          "2026-01-11": { absence: { kind: "SICK", fraction: 1 } }, // Sunday
          "2026-01-12": sick, // Monday
        }),
      }),
    ]);
    expect(m.employees[0]!.absenceDays.map((d) => [d.dayKey, d.hours, d.dayFraction, d.workingDay])).toEqual([
      ["2026-01-09", 8, 1, true],
      ["2026-01-10", 0, 0, false],
      ["2026-01-11", 0, 0, false],
      ["2026-01-12", 8, 1, true],
    ]);
    // Days of the totals count working days only.
    expect(m.employees[0]!.absenceTotals).toEqual([{ kind: "SICK", days: 2, hours: 16 }]);
  });

  it("gives a holiday inside a sickness a row without hours, but a holiday inside leave none", () => {
    const m = build([
      employeeInput({
        days: monthDays("2026-01", {
          "2026-01-01": { sollHours: 0, absence: { kind: "SICK", fraction: 1 } },
          "2026-01-06": { sollHours: 0, absence: { kind: "VACATION", fraction: 1 } },
        }),
      }),
    ]);
    expect(m.employees[0]!.absenceDays).toEqual([
      { dayKey: "2026-01-01", kind: "SICK", hours: 0, dayFraction: 0, workingDay: false },
    ]);
  });

  it("takes the hours of an unpaid kind from the Soll, which the timesheet does not credit", () => {
    const m = build([
      employeeInput({
        days: monthDays("2026-01", {
          "2026-01-13": { absence: { kind: "UNPAID_LEAVE", fraction: 1 } },
          "2026-01-14": { absence: { kind: "UNPAID_LEAVE", fraction: 0.5 } },
        }),
      }),
    ]);
    expect(m.employees[0]!.absenceDays).toEqual([
      { dayKey: "2026-01-13", kind: "UNPAID_LEAVE", hours: 8, dayFraction: 1, workingDay: true },
      { dayKey: "2026-01-14", kind: "UNPAID_LEAVE", hours: 4, dayFraction: 0.5, workingDay: true },
    ]);
  });

  it("adds asWorked hours to the worked hours and produces no absence days", () => {
    const m = build([
      employeeInput({
        paidHourly: true,
        days: monthDays("2026-01", {
          "2026-01-05": { workedHours: 8 },
          "2026-01-06": absent("TRAINING", {}, 8),
          "2026-01-07": absent("BUSINESS_TRIP", {}, 6),
        }),
      }),
    ]);
    const e = m.employees[0]!;
    expect(e.workedHours).toBe(22);
    expect(e.absenceDays).toEqual([]);
    expect(e.absenceTotals).toEqual([]);
  });

  it("produces nothing for skip kinds", () => {
    const m = build([
      employeeInput({ days: monthDays("2026-01", { "2026-01-05": { absence: { kind: "TIME_OFF_IN_LIEU", fraction: 1 } } }) }),
    ]);
    expect(m.employees[0]!.absenceDays).toEqual([]);
    expect(m.employees[0]!.workedHours).toBe(0);
  });

  it("nets an overtime payout against its reversal and reports hours", () => {
    const m = build([
      employeeInput({
        overtimeBookings: [
          { kind: "PAYOUT", dayKey: "2026-01-20", minutes: -600 },
          { kind: "PAYOUT", dayKey: "2026-01-25", minutes: 150 }, // counter booking
          { kind: "PAYOUT", dayKey: "2026-02-01", minutes: -999 }, // other month
          { kind: "ADJUSTMENT", dayKey: "2026-01-21", minutes: -60 },
        ],
      }),
    ]);
    expect(m.employees[0]!.overtimePayoutHours).toBe(7.5);
  });

  it("only notes a payout of an earlier month reversed in this month, and exports nothing for it", () => {
    const m = build([employeeInput({ overtimeBookings: [{ kind: "PAYOUT", dayKey: "2026-01-25", minutes: 120 }] })]);
    expect(m.employees[0]!.overtimePayoutHours).toBe(0);
    expect(m.problems).toEqual([]);
    expect(m.notices).toHaveLength(1);
    expect(m.notices[0]!.message).toContain("wird nicht exportiert und muss in der Lohnabrechnung von Hand berücksichtigt werden");
    expect(m.employees[0]!.notices).toEqual(m.notices);
  });

  it("keeps an inactive account only when it has something to export", () => {
    const idle = employeeInput({ userId: "i", name: "Idle", active: false, closed: false });
    const busy = employeeInput({
      userId: "b",
      name: "Busy",
      active: false,
      days: monthDays("2026-01", { "2026-01-05": absent("VACATION", {}, 8) }),
    });
    const m = build([idle, busy, employeeInput({ userId: "a", name: "Active", closed: false })]);
    expect(m.employees.map((e) => e.name)).toEqual(["Active", "Busy"]);
    // The dropped one raises nothing; the active one still has to be closed.
    expect(m.problems.map((p) => p.message)).toEqual(["Active: Der Monat ist noch nicht abgeschlossen."]);
  });

  it("includes people employed at some point in the month and leaves out the others", () => {
    const m = build([
      employeeInput({ userId: "a", name: "A", employmentStart: "2026-01-15" }),
      employeeInput({ userId: "b", name: "B", employmentEnd: "2026-01-10" }),
      employeeInput({ userId: "c", name: "C", employmentStart: "2026-02-01" }),
      employeeInput({ userId: "d", name: "D", employmentEnd: "2025-12-31" }),
      employeeInput({ userId: "e", name: "E", excludeFromPayrollExport: true }),
    ]);
    expect(m.employees.map((e) => e.name)).toEqual(["A", "B"]);
  });

  describe("blocking problems", () => {
    const messages = (m: ReturnType<typeof build>) => m.problems.map((p) => p.message);

    it("has none for a complete month", () => {
      expect(build([employeeInput()]).problems).toEqual([]);
    });

    it("blocks without a target", () => {
      expect(messages(build([employeeInput()], { target: "none" }))[0]).toContain("kein Lohnexport");
    });

    it("blocks when the target settings are invalid", () => {
      const m = build([employeeInput()], { patch: (s) => (s.datev.beraterNr = "") });
      expect(messages(m)).toContain("Die Beraternummer fehlt.");
    });

    it("blocks an employee without a Personalnummer, but only when something is exported", () => {
      const withWork = employeeInput({ personnelNumber: null, paidHourly: true, days: monthDays("2026-01", { "2026-01-05": { workedHours: 8 } }) });
      expect(messages(build([withWork])).join()).toContain("keine Personalnummer");
      expect(build([employeeInput({ personnelNumber: null })]).problems).toEqual([]);
    });

    it("blocks a Personalnummer DATEV cannot take", () => {
      const e = employeeInput({ personnelNumber: "AB12", days: monthDays("2026-01", { "2026-01-05": absent("VACATION", {}, 8) }) });
      expect(messages(build([e])).join()).toContain("1 bis 99999");
      expect(build([e], { patch: (s) => (s.datev.companyPersonnelNumbers = true) }).problems).toEqual([]);
    });

    it("blocks when the month is not closed", () => {
      expect(messages(build([employeeInput({ closed: false })]))).toEqual(["Anna Becker: Der Monat ist noch nicht abgeschlossen."]);
    });

    it("blocks a month that has not ended, whatever the closings say", () => {
      const m = build([employeeInput()], { monthKey: "2026-02", todayKey: "2026-02-20" });
      expect(messages(m).join()).toContain("noch nicht abgelaufen");
      expect(build([employeeInput()], { monthKey: "2026-03", todayKey: "2026-02-20" }).problems).not.toEqual([]);
    });

    it("blocks a pending request that overlaps the month, not one that does not", () => {
      const pending = (from: string, to: string) => employeeInput({ pendingAbsences: [{ kind: "VACATION", fromKey: from, toKey: to }] });
      expect(messages(build([pending("2026-01-28", "2026-02-03")])).join()).toContain("nicht entschieden");
      expect(build([pending("2026-02-02", "2026-02-03")]).problems).toEqual([]);
    });

    it("blocks an open entry and names the day", () => {
      const m = build([employeeInput({ days: monthDays("2026-01", { "2026-01-14": { hasOpenAnomaly: true } }) })]);
      expect(messages(m).join()).toContain("14.01.2026");
    });

    it("blocks hourly work without a wage type, but not for salaried people", () => {
      const days = monthDays("2026-01", { "2026-01-05": { workedHours: 8 } });
      const hourly = employeeInput({ paidHourly: true, days });
      expect(messages(build([hourly], { patch: (s) => (s.wageTypes.worked = "") })).join()).toContain("keine Lohnart");
      expect(build([employeeInput({ days })], { patch: (s) => (s.wageTypes.worked = "") }).problems).toEqual([]);
    });

    it("blocks an overtime payout without a wage type", () => {
      const e = employeeInput({ overtimeBookings: [{ kind: "PAYOUT", dayKey: "2026-01-20", minutes: -60 }] });
      expect(messages(build([e], { patch: (s) => (s.wageTypes.overtimePayout = "") })).join()).toContain("Überstundenauszahlung");
    });

    it("asks for the mapping only of kinds that occur", () => {
      const e = employeeInput({ days: monthDays("2026-01", { "2026-01-05": absent("VACATION", {}, 8) }) });
      const m = build([e], { patch: (s) => ((s.absences.VACATION.lugKey = ""), (s.absences.SICK.lugKey = "")) });
      expect(messages(m).filter((x) => x.includes("Ausfallschlüssel"))).toEqual([
        "Urlaub kommt im Monat vor (Anna Becker): Der Ausfallschlüssel fehlt in den Einstellungen.",
      ]);
    });

    it("asks LODAS for key and wage type, csv for the wage type, the overview for nothing", () => {
      const e = employeeInput({ days: monthDays("2026-01", { "2026-01-05": absent("VACATION", {}, 8) }) });
      const blank = (s: ReturnType<typeof settingsFor>) => {
        s.absences.VACATION.lodasKey = "";
        s.absences.VACATION.wageType = "";
      };
      expect(messages(build([e], { target: "datev-lodas", patch: blank }))[0]).toContain("der LODAS-Schlüssel und die Lohnart fehlen");
      expect(messages(build([e], { target: "csv", patch: blank }))[0]).toContain("Die Lohnart fehlt");
      expect(build([e], { target: "overview", patch: blank }).problems).toEqual([]);
    });

    it("blocks vacation Lohn und Gehalt cannot take as a fraction", () => {
      const e = employeeInput({ days: monthDays("2026-01", { "2026-01-05": { ...absent("VACATION", {}, 3), workedHours: 5 } }) });
      expect(messages(build([e])).join()).toContain("ganzen oder halben Tag");
    });
  });
});
