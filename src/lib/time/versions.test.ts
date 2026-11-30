import { describe, expect, it } from "vitest";
import { versionOn } from "./versions";
import { averageWorkingDaysPerWeek } from "./schedule";
import { fullTimeSchedule } from "./test-helpers";

describe("versionOn — the value in force on a day", () => {
  const versions = [
    { effectiveFrom: "2000-01-01", value: "old" },
    { effectiveFrom: "2026-12-01", value: "new" },
  ];
  it("keeps the past on the version it was rated with", () => {
    expect(versionOn(versions, "2026-11-30")).toBe("old");
    expect(versionOn(versions, "2026-12-01")).toBe("new");
    expect(versionOn(versions, "2027-03-01")).toBe("new");
  });
  it("is undefined before the first version (caller falls back to the default)", () => {
    expect(versionOn(versions, "1999-12-31")).toBeUndefined();
    expect(versionOn([], "2026-01-01")).toBeUndefined();
  });
});

describe("averageWorkingDaysPerWeek — a mid-year change counts from its date", () => {
  it("is 5 for a plain 5-day year", () => {
    expect(averageWorkingDaysPerWeek(fullTimeSchedule(), 2026)).toBe(5);
  });
  it("averages a switch from 5 to 4 days on 1 July (BAG 9 AZR 53/14)", () => {
    const schedules = [
      ...fullTimeSchedule(),
      ...fullTimeSchedule({ mon: 8, tue: 8, wed: 8, thu: 8, fri: 0, sat: 0, sun: 0 }, "2026-07-01"),
    ];
    const avg = averageWorkingDaysPerWeek(schedules, 2026);
    // 181 days at 5, 184 days at 4.
    expect(avg).toBeCloseTo((181 * 5 + 184 * 4) / 365, 10);
    // 30 days at a 5-day week → ≈ 27 days that year.
    expect(Math.round(((30 * avg) / 5) * 2) / 2).toBe(27);
  });
  it("is 0 without any schedule", () => {
    expect(averageWorkingDaysPerWeek([], 2026)).toBe(0);
  });
});
