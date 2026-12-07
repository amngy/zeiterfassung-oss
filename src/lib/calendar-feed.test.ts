import { describe, expect, it } from "vitest";
import { ABSENCE_KINDS } from "@/lib/time";
import {
  absenceLabel,
  addYearToKey,
  buildApiPayload,
  buildIcs,
  escapeIcsText,
  eventUid,
  feedWindow,
  foldIcsLine,
  mergeSpells,
  validateApiRange,
  type FeedSpell,
} from "./calendar-feed";

const NOW = new Date("2026-12-07T10:15:30.000Z");

function spell(over: Partial<FeedSpell> = {}): FeedSpell {
  return {
    userId: "u1",
    name: "Max Mustermann",
    start: "2026-12-14",
    end: "2026-12-18",
    label: "abwesend",
    ...over,
  };
}

describe("absenceLabel", () => {
  it("never yields anything but abwesend when the setting is off", () => {
    for (const type of ABSENCE_KINDS) expect(absenceLabel(type, false)).toBe("abwesend");
  });

  it("only vacation can be called Urlaub, every other type stays abwesend", () => {
    for (const type of ABSENCE_KINDS) {
      expect(absenceLabel(type, true)).toBe(type === "VACATION" ? "Urlaub" : "abwesend");
    }
  });

  it("covers every AbsenceType of the schema", async () => {
    const { AbsenceType } = await import("@/generated/prisma/enums");
    expect(Object.values(AbsenceType).sort()).toEqual([...ABSENCE_KINDS].sort());
    for (const type of Object.values(AbsenceType)) {
      expect(absenceLabel(type, true) === "Urlaub").toBe(type === "VACATION");
    }
  });
});

describe("mergeSpells", () => {
  it("merges overlapping and directly adjacent spells with the same label", () => {
    const merged = mergeSpells([
      spell({ start: "2026-12-14", end: "2026-12-16" }),
      spell({ start: "2026-12-17", end: "2026-12-18" }), // adjacent
      spell({ start: "2026-12-18", end: "2026-12-22" }), // overlapping
    ]);
    expect(merged).toEqual([spell({ start: "2026-12-14", end: "2026-12-22" })]);
  });

  it("keeps a gap of one day apart", () => {
    expect(
      mergeSpells([spell({ start: "2026-12-14", end: "2026-12-15" }), spell({ start: "2026-12-17", end: "2026-12-18" })]),
    ).toHaveLength(2);
  });

  it("does not merge across different labels or different people", () => {
    expect(
      mergeSpells([
        spell({ start: "2026-12-14", end: "2026-12-15", label: "Urlaub" }),
        spell({ start: "2026-12-16", end: "2026-12-18", label: "abwesend" }),
      ]),
    ).toHaveLength(2);
    expect(
      mergeSpells([spell({ userId: "u1" }), spell({ userId: "u2", name: "Erika Beispiel" })]),
    ).toHaveLength(2);
  });

  it("merges across a month and year boundary", () => {
    expect(
      mergeSpells([spell({ start: "2026-12-28", end: "2026-12-31" }), spell({ start: "2027-01-01", end: "2027-01-02" })]),
    ).toEqual([spell({ start: "2026-12-28", end: "2027-01-02" })]);
  });

  it("does not change its input", () => {
    const input = [spell({ start: "2026-12-14", end: "2026-12-15" }), spell({ start: "2026-12-16", end: "2026-12-17" })];
    mergeSpells(input);
    expect(input[0]!.end).toBe("2026-12-15");
  });
});

describe("escapeIcsText and foldIcsLine", () => {
  it("escapes backslash, semicolon, comma and newlines", () => {
    expect(escapeIcsText("a\\b;c,d\ne\r\nf")).toBe("a\\\\b\\;c\\,d\\ne\\nf");
  });

  it("folds at 75 octets without splitting umlauts", () => {
    const line = "SUMMARY:" + "Ä".repeat(60); // 8 + 120 octets
    const folded = foldIcsLine(line);
    const physical = folded.split("\r\n");
    expect(physical.length).toBeGreaterThan(1);
    for (const [i, p] of physical.entries()) {
      expect(new TextEncoder().encode(p).length).toBeLessThanOrEqual(75);
      if (i > 0) expect(p.startsWith(" ")).toBe(true);
    }
    // Unfolding gives the original back.
    expect(folded.replace(/\r\n /g, "")).toBe(line);
  });

  it("leaves a short line alone", () => {
    expect(foldIcsLine("BEGIN:VCALENDAR")).toBe("BEGIN:VCALENDAR");
  });
});

describe("buildIcs", () => {
  const ics = buildIcs([spell()], { calendarName: "Abwesenheiten Team", now: NOW });
  const lines = ics.split("\r\n");

  it("is a CRLF-terminated VCALENDAR 2.0 with the required properties", () => {
    expect(ics.endsWith("\r\n")).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    expect(lines[0]).toBe("BEGIN:VCALENDAR");
    expect(lines).toContain("VERSION:2.0");
    expect(lines).toContain("CALSCALE:GREGORIAN");
    expect(lines).toContain("METHOD:PUBLISH");
    expect(lines.some((l) => l.startsWith("PRODID:"))).toBe(true);
    expect(lines).toContain("X-WR-CALNAME:Abwesenheiten Team");
    expect(lines.at(-2)).toBe("END:VCALENDAR");
  });

  it("writes all-day events with an exclusive end", () => {
    expect(lines).toContain("DTSTART;VALUE=DATE:20261214");
    expect(lines).toContain("DTEND;VALUE=DATE:20261219");
    expect(lines).toContain("DTSTAMP:20261207T101530Z");
    expect(lines).toContain("TRANSP:TRANSPARENT");
    expect(lines).toContain("SUMMARY:Max Mustermann (abwesend)");
  });

  it("rolls the exclusive end over month and year ends", () => {
    const out = buildIcs([spell({ start: "2026-12-30", end: "2026-12-31" })], { calendarName: "X", now: NOW });
    expect(out).toContain("DTEND;VALUE=DATE:20270101\r\n");
  });

  it("keeps umlauts, escapes names and folds long summaries", () => {
    const out = buildIcs([spell({ name: "Jürgen Müller-Lüdenscheidt, Dr.; Ä".repeat(3) })], {
      calendarName: "X",
      now: NOW,
    });
    for (const line of out.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    const unfolded = out.replace(/\r\n /g, "");
    expect(unfolded).toContain("SUMMARY:Jürgen Müller-Lüdenscheidt\\, Dr.\\; Ä");
  });

  it("uses a hashed UID, not the user id", () => {
    const uid = lines.find((l) => l.startsWith("UID:"))!;
    expect(uid).toMatch(/^UID:[0-9a-f]{32}@zeiterfassung$/);
    expect(uid).not.toContain("u1");
    expect(eventUid(spell())).toBe(eventUid(spell()));
    expect(eventUid(spell())).not.toBe(eventUid(spell({ userId: "u2" })));
    expect(eventUid(spell())).not.toBe(eventUid(spell({ start: "2026-12-15" })));
  });

  it("merges before writing events", () => {
    const out = buildIcs(
      [spell({ start: "2026-12-14", end: "2026-12-15" }), spell({ start: "2026-12-16", end: "2026-12-18" })],
      { calendarName: "X", now: NOW },
    );
    expect(out.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  });

  it("an empty feed is still a valid calendar", () => {
    const out = buildIcs([], { calendarName: "X", now: NOW });
    expect(out).not.toContain("VEVENT");
    expect(out.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
  });

  it("reveals neither type nor note of a sick absence", () => {
    // What the loader does: the type only ever goes through absenceLabel.
    const row = { type: "SICK", note: "Grippe, Dr. Meier", sickNoteOnFile: true, hours: null, status: "APPROVED" };
    const out = buildIcs(
      [spell({ label: absenceLabel(row.type, true) })],
      { calendarName: "Abwesenheiten Team", now: NOW },
    );
    for (const secret of ["SICK", "Krank", "krank", "Grippe", "Meier", "AU", "CATEGORIES", "DESCRIPTION", "APPROVED", "Urlaub"]) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain("(abwesend)");
  });
});

describe("buildApiPayload", () => {
  it("returns merged spells with name, period and label only", () => {
    const body = buildApiPayload(
      [spell({ start: "2026-12-14", end: "2026-12-15" }), spell({ start: "2026-12-16", end: "2026-12-18" })],
      "2026-12-01",
      "2026-12-31",
    );
    expect(body).toEqual({
      from: "2026-12-01",
      to: "2026-12-31",
      absences: [{ name: "Max Mustermann", start: "2026-12-14", end: "2026-12-18", label: "abwesend" }],
    });
  });
});

describe("window", () => {
  it("runs from 30 days back to 12 months ahead", () => {
    expect(feedWindow("2026-12-07")).toEqual({ from: "2026-11-07", to: "2027-12-07" });
  });

  it("handles a leap day", () => {
    expect(addYearToKey("2028-02-29")).toBe("2029-02-28");
  });
});

describe("validateApiRange", () => {
  it("accepts a valid range, including a single day and 366 days", () => {
    expect(validateApiRange("2026-12-01", "2026-12-01")).toEqual({ ok: true, from: "2026-12-01", to: "2026-12-01" });
    expect(validateApiRange("2026-01-01", "2027-01-01").ok).toBe(true); // 366 days
  });

  it("rejects 367 days, inverted ranges, missing and malformed dates", () => {
    expect(validateApiRange("2026-01-01", "2027-01-02").ok).toBe(false);
    expect(validateApiRange("2026-12-02", "2026-12-01").ok).toBe(false);
    expect(validateApiRange(null, "2026-12-01").ok).toBe(false);
    expect(validateApiRange("2026-12-01", null).ok).toBe(false);
    expect(validateApiRange("2026-12-1", "2026-12-31").ok).toBe(false);
    expect(validateApiRange("2026-02-30", "2026-03-05").ok).toBe(false);
    expect(validateApiRange("2026-13-01", "2026-13-02").ok).toBe(false);
    expect(validateApiRange("2026-12-01T00:00", "2026-12-31").ok).toBe(false);
  });
});
