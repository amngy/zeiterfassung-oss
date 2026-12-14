import { describe, expect, it } from "vitest";
import { currentFingerprint, isInert, matchesFingerprint, replyFingerprint } from "./fingerprint";
import type { CurrentReply, ScheduledReply } from "./types";

const reply: ScheduledReply = {
  startUtc: new Date("2026-12-20T23:00:00Z"),
  endUtc: new Date("2026-12-27T23:00:00Z"),
  subject: "Abwesenheitsnotiz",
  internalHtml: "<p>Intern</p><p>Zeile 2</p>",
  externalHtml: "<p>Extern</p>",
  plainText: "Extern",
  externalAudience: "all",
};

/** What Exchange hands back: the same text in a wrapper, whitespace changed. */
const exchangeCurrent: CurrentReply = {
  status: "scheduled",
  startUtc: new Date("2026-12-20T23:00:00Z"),
  endUtc: new Date("2026-12-27T23:00:00Z"),
  internalHtml: "<html>\r\n<head><style>p {margin:0}</style></head>\r\n<body><p>Intern</p>\r\n<p>Zeile 2</p></body></html>",
  externalHtml: "<html><body><p>Extern</p></body></html>",
  externalAudience: "all",
};

describe("fingerprint", () => {
  it("is a sha256 hex string", () => {
    expect(replyFingerprint("graph", reply)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("changes with each part of the reply", () => {
    const base = replyFingerprint("graph", reply);
    expect(replyFingerprint("graph", { ...reply, startUtc: new Date("2026-12-21T23:00:00Z") })).not.toBe(base);
    expect(replyFingerprint("graph", { ...reply, endUtc: new Date("2026-12-28T23:00:00Z") })).not.toBe(base);
    expect(replyFingerprint("graph", { ...reply, internalHtml: "<p>Anders</p>" })).not.toBe(base);
    expect(replyFingerprint("graph", { ...reply, externalHtml: "<p>Anders</p>" })).not.toBe(base);
    expect(replyFingerprint("graph", { ...reply, externalAudience: "none" })).not.toBe(base);
  });

  it("does not change with the subject (Graph has none)", () => {
    expect(replyFingerprint("graph", { ...reply, subject: "Anderes" })).toBe(replyFingerprint("graph", reply));
  });

  it("recognises what Exchange returns for what the app wrote", () => {
    expect(currentFingerprint("graph", exchangeCurrent)).toBe(replyFingerprint("graph", reply));
    expect(matchesFingerprint("graph", exchangeCurrent, replyFingerprint("graph", reply))).toBe(true);
  });

  it("a reply edited by hand does not match", () => {
    const edited = { ...exchangeCurrent, internalHtml: "<p>Intern</p><p>Zeile 2 und mehr</p>" };
    expect(matchesFingerprint("graph", edited, replyFingerprint("graph", reply))).toBe(false);
  });

  it("a moved window does not match", () => {
    const moved = { ...exchangeCurrent, endUtc: new Date("2026-12-28T23:00:00Z") };
    expect(matchesFingerprint("graph", moved, replyFingerprint("graph", reply))).toBe(false);
  });

  it("Gmail compares the plain text, whitespace collapsed", () => {
    const gmail: CurrentReply = { status: "scheduled", startUtc: reply.startUtc, endUtc: reply.endUtc, plainText: "Extern\r\n", externalAudience: "all" };
    expect(matchesFingerprint("google", gmail, replyFingerprint("google", reply))).toBe(true);
    expect(matchesFingerprint("google", { ...gmail, plainText: "Etwas anderes" }, replyFingerprint("google", reply))).toBe(false);
  });

  it("nothing matches without a stored fingerprint, and off or always-on replies have none", () => {
    expect(matchesFingerprint("graph", exchangeCurrent, null)).toBe(false);
    expect(currentFingerprint("graph", { status: "disabled" })).toBeNull();
    expect(currentFingerprint("graph", { status: "alwaysEnabled", internalHtml: "x" })).toBeNull();
  });
});

describe("isInert", () => {
  const now = new Date("2026-12-28T08:00:00Z");
  it("a disabled reply is inert", () => {
    expect(isInert({ status: "disabled" }, now)).toBe(true);
  });
  it("a scheduled reply that is over is inert", () => {
    expect(isInert({ status: "scheduled", startUtc: new Date("2026-12-01T00:00:00Z"), endUtc: new Date("2026-12-10T00:00:00Z") }, now)).toBe(true);
  });
  it("a scheduled reply that waits or runs is not", () => {
    expect(isInert({ status: "scheduled", startUtc: new Date("2026-12-30T00:00:00Z"), endUtc: new Date("2027-01-05T00:00:00Z") }, now)).toBe(false);
    expect(isInert({ status: "scheduled", startUtc: new Date("2026-12-20T00:00:00Z"), endUtc: new Date("2027-01-05T00:00:00Z") }, now)).toBe(false);
  });
  it("an always-on reply is not", () => {
    expect(isInert({ status: "alwaysEnabled" }, now)).toBe(false);
  });
});
