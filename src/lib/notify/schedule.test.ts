import { describe, expect, it } from "vitest";
import { berlinHour, digestDayKey, digestDue, overdueCutoff } from "./schedule";
import { bearerMatches } from "./cron-auth";
import { cronConfigured, cronSecret } from "./mail-env";

describe("digest timing", () => {
  it("is due from the configured Berlin hour on (summer and winter time)", () => {
    // 2026-07-01 04:59 UTC = 06:59 Berlin (CEST), 05:00 UTC = 07:00.
    expect(digestDue(new Date("2026-07-01T04:59:00Z"), 7)).toBe(false);
    expect(digestDue(new Date("2026-07-01T05:00:00Z"), 7)).toBe(true);
    // 2026-12-07 05:59 UTC = 06:59 Berlin (CET).
    expect(digestDue(new Date("2026-12-07T05:59:00Z"), 7)).toBe(false);
    expect(digestDue(new Date("2026-12-07T06:00:00Z"), 7)).toBe(true);
    expect(berlinHour(new Date("2026-12-07T23:30:00Z"))).toBe(0);
  });
  it("one day key per Berlin day", () => {
    expect(digestDayKey(new Date("2026-12-07T22:59:00Z"))).toBe("2026-12-07");
    expect(digestDayKey(new Date("2026-12-07T23:00:00Z"))).toBe("2026-12-08");
  });
});

describe("overdueCutoff", () => {
  it("counts working days back and skips weekends", () => {
    // Thursday 2026-12-10, 3 working days back is Monday 2026-12-07.
    expect(overdueCutoff(new Date("2026-12-10T10:00:00Z"), 3).toISOString()).toBe("2026-12-06T23:00:00.000Z");
    // Monday 2026-12-07, 3 working days back is Wednesday 2026-12-02.
    expect(overdueCutoff(new Date("2026-12-07T10:00:00Z"), 3).toISOString()).toBe("2026-12-01T23:00:00.000Z");
  });
});

describe("cron secret", () => {
  const long = "x".repeat(32);
  it("is unset, too short or long enough", () => {
    expect(cronSecret({})).toBeNull();
    expect(cronSecret({ CRON_SECRET: "short" })).toBeNull();
    expect(cronSecret({ CRON_SECRET: "x".repeat(31) })).toBeNull();
    expect(cronSecret({ CRON_SECRET: `  ${long}  ` })).toBe(long);
    expect(cronConfigured({ CRON_SECRET: long })).toBe(true);
    expect(cronConfigured({})).toBe(false);
  });
  it("compares the bearer header", () => {
    expect(bearerMatches(`Bearer ${long}`, long)).toBe(true);
    expect(bearerMatches(`Bearer ${long}x`, long)).toBe(false);
    expect(bearerMatches(`Bearer ${"y".repeat(32)}`, long)).toBe(false);
    expect(bearerMatches(long, long)).toBe(false);
    expect(bearerMatches("bearer " + long, long)).toBe(false);
    expect(bearerMatches("Bearer ", long)).toBe(false);
    expect(bearerMatches(null, long)).toBe(false);
  });
});
