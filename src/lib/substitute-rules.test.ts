import { describe, expect, it } from "vitest";
import {
  DEFAULT_SUBSTITUTE_POLICY,
  normalizeSubstitutePolicy,
  substituteChange,
  substituteChangeable,
  substituteError,
  substituteMode,
  SUBSTITUTE_OFF_MESSAGE,
  SUBSTITUTE_REQUIRED_MESSAGE,
  SUBSTITUTE_SELF_MESSAGE,
  SUBSTITUTE_UNAVAILABLE_MESSAGE,
} from "./substitute-rules";

const good = { id: "b", active: true, anonymized: false };

describe("normalizeSubstitutePolicy", () => {
  it("defaults to required", () => {
    expect(DEFAULT_SUBSTITUTE_POLICY).toEqual({ vacation: "required" });
    expect(normalizeSubstitutePolicy(undefined)).toEqual({ vacation: "required" });
    expect(normalizeSubstitutePolicy({ vacation: "nonsense" })).toEqual({ vacation: "required" });
    expect(normalizeSubstitutePolicy("x")).toEqual({ vacation: "required" });
  });
  it("keeps a valid stored value", () => {
    expect(normalizeSubstitutePolicy({ vacation: "optional" })).toEqual({ vacation: "optional" });
    expect(normalizeSubstitutePolicy({ vacation: "off" })).toEqual({ vacation: "off" });
  });
});

describe("substituteMode", () => {
  it("is required for vacation only", () => {
    const p = { vacation: "required" as const };
    expect(substituteMode(p, "VACATION", 3)).toBe("required");
    for (const t of ["SICK", "CHILD_SICK", "SPECIAL_LEAVE", "TRAINING"] as const) {
      expect(substituteMode(p, t, 3), t).toBe("optional");
    }
  });
  it("is optional when nobody else is eligible", () => {
    expect(substituteMode({ vacation: "required" }, "VACATION", 0)).toBe("optional");
  });
  it("follows optional and off", () => {
    expect(substituteMode({ vacation: "optional" }, "VACATION", 3)).toBe("optional");
    expect(substituteMode({ vacation: "off" }, "VACATION", 3)).toBe("off");
    expect(substituteMode({ vacation: "off" }, "SICK", 3)).toBe("off");
  });
});

describe("substituteError", () => {
  const base = { absentUserId: "a", substituteUserId: "b", candidate: good };
  it("accepts an active colleague", () => {
    expect(substituteError({ ...base, mode: "required" })).toBeNull();
    expect(substituteError({ ...base, mode: "optional" })).toBeNull();
  });
  it("requires a choice only in required mode", () => {
    expect(substituteError({ ...base, mode: "required", substituteUserId: null })).toBe(SUBSTITUTE_REQUIRED_MESSAGE);
    expect(substituteError({ ...base, mode: "required", substituteUserId: undefined })).toBe(SUBSTITUTE_REQUIRED_MESSAGE);
    expect(substituteError({ ...base, mode: "optional", substituteUserId: null })).toBeNull();
    expect(substituteError({ ...base, mode: "off", substituteUserId: null })).toBeNull();
  });
  it("refuses a choice when the feature is off", () => {
    expect(substituteError({ ...base, mode: "off" })).toBe(SUBSTITUTE_OFF_MESSAGE);
  });
  it("refuses the absent person themselves", () => {
    expect(substituteError({ ...base, mode: "optional", substituteUserId: "a", candidate: { ...good, id: "a" } })).toBe(
      SUBSTITUTE_SELF_MESSAGE,
    );
  });
  it("refuses an unknown, inactive or anonymised person", () => {
    expect(substituteError({ ...base, mode: "optional", candidate: null })).toBe(SUBSTITUTE_UNAVAILABLE_MESSAGE);
    expect(substituteError({ ...base, mode: "optional", candidate: { ...good, active: false } })).toBe(SUBSTITUTE_UNAVAILABLE_MESSAGE);
    expect(substituteError({ ...base, mode: "optional", candidate: { ...good, anonymized: true } })).toBe(SUBSTITUTE_UNAVAILABLE_MESSAGE);
    expect(substituteError({ ...base, mode: "optional", candidate: { ...good, id: "other" } })).toBe(SUBSTITUTE_UNAVAILABLE_MESSAGE);
  });
});

describe("substituteChangeable", () => {
  it("allows pending and approved absences that have not ended", () => {
    expect(substituteChangeable({ status: "PENDING", toKey: "2026-12-20", todayKey: "2026-12-14" })).toBe(true);
    expect(substituteChangeable({ status: "APPROVED", toKey: "2026-12-14", todayKey: "2026-12-14" })).toBe(true);
  });
  it("refuses ended or closed absences", () => {
    expect(substituteChangeable({ status: "APPROVED", toKey: "2026-12-13", todayKey: "2026-12-14" })).toBe(false);
    for (const status of ["REJECTED", "CANCELLED"]) {
      expect(substituteChangeable({ status, toKey: "2027-01-01", todayKey: "2026-12-14" }), status).toBe(false);
    }
  });
});

describe("substituteChange", () => {
  it("undefined keeps, null or empty clears, an id sets", () => {
    expect(substituteChange(undefined)).toEqual({ kind: "keep" });
    expect(substituteChange(null)).toEqual({ kind: "clear" });
    expect(substituteChange("")).toEqual({ kind: "clear" });
    expect(substituteChange("u1")).toEqual({ kind: "set", userId: "u1" });
  });
});
