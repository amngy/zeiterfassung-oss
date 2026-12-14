import { describe, expect, it } from "vitest";
import { planAutoReply, planBlocks, type PlanAbsence, type PlanOptions } from "./plan";
import { weekdayOfKey } from "@/lib/time";

// Monday to Friday, minus the holidays below (Christmas 2026 and Easter 2027).
const HOLIDAYS = new Set(["2026-12-25", "2026-12-26", "2027-01-01", "2027-03-26", "2027-03-29"]);
const isWorkingDay = (k: string) => {
  const wd = weekdayOfKey(k);
  return wd !== "sat" && wd !== "sun" && !HOLIDAYS.has(k);
};

const opts = (over: Partial<PlanOptions> = {}): PlanOptions => ({
  now: new Date("2026-12-14T10:00:00Z"),
  types: ["VACATION", "SICK", "CHILD_SICK", "TRAINING"],
  vacationWording: true,
  lookAheadDays: 60,
  isWorkingDay,
  ...over,
});

let n = 0;
const absence = (over: Partial<PlanAbsence> & { fromKey: string; toKey: string }): PlanAbsence => ({
  id: `a${++n}`,
  type: "VACATION",
  status: "APPROVED",
  halfDayStart: false,
  halfDayEnd: false,
  hours: null,
  substituteUserId: null,
  forwardMail: false,
  ...over,
});

describe("planBlocks: start, end and return day", () => {
  it("starts at 00:00 Berlin of the first day and ends at 00:00 of the next working day", () => {
    const [b] = planBlocks([absence({ fromKey: "2026-12-21", toKey: "2026-12-24" })], opts());
    // 21 December 00:00 CET = 20 December 23:00 UTC; Christmas and the weekend are skipped: back on Monday 28th.
    expect(b!.startUtc.toISOString()).toBe("2026-12-20T23:00:00.000Z");
    expect(b!.endUtc.toISOString()).toBe("2026-12-27T23:00:00.000Z");
    expect(b!.firstDayKey).toBe("2026-12-21");
    expect(b!.lastDayKey).toBe("2026-12-24");
    expect(b!.returnDayKey).toBe("2026-12-28");
  });

  it("uses summer time in summer", () => {
    const [b] = planBlocks([absence({ fromKey: "2027-07-05", toKey: "2027-07-09" })], opts());
    expect(b!.startUtc.toISOString()).toBe("2027-07-04T22:00:00.000Z");
    expect(b!.endUtc.toISOString()).toBe("2027-07-11T22:00:00.000Z");
    expect(b!.returnDayKey).toBe("2027-07-12");
  });

  it("a first half day starts the reply at noon", () => {
    const [b] = planBlocks([absence({ fromKey: "2026-12-21", toKey: "2026-12-22", halfDayStart: true })], opts());
    expect(b!.startUtc.toISOString()).toBe("2026-12-21T11:00:00.000Z");
  });

  it("a last half day ends the reply at noon and is the return day", () => {
    const [b] = planBlocks([absence({ fromKey: "2026-12-21", toKey: "2026-12-23", halfDayEnd: true })], opts());
    expect(b!.endUtc.toISOString()).toBe("2026-12-23T11:00:00.000Z");
    expect(b!.returnDayKey).toBe("2026-12-23");
    // {bis} names the last whole day away, not the half day.
    expect(b!.lastDayKey).toBe("2026-12-22");
  });

  it("a single half day keeps its own day as the last day", () => {
    const [b] = planBlocks([absence({ fromKey: "2026-12-22", toKey: "2026-12-22", halfDayEnd: true })], opts());
    expect(b!.lastDayKey).toBe("2026-12-22");
    expect(b!.returnDayKey).toBe("2026-12-22");
  });

  it("a Friday absence returns on Monday", () => {
    const [b] = planBlocks([absence({ fromKey: "2026-12-18", toKey: "2026-12-18" })], opts());
    expect(b!.returnDayKey).toBe("2026-12-21");
  });
});

describe("planBlocks: merging", () => {
  it("merges spells that touch", () => {
    const blocks = planBlocks(
      [absence({ fromKey: "2026-12-21", toKey: "2026-12-22" }), absence({ fromKey: "2026-12-23", toKey: "2026-12-24" })],
      opts(),
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.lastDayKey).toBe("2026-12-24");
    expect(blocks[0]!.absenceIds).toHaveLength(2);
  });

  it("merges across a weekend", () => {
    const blocks = planBlocks(
      [absence({ fromKey: "2027-01-04", toKey: "2027-01-08" }), absence({ fromKey: "2027-01-11", toKey: "2027-01-12" })],
      opts(),
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.firstDayKey).toBe("2027-01-04");
    expect(blocks[0]!.lastDayKey).toBe("2027-01-12");
  });

  it("merges across a holiday and a weekend", () => {
    const blocks = planBlocks(
      [absence({ fromKey: "2026-12-21", toKey: "2026-12-24" }), absence({ fromKey: "2026-12-28", toKey: "2026-12-30" })],
      opts(),
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.returnDayKey).toBe("2026-12-31");
  });

  it("does not merge when a working day lies between", () => {
    const blocks = planBlocks(
      [absence({ fromKey: "2026-12-21", toKey: "2026-12-22" }), absence({ fromKey: "2026-12-24", toKey: "2026-12-24" })],
      opts(),
    );
    expect(blocks).toHaveLength(2);
    // The reply ends on the working day between and starts again after it.
    expect(blocks[0]!.endUtc.toISOString()).toBe("2026-12-22T23:00:00.000Z");
  });

  it("does not merge across a half day: the employee works that morning or afternoon", () => {
    const afterHalfEnd = planBlocks(
      [absence({ fromKey: "2026-12-21", toKey: "2026-12-22", halfDayEnd: true }), absence({ fromKey: "2026-12-23", toKey: "2026-12-24" })],
      opts(),
    );
    expect(afterHalfEnd).toHaveLength(2);
    const beforeHalfStart = planBlocks(
      [absence({ fromKey: "2026-12-21", toKey: "2026-12-22" }), absence({ fromKey: "2026-12-23", toKey: "2026-12-24", halfDayStart: true })],
      opts(),
    );
    expect(beforeHalfStart).toHaveLength(2);
  });

  it("merges overlapping spells (sick leave inside vacation) and takes the later end", () => {
    const blocks = planBlocks(
      [
        absence({ fromKey: "2027-01-04", toKey: "2027-01-15" }),
        absence({ type: "SICK", fromKey: "2027-01-06", toKey: "2027-01-08" }),
      ],
      opts(),
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.lastDayKey).toBe("2027-01-15");
    expect(blocks[0]!.neutral).toBe(true);
  });

  it("splits at a different substitute", () => {
    const blocks = planBlocks(
      [
        absence({ fromKey: "2027-01-04", toKey: "2027-01-08", substituteUserId: "u1" }),
        absence({ fromKey: "2027-01-11", toKey: "2027-01-15", substituteUserId: "u2" }),
      ],
      opts(),
    );
    expect(blocks).toHaveLength(2);
    expect(blocks.map((b) => b.substituteUserId)).toEqual(["u1", "u2"]);
    // The first ends exactly when the second starts (Monday 00:00).
    expect(blocks[0]!.endUtc.getTime()).toBe(blocks[1]!.startUtc.getTime());
  });

  it("splits at a different forwarding choice", () => {
    const blocks = planBlocks(
      [
        absence({ fromKey: "2027-01-04", toKey: "2027-01-08", substituteUserId: "u1", forwardMail: true }),
        absence({ fromKey: "2027-01-11", toKey: "2027-01-15", substituteUserId: "u1", forwardMail: false }),
      ],
      opts(),
    );
    expect(blocks).toHaveLength(2);
    expect(blocks.map((b) => b.forward)).toEqual([true, false]);
  });

  it("a block never runs into the next one that starts earlier than its own end", () => {
    const blocks = planBlocks(
      [
        absence({ fromKey: "2027-01-04", toKey: "2027-01-08", substituteUserId: "u1" }),
        absence({ fromKey: "2027-01-09", toKey: "2027-01-10", substituteUserId: "u2" }),
      ],
      opts(),
    );
    expect(blocks[0]!.endUtc.getTime()).toBeLessThanOrEqual(blocks[1]!.startUtc.getTime());
  });

  it("forwarding without a substitute is off", () => {
    const [b] = planBlocks([absence({ fromKey: "2027-01-04", toKey: "2027-01-08", forwardMail: true })], opts());
    expect(b!.forward).toBe(false);
  });
});

describe("planBlocks: which absences count", () => {
  it("ignores pending, rejected and cancelled absences", () => {
    for (const status of ["PENDING", "REJECTED", "CANCELLED"]) {
      expect(planBlocks([absence({ status, fromKey: "2027-01-04", toKey: "2027-01-08" })], opts())).toHaveLength(0);
    }
  });

  it("ignores hour-based absences", () => {
    expect(planBlocks([absence({ type: "TRAINING", hours: 2, fromKey: "2027-01-04", toKey: "2027-01-04" })], opts())).toHaveLength(0);
  });

  it("ignores kinds the policy does not enable", () => {
    expect(planBlocks([absence({ type: "UNPAID_LEAVE", fromKey: "2027-01-04", toKey: "2027-01-08" })], opts())).toHaveLength(0);
  });
});

describe("planBlocks: neutral wording", () => {
  it("vacation alone is not neutral", () => {
    expect(planBlocks([absence({ fromKey: "2027-01-04", toKey: "2027-01-08" })], opts())[0]!.neutral).toBe(false);
  });

  it("is neutral when vacation wording is off", () => {
    expect(planBlocks([absence({ fromKey: "2027-01-04", toKey: "2027-01-08" })], opts({ vacationWording: false }))[0]!.neutral).toBe(true);
  });

  it("is neutral for sick leave, child sick leave and training", () => {
    for (const type of ["SICK", "CHILD_SICK", "TRAINING"] as const) {
      expect(planBlocks([absence({ type, fromKey: "2027-01-04", toKey: "2027-01-08" })], opts())[0]!.neutral).toBe(true);
    }
  });

  it("one non-vacation day makes the whole merged block neutral", () => {
    const [b] = planBlocks(
      [absence({ fromKey: "2027-01-04", toKey: "2027-01-08" }), absence({ type: "SICK", fromKey: "2027-01-11", toKey: "2027-01-11" })],
      opts(),
    );
    expect(b!.neutral).toBe(true);
  });
});

describe("planAutoReply: which block is written", () => {
  const vacation = (from: string, to: string) => absence({ fromKey: from, toKey: to });

  it("takes the block that is running now", () => {
    const b = planAutoReply([vacation("2026-12-14", "2026-12-16"), vacation("2027-01-04", "2027-01-08")], opts());
    expect(b!.firstDayKey).toBe("2026-12-14");
  });

  it("takes the next block that starts within the look-ahead", () => {
    const b = planAutoReply([vacation("2027-01-04", "2027-01-08")], opts());
    expect(b!.firstDayKey).toBe("2027-01-04");
  });

  it("writes nothing for a block beyond the look-ahead", () => {
    expect(planAutoReply([vacation("2027-03-01", "2027-03-05")], opts({ lookAheadDays: 30 }))).toBeNull();
  });

  it("includes the last day of the look-ahead", () => {
    // 14 Dec + 21 days = 4 January.
    expect(planAutoReply([vacation("2027-01-04", "2027-01-08")], opts({ lookAheadDays: 21 }))).not.toBeNull();
    expect(planAutoReply([vacation("2027-01-04", "2027-01-08")], opts({ lookAheadDays: 20 }))).toBeNull();
  });

  it("ignores blocks that are over", () => {
    expect(planAutoReply([vacation("2026-12-01", "2026-12-04")], opts())).toBeNull();
  });

  it("a block whose last day was Friday still runs on the weekend", () => {
    const b = planAutoReply([vacation("2026-12-14", "2026-12-18")], opts({ now: new Date("2026-12-19T10:00:00Z") }));
    expect(b!.returnDayKey).toBe("2026-12-21");
  });

  it("is over at the return day", () => {
    expect(planAutoReply([vacation("2026-12-14", "2026-12-18")], opts({ now: new Date("2026-12-20T23:00:00Z") }))).toBeNull();
  });

  it("takes the earlier of two future blocks", () => {
    const b = planAutoReply([vacation("2027-02-01", "2027-02-05"), vacation("2027-01-04", "2027-01-08")], opts());
    expect(b!.firstDayKey).toBe("2027-01-04");
  });

  it("no absences, no block", () => {
    expect(planAutoReply([], opts())).toBeNull();
  });
});
