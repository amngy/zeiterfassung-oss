import { describe, expect, it } from "vitest";
import { closedMonthMessage, monthKeysBetween } from "./month-closing";

describe("monthKeysBetween", () => {
  it("lists every month of the range, across a year end", () => {
    expect(monthKeysBetween("2026-11-15", "2027-02-01")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
    expect(monthKeysBetween("2026-03-01", "2026-03-31")).toEqual(["2026-03"]);
  });
});

describe("closedMonthMessage", () => {
  /** A fake db whose November 2026 is closed; records the months it was asked about. */
  function db() {
    const asked: string[][] = [];
    return {
      asked,
      monthClosing: {
        findFirst: async ({ where }: { where: { month: { in: Date[] } } }) => {
          const keys = where.month.in.map((d) => d.toISOString().slice(0, 7));
          asked.push(keys);
          return keys.includes("2026-11") ? { month: new Date("2026-11-01T00:00:00Z") } : null;
        },
      },
    };
  }

  it("refuses a change that touches the closed month", async () => {
    const d = db();
    const msg = await closedMonthMessage(d as never, "u", "2026-10-30", "2026-11-02");
    expect(msg).toMatch(/^November 2026 ist abgeschlossen\./);
  });

  it("does not count an entry ending at midnight as reaching into the next month", async () => {
    const d = db();
    // 31 Oct 22:00 – 1 Nov 00:00 Berlin (CET, UTC+1)
    const msg = await closedMonthMessage(d as never, "u", new Date("2026-10-31T21:00:00Z"), new Date("2026-10-31T23:00:00Z"));
    expect(msg).toBeNull();
    expect(d.asked[0]).toEqual(["2026-10"]);
  });

  it("checks only the start month of an open entry", async () => {
    const d = db();
    expect(await closedMonthMessage(d as never, "u", new Date("2026-11-03T08:00:00Z"), null)).not.toBeNull();
    expect(d.asked[0]).toEqual(["2026-11"]);
  });
});
