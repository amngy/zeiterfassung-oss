import { describe, expect, it } from "vitest";
import { backoffMs, cronSkips, errorCode, forwardStep, replyStep, stateKind } from "./reconcile";
import { AutoReplyError } from "./types";

const now = new Date("2026-12-21T08:00:00Z");
const min = (n: number) => new Date(now.getTime() + n * 60_000);
const none = { fingerprint: null, startUtc: null, endUtc: null };
const written = (fp: string, endInMin = 5000) => ({ fingerprint: fp, startUtc: min(-60), endUtc: min(endInMin) });

describe("backoff", () => {
  it("10 minutes, 1 hour, then 6 hours", () => {
    expect(backoffMs(1)).toBe(10 * 60_000);
    expect(backoffMs(2)).toBe(60 * 60_000);
    expect(backoffMs(3)).toBe(6 * 60 * 60_000);
    expect(backoffMs(4)).toBe(6 * 60 * 60_000);
    expect(backoffMs(99)).toBe(6 * 60 * 60_000);
    expect(backoffMs(0)).toBe(10 * 60_000);
  });
});

describe("errorCode", () => {
  it("keeps stage, status and code, never a message", () => {
    expect(errorCode(new AutoReplyError("apply", 403, "ErrorAccessDenied"))).toBe("apply.403.ErrorAccessDenied");
    expect(errorCode(new AutoReplyError("read", null, "ETIMEDOUT"))).toBe("read.net.ETIMEDOUT");
  });
  it("anything else is internal, whatever its message says", () => {
    expect(errorCode(new Error("mailbox anna@firma.de not found"))).toBe("internal");
    expect(errorCode("x")).toBe("internal");
  });
  it("is cut at 100 characters", () => {
    expect(errorCode(new AutoReplyError("apply", 400, "x".repeat(500))).length).toBe(100);
  });
});

describe("replyStep", () => {
  const base = { stored: none, storedState: null, now, manualRecheckDue: true } as const;

  it("nothing wanted, nothing written: nothing", () => {
    expect(replyStep({ ...base, desired: null })).toBe("none");
  });

  it("wanted and not written: write", () => {
    expect(replyStep({ ...base, desired: "f1" })).toBe("write");
  });

  it("wanted and already written: no provider call", () => {
    expect(replyStep({ ...base, desired: "f1", stored: written("f1"), storedState: "ACTIVE" })).toBe("none");
    expect(replyStep({ ...base, desired: "f1", stored: written("f1"), storedState: "SCHEDULED" })).toBe("none");
    // A failure of the forwarding step does not make the reply be written again.
    expect(replyStep({ ...base, desired: "f1", stored: written("f1"), storedState: "ERROR" })).toBe("none");
  });

  it("wanted but different: write", () => {
    expect(replyStep({ ...base, desired: "f2", stored: written("f1"), storedState: "ACTIVE" })).toBe("write");
  });

  it("nothing wanted but ours is in the mailbox: clear", () => {
    expect(replyStep({ ...base, desired: null, stored: written("f1"), storedState: "ACTIVE" })).toBe("clear");
  });

  it("nothing wanted and our window is over: just forget, no provider call", () => {
    expect(replyStep({ ...base, desired: null, stored: written("f1", -1), storedState: "ACTIVE" })).toBe("forget");
  });

  it("a reply set by hand is looked at again only when due", () => {
    const manual = { ...base, stored: written("f1"), storedState: "MANUAL" } as const;
    expect(replyStep({ ...manual, desired: "f1", manualRecheckDue: false })).toBe("wait-manual");
    expect(replyStep({ ...manual, desired: "f1", manualRecheckDue: true })).toBe("write");
    expect(replyStep({ ...manual, desired: "f2", manualRecheckDue: false })).toBe("wait-manual");
    expect(replyStep({ ...manual, desired: null, manualRecheckDue: false })).toBe("wait-manual");
    expect(replyStep({ ...manual, desired: null, manualRecheckDue: true })).toBe("clear");
  });

  it("manual with our window over is forgotten, not rechecked", () => {
    expect(replyStep({ ...base, desired: null, stored: written("f1", -5), storedState: "MANUAL", manualRecheckDue: false })).toBe("forget");
  });
});

describe("forwardStep", () => {
  it("no rule wanted, none there", () => {
    expect(forwardStep({ wantTo: null, haveRuleId: null, haveTo: null })).toBe("none");
  });
  it("rule wanted, none there: add", () => {
    expect(forwardStep({ wantTo: "k@firma.de", haveRuleId: null, haveTo: null })).toBe("add");
  });
  it("rule there and still wanted: unchanged", () => {
    expect(forwardStep({ wantTo: "K@firma.de", haveRuleId: "r1", haveTo: "k@FIRMA.de" })).toBe("unchanged");
  });
  it("another substitute: replace", () => {
    expect(forwardStep({ wantTo: "x@firma.de", haveRuleId: "r1", haveTo: "k@firma.de" })).toBe("replace");
  });
  it("no longer wanted (block over, unticked, cancelled): remove", () => {
    expect(forwardStep({ wantTo: null, haveRuleId: "r1", haveTo: "k@firma.de" })).toBe("remove");
  });
});

describe("stateKind", () => {
  const fp = { fingerprint: "f", startUtc: min(-60), endUtc: min(60) };
  it("running, waiting, over, nothing", () => {
    expect(stateKind({ written: fp, manual: false, error: false, now })).toBe("ACTIVE");
    expect(stateKind({ written: { ...fp, startUtc: min(30) }, manual: false, error: false, now })).toBe("SCHEDULED");
    expect(stateKind({ written: { ...fp, endUtc: min(-1) }, manual: false, error: false, now })).toBe("CLEARED");
    expect(stateKind({ written: none, manual: false, error: false, now })).toBe("CLEARED");
  });
  it("error beats manual beats the rest", () => {
    expect(stateKind({ written: fp, manual: true, error: false, now })).toBe("MANUAL");
    expect(stateKind({ written: fp, manual: true, error: true, now })).toBe("ERROR");
  });
});

describe("cronSkips", () => {
  it("waits for the backoff of an error", () => {
    expect(cronSkips({ reason: "cron", state: "ERROR", nextAttemptAt: min(5), now })).toBe(true);
    expect(cronSkips({ reason: "cron", state: "ERROR", nextAttemptAt: min(-5), now })).toBe(false);
    expect(cronSkips({ reason: "cron", state: "ERROR", nextAttemptAt: null, now })).toBe(false);
  });
  it("a user action or an admin always runs", () => {
    for (const reason of ["absence", "profile", "admin", "policy"]) {
      expect(cronSkips({ reason, state: "ERROR", nextAttemptAt: min(5), now })).toBe(false);
    }
  });
  it("a reply set by hand does not hold the cron back (the forwarding rule must still start and end)", () => {
    expect(cronSkips({ reason: "cron", state: "MANUAL", nextAttemptAt: min(30), now })).toBe(false);
  });
});
