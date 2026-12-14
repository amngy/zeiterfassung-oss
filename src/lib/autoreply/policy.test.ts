import { describe, expect, it } from "vitest";
import {
  allowedForwardDomains,
  DEFAULT_AUTOREPLY_POLICY,
  effectiveAudience,
  effectiveLanguage,
  emailDomain,
  forwardTargetAllowed,
  narrowerAudience,
  normalizeAutoReplyPolicy,
  normalizeDomain,
  replyEnabled,
} from "./policy";

describe("normalizeAutoReplyPolicy", () => {
  it("returns the defaults for nothing or garbage", () => {
    for (const v of [undefined, null, 5, "x", [], {}]) expect(normalizeAutoReplyPolicy(v)).toEqual(DEFAULT_AUTOREPLY_POLICY);
  });

  it("the defaults are those of the issue", () => {
    const d = DEFAULT_AUTOREPLY_POLICY;
    expect(d.mode).toBe("optIn");
    expect(d.types).toEqual(["VACATION", "SICK", "CHILD_SICK", "SPECIAL_LEAVE", "EDUCATION_LEAVE", "TRAINING", "BUSINESS_TRIP"]);
    expect(d.vacationWording).toBe(true);
    expect(d.maxExternalAudience).toBe("all");
    expect(d.lookAheadDays).toBe(60);
    expect(d.defaultLanguage).toBe("both");
    expect(d.forwardingAllowed).toBe(true);
    expect(d.allowedForwardDomains).toEqual([]);
    expect(d.templates).toBeNull();
  });

  it("keeps valid values and drops invalid ones", () => {
    const p = normalizeAutoReplyPolicy({
      mode: "optOut",
      types: ["VACATION", "NOPE", "SICK"],
      vacationWording: false,
      maxExternalAudience: "contactsOnly",
      lookAheadDays: 14.7,
      defaultLanguage: "en",
      forwardingAllowed: false,
      allowedForwardDomains: ["Firma.DE", "@tochter.de", "kaputt", 5, "firma.de"],
    });
    expect(p.mode).toBe("optOut");
    expect(p.types).toEqual(["VACATION", "SICK"]);
    expect(p.vacationWording).toBe(false);
    expect(p.maxExternalAudience).toBe("contactsOnly");
    expect(p.lookAheadDays).toBe(14);
    expect(p.defaultLanguage).toBe("en");
    expect(p.forwardingAllowed).toBe(false);
    expect(p.allowedForwardDomains).toEqual(["firma.de", "tochter.de"]);
  });

  it("clamps the look-ahead", () => {
    expect(normalizeAutoReplyPolicy({ lookAheadDays: -5 }).lookAheadDays).toBe(0);
    expect(normalizeAutoReplyPolicy({ lookAheadDays: 9999 }).lookAheadDays).toBe(365);
    expect(normalizeAutoReplyPolicy({ lookAheadDays: "7" }).lookAheadDays).toBe(60);
  });

  it("an unknown mode is opt-in", () => {
    expect(normalizeAutoReplyPolicy({ mode: "always" }).mode).toBe("optIn");
  });

  it("keeps the type order of the catalogue and an empty list", () => {
    expect(normalizeAutoReplyPolicy({ types: ["SICK", "VACATION"] }).types).toEqual(["VACATION", "SICK"]);
    expect(normalizeAutoReplyPolicy({ types: [] }).types).toEqual([]);
  });

  it("normalises templates: trims, drops blanks and unknown names", () => {
    const p = normalizeAutoReplyPolicy({
      templates: { vacation: { de: { internal: "  Hallo\r\nWelt  ", external: "   " }, fr: { internal: "x" } }, other: {} },
    });
    expect(p.templates).toEqual({ vacation: { de: { internal: "Hallo\nWelt" } } });
    expect(normalizeAutoReplyPolicy({ templates: { vacation: {} } }).templates).toBeNull();
  });

  it("cuts a template at the maximum length", () => {
    const p = normalizeAutoReplyPolicy({ templates: { neutral: { en: { internal: "x".repeat(5000) } } } });
    expect(p.templates!.neutral!.en!.internal).toHaveLength(2000);
  });
});

describe("replyEnabled", () => {
  it("opt-in needs a yes", () => {
    expect(replyEnabled({ mode: "optIn" }, { enabled: null })).toBe(false);
    expect(replyEnabled({ mode: "optIn" }, { enabled: false })).toBe(false);
    expect(replyEnabled({ mode: "optIn" }, { enabled: true })).toBe(true);
  });
  it("opt-out needs no no", () => {
    expect(replyEnabled({ mode: "optOut" }, { enabled: null })).toBe(true);
    expect(replyEnabled({ mode: "optOut" }, { enabled: true })).toBe(true);
    expect(replyEnabled({ mode: "optOut" }, { enabled: false })).toBe(false);
  });
});

describe("audience and language", () => {
  it("the employee may narrow, never widen", () => {
    expect(effectiveAudience({ maxExternalAudience: "all" }, { externalAudience: null })).toBe("all");
    expect(effectiveAudience({ maxExternalAudience: "all" }, { externalAudience: "none" })).toBe("none");
    expect(effectiveAudience({ maxExternalAudience: "contactsOnly" }, { externalAudience: "all" })).toBe("contactsOnly");
    expect(effectiveAudience({ maxExternalAudience: "contactsOnly" }, { externalAudience: null })).toBe("contactsOnly");
    expect(narrowerAudience("none", "all")).toBe("none");
  });
  it("language follows the policy unless chosen", () => {
    expect(effectiveLanguage({ defaultLanguage: "both" }, { language: null })).toBe("both");
    expect(effectiveLanguage({ defaultLanguage: "both" }, { language: "de" })).toBe("de");
  });
});

describe("forwarding domains", () => {
  it("emailDomain", () => {
    expect(emailDomain("Anna@Firma.DE")).toBe("firma.de");
    expect(emailDomain("no-at-sign")).toBeNull();
    expect(emailDomain("@firma.de")).toBeNull();
    expect(emailDomain("a@")).toBeNull();
    expect(normalizeDomain("localhost")).toBeNull();
  });

  it("the admin's list wins; without one the domain of the sender is used", () => {
    expect(allowedForwardDomains({ allowedForwardDomains: ["a.de", "b.de"] }, "x@firma.de")).toEqual(["a.de", "b.de"]);
    expect(allowedForwardDomains({ allowedForwardDomains: [] }, "no-reply@Firma.DE")).toEqual(["firma.de"]);
  });

  it("no list and no sender: forwarding is blocked", () => {
    expect(allowedForwardDomains({ allowedForwardDomains: [] }, null)).toEqual([]);
    expect(forwardTargetAllowed("a@firma.de", [])).toBe(false);
  });

  it("matches the domain exactly and case-insensitively", () => {
    const domains = ["firma.de"];
    expect(forwardTargetAllowed("anna@firma.de", domains)).toBe(true);
    expect(forwardTargetAllowed("Anna@FIRMA.DE", domains)).toBe(true);
    expect(forwardTargetAllowed("anna@mail.firma.de", domains)).toBe(false);
    expect(forwardTargetAllowed("anna@firma.de.evil.com", domains)).toBe(false);
    expect(forwardTargetAllowed("anna@evilfirma.de", domains)).toBe(false);
    expect(forwardTargetAllowed("anna@gmail.com", domains)).toBe(false);
    expect(forwardTargetAllowed("not an address", domains)).toBe(false);
  });
});
