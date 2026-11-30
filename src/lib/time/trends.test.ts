import { describe, expect, it } from "vitest";
import { weeklyTrendPoints } from "./trends";
import type { AbsenceEffect, DaySummary } from "./types";

const H = 3_600_000;

function day(date: string, o: { worked?: number; expected?: number; absence?: AbsenceEffect; credit?: number }): DaySummary {
  const worked = (o.worked ?? 0) * H;
  const expected = (o.expected ?? 8) * H;
  const credit = (o.credit ?? 0) * H;
  return {
    date,
    workedMs: worked,
    presenceMs: worked,
    breakMs: 0,
    autoBreakMs: 0,
    unfinishedBreakMs: 0,
    expectedMs: expected,
    absenceMs: credit,
    absence: o.absence ?? null,
    balanceMs: worked + credit - expected,
    isRunning: false,
    hasOpenAnomaly: false,
    isEmpty: worked === 0,
    isWorkingDay: true,
    segments: [],
  };
}

const weeks = [
  { week: 1, from: "2026-01-05", to: "2026-01-11" },
  { week: 2, from: "2026-01-12", to: "2026-01-18" },
  { week: 3, from: "2026-01-19", to: "2026-01-25" },
];

describe("weeklyTrendPoints", () => {
  it("sums each week, runs the balance and absence totals on, and stops at today", () => {
    const days = [
      day("2026-01-05", { worked: 9 }),
      day("2026-01-06", { worked: 8 }),
      day("2026-01-07", { absence: { kind: "VACATION", fraction: 1 }, credit: 8 }),
      day("2026-01-08", { absence: { kind: "SICK", fraction: 0.5 }, worked: 4, credit: 4 }),
      day("2026-01-12", { worked: 7 }),
      day("2026-01-13", { worked: 8 }),
    ];
    const [w1, w2, w3] = weeklyTrendPoints(weeks, days, "2026-01-13");
    expect(w1).toMatchObject({
      workedH: 21,
      absenceH: 12,
      expectedH: 32,
      balanceCumH: 1,
      absenceDays: { vacation: 1, sick: 0.5, other: 0 },
      absenceCumDays: 1.5,
      partial: false,
    });
    // The running week: figures so far, flagged partial; the balance runs on.
    expect(w2).toMatchObject({ workedH: 15, expectedH: 16, balanceCumH: 0, absenceCumDays: 1.5, partial: true });
    expect(w3).toBeNull();
  });

  it("counts an unpaid day off as an absence day although it owes no hours", () => {
    const unpaid = { ...day("2026-01-05", { expected: 0, absence: { kind: "UNPAID_LEAVE", fraction: 1 } }) };
    const [w1] = weeklyTrendPoints(weeks, [unpaid], "2026-01-11");
    expect(w1?.absenceDays).toEqual({ vacation: 0, sick: 0, other: 1 });
  });

  it("does not count leave on a holiday, nor an hours-based release, as an absence day", () => {
    const onHoliday = day("2026-01-06", { expected: 0, absence: { kind: "VACATION", fraction: 1 } });
    const doctor = day("2026-01-07", { worked: 6, credit: 2, absence: { kind: "SPECIAL_LEAVE", fraction: 0, hoursMs: 2 * H } });
    const [w1] = weeklyTrendPoints(weeks, [onHoliday, doctor], "2026-01-11");
    expect(w1?.absenceCumDays).toBe(0);
    expect(w1?.absenceH).toBe(2);
  });
});
