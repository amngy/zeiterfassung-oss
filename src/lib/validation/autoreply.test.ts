import { describe, expect, it } from "vitest";
import { DEFAULT_TEMPLATES } from "@/lib/autoreply/templates";
import { parseDomainList, templateFieldName, templatesToOverrides, unknownPlaceholders } from "./autoreply";

describe("unknownPlaceholders", () => {
  it("lists only unknown words", () => {
    expect(unknownPlaceholders("Hallo {name}, bis {bis}. {foo} {bar}")).toEqual(["{foo}", "{bar}"]);
    expect(unknownPlaceholders("kein Platzhalter")).toEqual([]);
  });
});

describe("parseDomainList", () => {
  it("normalises, dedupes and reports invalid entries", () => {
    const r = parseDomainList("Firma.de, firma.de; @partner.com\nnot a domain\n x");
    expect(r.domains).toContain("firma.de");
    expect(r.domains.filter((d) => d === "firma.de")).toHaveLength(1);
    expect(r.invalid.length).toBeGreaterThan(0);
  });
  it("empty text is empty", () => {
    expect(parseDomainList("  ")).toEqual({ domains: [], invalid: [] });
  });
});

describe("templates", () => {
  it("field names", () => {
    expect(templateFieldName("vacation", "de", "internal")).toBe("tpl_vacation_de_internal");
  });
  it("only changed texts become overrides", () => {
    const d = DEFAULT_TEMPLATES;
    const blank = { internal: "", external: "" };
    const posted = {
      vacation: { de: { internal: d.vacation.de.internal, external: "Neu\r\n" }, en: blank },
      neutral: { de: blank, en: blank },
    };
    expect(templatesToOverrides(posted, d)).toEqual({ vacation: { de: { external: "Neu" } } });
    posted.vacation.de.external = "";
    expect(templatesToOverrides(posted, d)).toBeNull();
  });
});
