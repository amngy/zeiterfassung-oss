import { describe, expect, it } from "vitest";
import {
  BulkNoBreakError,
  selectNoBreakCandidates,
  validateNoBreakRange,
  type CandidateEntry,
  type NoBreakFilter,
} from "./bulk-no-break";
import { berlin } from "./time/test-helpers";
import type { AutoBreakPolicy } from "./time";

const ADMIN = "admin-1";
const ANNA = "anna-1";
const POLICY: AutoBreakPolicy = {
  enabled: true,
  fixedMinutes: 30,
  unfinishedBreakMinutes: 0,
  rules: { break1AfterHours: 6, break1Minutes: 30, break2AfterHours: 9, break2Minutes: 45 },
};

let seq = 0;
function entry(day: string, from: string, to: string, over: Partial<CandidateEntry> = {}, toDay = day): CandidateEntry {
  seq += 1;
  return {
    id: `e${seq}`,
    type: "WORK",
    start: berlin(day, from),
    end: berlin(toDay, to),
    source: "MANUAL",
    createdById: ADMIN,
    batchId: null,
    supersedesId: null,
    noBreak: false,
    ...over,
  };
}

function run(
  entries: CandidateEntry[],
  over: { filter?: NoBreakFilter; closed?: string[]; from?: string; to?: string } = {},
) {
  return selectNoBreakCandidates({
    entries,
    calc: { asOf: new Date("2026-12-14T10:00:00Z"), autoBreak: POLICY },
    userId: ANNA,
    fromKey: over.from ?? "2026-11-01",
    toKey: over.to ?? "2026-11-30",
    filter: over.filter ?? "admin",
    closedMonths: new Set(over.closed ?? []),
  });
}

describe("selectNoBreakCandidates", () => {
  it("lists an admin-entered shift with the deduction and the before/after hours", () => {
    const e = entry("2026-11-03", "08:00", "15:00");
    const { rows, skipped } = run([e]);
    expect(skipped).toEqual([]);
    expect(rows).toHaveLength(1);
    const r = rows[0]!;
    expect(r.dayKey).toBe("2026-11-03");
    expect(r.entryIds).toEqual([e.id]);
    expect(r.autoBreakMs).toBe(30 * 60_000);
    expect(r.workedMsBefore).toBe(6.5 * 3_600_000);
    expect(r.workedMsAfter).toBe(7 * 3_600_000);
    expect(r.adminEntered).toBe(true);
    expect(r.preselected).toBe(true);
    expect(r.shortBreakRecorded).toBe(false);
    expect(r.over6h).toBe(true);
    expect(r.over9h).toBe(false);
  });

  it("filters: admin leaves clocked shifts out, all includes them", () => {
    const clocked = entry("2026-11-03", "08:00", "15:00", { source: "CLOCK", createdById: ANNA });
    const own = entry("2026-11-04", "08:00", "15:00", { createdById: ANNA });
    const admin = entry("2026-11-05", "08:00", "15:00");
    const entries = [clocked, own, admin];

    const a = run(entries, { filter: "admin" });
    expect(a.rows.map((r) => r.dayKey)).toEqual(["2026-11-05"]);
    expect(a.skipped).toEqual([]);

    const all = run(entries, { filter: "all" });
    expect(all.rows.map((r) => r.dayKey)).toEqual(["2026-11-03", "2026-11-04", "2026-11-05"]);
    expect(all.rows.map((r) => r.adminEntered)).toEqual([false, false, true]);
  });

  it("labels the origin", () => {
    const rows = run(
      [
        entry("2026-11-03", "08:00", "15:00", { source: "CLOCK", createdById: ANNA }),
        entry("2026-11-04", "08:00", "15:00", { batchId: "b1" }),
        entry("2026-11-05", "08:00", "15:00", { supersedesId: "old" }),
        entry("2026-11-06", "08:00", "15:00"),
      ],
      { filter: "all" },
    ).rows;
    expect(rows.map((r) => r.origin)).toEqual(["Stempeluhr", "Nachtrag", "Korrektur", "Manuell"]);
  });

  it("labels a shift made of different origins as mixed", () => {
    const rows = run(
      [
        entry("2026-11-03", "08:00", "11:00", { source: "CLOCK", createdById: ANNA }),
        entry("2026-11-03", "11:15", "15:00"),
      ],
      { filter: "all" },
    ).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.origin).toBe("Gemischt");
    expect(rows[0]!.adminEntered).toBe(false);
    expect(rows[0]!.entryIds).toHaveLength(2);
  });

  it("does not preselect a shift with a short recorded break", () => {
    const e = entry("2026-11-03", "08:00", "15:00");
    const b: CandidateEntry = { ...entry("2026-11-03", "12:00", "12:10"), type: "BREAK" };
    const { rows } = run([e, b]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.shortBreakRecorded).toBe(true);
    expect(rows[0]!.recordedBreakMs).toBe(10 * 60_000);
    expect(rows[0]!.preselected).toBe(false);
    // only the WORK entry is touched
    expect(rows[0]!.entryIds).toEqual([e.id]);
  });

  it("skips a closed month", () => {
    const { rows, skipped } = run([entry("2026-11-03", "08:00", "15:00")], { closed: ["2026-11"] });
    expect(rows).toEqual([]);
    expect(skipped).toMatchObject([{ dayKey: "2026-11-03", reason: "Monat abgeschlossen" }]);
  });

  it("skips a shift that runs into a closed month", () => {
    const e = entry("2026-11-30", "20:00", "03:00", {}, "2026-12-01");
    const { rows, skipped } = run([e], { closed: ["2026-12"] });
    expect(rows).toEqual([]);
    expect(skipped[0]!.reason).toBe("Monat abgeschlossen");
  });

  it("skips running and unresolved open shifts", () => {
    const running = entry("2026-12-13", "20:00", "20:00", {}, "2026-12-13");
    running.end = null;
    const forgotten = entry("2026-11-10", "08:00", "08:00");
    forgotten.end = null;
    const { rows, skipped } = run([running, forgotten], { to: "2026-12-13", from: "2026-11-01" });
    expect(rows).toEqual([]);
    expect(skipped.map((s) => s.reason)).toEqual(["Noch offen", "Noch offen"]);
  });

  it("names an already confirmed shift instead of offering it", () => {
    const { rows, skipped } = run([entry("2026-11-03", "08:00", "15:00", { noBreak: true })]);
    expect(rows).toEqual([]);
    expect(skipped).toMatchObject([{ dayKey: "2026-11-03", reason: "Bereits als ohne Pause bestätigt" }]);
  });

  it("does not list shifts without a deduction", () => {
    const { rows, skipped } = run([
      entry("2026-11-03", "08:00", "13:00"), // 5 h, no break owed
      entry("2026-11-04", "08:00", "15:00", { noBreak: true }),
      { ...entry("2026-11-05", "08:00", "15:00"), type: "BREAK", end: berlin("2026-11-05", "08:30") },
    ]);
    expect(rows.map((r) => r.dayKey)).toEqual([]);
    expect(skipped.map((s) => s.dayKey)).toEqual(["2026-11-04"]);
  });

  it("flags over 9 h by recorded working time", () => {
    const { rows } = run([entry("2026-11-03", "07:00", "17:00")]);
    expect(rows[0]!.over6h).toBe(true);
    expect(rows[0]!.over9h).toBe(true);
    expect(rows[0]!.autoBreakMs).toBe(45 * 60_000);
  });

  it("maps both entries of a shift across midnight and attributes it to its start day", () => {
    const a = entry("2026-11-03", "18:00", "23:59");
    const b = entry("2026-11-04", "00:00", "02:00");
    const { rows } = run([a, b], { from: "2026-11-03", to: "2026-11-03" });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.dayKey).toBe("2026-11-03");
    expect(rows[0]!.entryIds.sort()).toEqual([a.id, b.id].sort());
    // outside the range the same shift is not offered
    expect(run([a, b], { from: "2026-11-04", to: "2026-11-04" }).rows).toEqual([]);
  });

  it("offers nothing for a person exempt from the automatic break", () => {
    const { rows } = selectNoBreakCandidates({
      entries: [entry("2026-11-03", "08:00", "15:00")],
      calc: { asOf: new Date("2026-12-14T10:00:00Z"), autoBreak: { ...POLICY, deductMissingBreak: false } },
      userId: ANNA,
      fromKey: "2026-11-01",
      toKey: "2026-11-30",
      filter: "admin",
      closedMonths: new Set(),
    });
    expect(rows).toEqual([]);
  });
});

describe("validateNoBreakRange", () => {
  const asOf = new Date("2026-12-14T10:00:00Z");
  it("accepts a past range", () => {
    expect(() => validateNoBreakRange("2026-11-01", "2026-12-13", asOf)).not.toThrow();
  });
  it("rejects from after to", () => {
    expect(() => validateNoBreakRange("2026-11-05", "2026-11-01", asOf)).toThrow(BulkNoBreakError);
  });
  it("rejects today and the future", () => {
    expect(() => validateNoBreakRange("2026-11-01", "2026-12-14", asOf)).toThrow(/zurückliegende/);
    expect(() => validateNoBreakRange("2026-11-01", "2027-01-01", asOf)).toThrow(BulkNoBreakError);
  });
  it("rejects more than 12 months", () => {
    expect(() => validateNoBreakRange("2025-12-01", "2026-12-13", asOf)).toThrow(/zu lang/);
    expect(() => validateNoBreakRange("2025-12-14", "2026-12-13", asOf)).not.toThrow();
  });
  it("rejects malformed keys", () => {
    expect(() => validateNoBreakRange("11.2026", "2026-12-01", asOf)).toThrow(BulkNoBreakError);
  });
});
