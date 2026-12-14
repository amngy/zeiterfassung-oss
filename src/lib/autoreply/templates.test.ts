import { describe, expect, it } from "vitest";
import type { PlannedBlock } from "./plan";
import {
  buildReplyTexts,
  buildScheduledReply,
  DEFAULT_TEMPLATES,
  escapeHtml,
  formatReplyDate,
  htmlToText,
  PLACEHOLDERS,
  renderLines,
  replySubject,
  templateText,
} from "./templates";

const block: PlannedBlock = {
  startUtc: new Date("2026-12-20T23:00:00Z"),
  endUtc: new Date("2026-12-27T23:00:00Z"),
  firstDayKey: "2026-12-21",
  lastDayKey: "2026-12-24",
  returnDayKey: "2026-12-28",
  neutral: false,
  substituteUserId: "u2",
  forward: false,
  absenceIds: ["a1"],
};
const bea = { name: "Bea Beispiel", substitute: { name: "Karl Vertretung", email: "karl@firma.de" }, note: null };

describe("dates", () => {
  it("German and English", () => {
    expect(formatReplyDate("2026-12-24", "de")).toBe("24.12.2026");
    expect(formatReplyDate("2026-12-04", "en")).toBe("4 December 2026");
    expect(formatReplyDate("2027-03-01", "en")).toBe("1 March 2027");
  });
  it("nothing for a bad key", () => {
    expect(formatReplyDate("24.12.2026", "de")).toBe("");
  });
});

describe("renderLines", () => {
  const values = { name: "Bea", bis: "24.12.2026", zurueck: "28.12.2026", vertretung: "", vertretungEmail: "" };
  it("fills placeholders", () => {
    expect(renderLines("Bis {bis}, zurück {zurueck}. {name}", values)).toEqual(["Bis 24.12.2026, zurück 28.12.2026. Bea"]);
  });
  it("drops a line with an empty placeholder", () => {
    expect(renderLines("Hallo\nVertretung: {vertretung} ({vertretungEmail})\nTschüss", values)).toEqual(["Hallo", "Tschüss"]);
  });
  it("drops empty lines and trims", () => {
    expect(renderLines("  a  \n\n\n b ", values)).toEqual(["a", "b"]);
  });
  it("keeps an unknown placeholder as typed", () => {
    expect(renderLines("Hallo {foo}", values)).toEqual(["Hallo {foo}"]);
  });
  it("accepts CRLF", () => {
    expect(renderLines("a\r\nb", values)).toEqual(["a", "b"]);
  });
});

describe("escaping", () => {
  it("escapes every HTML character", () => {
    expect(escapeHtml(`<b>"Tom" & 'Jerry'</b>`)).toBe("&lt;b&gt;&quot;Tom&quot; &amp; &#39;Jerry&#39;&lt;/b&gt;");
  });

  it("never lets a name or a note through as HTML", () => {
    const t = buildReplyTexts({
      block,
      people: { name: `<script>alert(1)</script>`, substitute: { name: `"><img src=x onerror=1>`, email: "k@firma.de" }, note: `<a href="http://x">team</a>` },
      language: "de",
    });
    for (const html of [t.internalHtml, t.externalHtml]) {
      expect(html).not.toContain("<script");
      expect(html).not.toContain("<img");
      expect(html).not.toContain("<a ");
      expect(html).toContain("&lt;script&gt;");
    }
  });

  it("a template written by an admin cannot bring HTML either", () => {
    const t = buildReplyTexts({
      block,
      people: bea,
      language: "de",
      overrides: { vacation: { de: { internal: "<b>Hallo</b> {name}", external: "x" } } },
    });
    expect(t.internalHtml).toBe("<p>&lt;b&gt;Hallo&lt;/b&gt; Bea Beispiel</p>");
  });
});

describe("buildReplyTexts", () => {
  it("German vacation text with dates and the substitute", () => {
    const t = buildReplyTexts({ block, people: bea, language: "de" });
    expect(t.plainTextInternal).toContain("im Urlaub");
    expect(t.plainTextInternal).toContain("24.12.2026");
    expect(t.plainTextInternal).toContain("28.12.2026");
    expect(t.plainTextInternal).toContain("Karl Vertretung (karl@firma.de)");
    expect(t.plainTextInternal).toContain("Bea Beispiel");
    expect(t.subject).toBe("Abwesenheitsnotiz");
  });

  it("both languages: German first, a blank line, then English", () => {
    const t = buildReplyTexts({ block, people: bea, language: "both" });
    const [de, en] = t.plainTextExternal.split("\n\n");
    expect(de).toContain("im Urlaub");
    expect(en).toContain("on leave until 24 December 2026");
    expect(en).toContain("28 December 2026");
    expect(t.internalHtml).toContain("<p><br></p>");
    expect(t.subject).toBe("Abwesenheitsnotiz / Out of office");
  });

  it("English only", () => {
    const t = buildReplyTexts({ block, people: bea, language: "en" });
    expect(t.plainTextInternal).not.toContain("Guten Tag");
    expect(t.subject).toBe("Out of office");
  });

  it("the neutral text never says vacation", () => {
    const t = buildReplyTexts({ block: { ...block, neutral: true }, people: bea, language: "both" });
    const all = `${t.internalHtml} ${t.externalHtml} ${t.plainTextInternal}`.toLowerCase();
    expect(all).not.toContain("urlaub");
    expect(all).not.toContain("leave");
    expect(all).not.toContain("krank");
    expect(all).not.toContain("sick");
    expect(all).toContain("nicht erreichbar");
    expect(all).toContain("not available");
  });

  it("drops the substitute line without a substitute", () => {
    const t = buildReplyTexts({ block, people: { ...bea, substitute: null }, language: "de" });
    expect(t.plainTextInternal).not.toContain("Vertretung");
    expect(t.plainTextInternal).not.toContain("dringenden");
    expect(t.plainTextInternal).toContain("im Urlaub");
  });

  it("appends the note as one escaped line", () => {
    const t = buildReplyTexts({ block, people: { ...bea, note: "Team: team@firma.de & Co" }, language: "de" });
    expect(t.plainTextInternal.endsWith("Team: team@firma.de & Co")).toBe(true);
    expect(t.internalHtml.endsWith("<p>Team: team@firma.de &amp; Co</p>")).toBe(true);
  });

  it("overrides replace the default per language and field", () => {
    const t = buildReplyTexts({
      block,
      people: bea,
      language: "both",
      overrides: { vacation: { en: { external: "Out until {bis}." } } },
    });
    expect(t.plainTextExternal).toContain("Out until 24 December 2026.");
    // The rest stays default.
    expect(t.plainTextInternal).toContain("I am on leave until 24 December 2026");
    expect(t.plainTextExternal).toContain("im Urlaub");
  });

  it("has no placeholder for the absence type, a note or the sick-note flag", () => {
    expect([...PLACEHOLDERS].sort()).toEqual(["bis", "name", "vertretung", "vertretungEmail", "zurueck"]);
    for (const name of ["vacation", "neutral"] as const) {
      for (const lang of ["de", "en"] as const) {
        for (const field of ["internal", "external"] as const) {
          const used = [...DEFAULT_TEMPLATES[name][lang][field].matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
          for (const u of used) expect(PLACEHOLDERS as readonly string[]).toContain(u);
        }
      }
    }
  });
});

describe("buildScheduledReply", () => {
  it("takes the window from the block and the plain text for the audience", () => {
    const all = buildScheduledReply({ block, people: bea, language: "de", audience: "all" });
    expect(all.startUtc).toEqual(block.startUtc);
    expect(all.endUtc).toEqual(block.endUtc);
    expect(all.externalAudience).toBe("all");
    const none = buildScheduledReply({ block, people: bea, language: "de", audience: "none", overrides: { vacation: { de: { external: "Extern {name}", internal: "Intern {name}" } } } });
    expect(none.plainText).toBe("Intern Bea Beispiel");
    const ext = buildScheduledReply({ block, people: bea, language: "de", audience: "contactsOnly", overrides: { vacation: { de: { external: "Extern {name}", internal: "Intern {name}" } } } });
    expect(ext.plainText).toBe("Extern Bea Beispiel");
  });
});

describe("templateText and helpers", () => {
  it("falls back to the default for blank overrides", () => {
    expect(templateText({ vacation: { de: { internal: "  " } } }, "vacation", "de", "internal")).toBe(DEFAULT_TEMPLATES.vacation.de.internal);
    expect(templateText(null, "neutral", "en", "external")).toBe(DEFAULT_TEMPLATES.neutral.en.external);
  });
  it("subject per language", () => {
    expect(replySubject("de")).toBe("Abwesenheitsnotiz");
  });
  it("htmlToText strips tags and wrappers", () => {
    expect(htmlToText("<html><head><style>p{}</style></head><body><p>A &amp; B</p><p>C<br>D</p></body></html>")).toBe("A & B\nC\nD");
  });
});
