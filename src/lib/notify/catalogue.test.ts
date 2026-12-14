import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ACTION_KEYS } from "@/lib/audit-format";
import {
  digestLine,
  kindAllowed,
  kindDef,
  kindsFor,
  kindsInSection,
  KINDS,
  mailFor,
  mayDetail,
  NO_DETAIL_TITLE,
  render,
  resolvePreference,
  type RenderTarget,
} from "./catalogue";

const ctx = { appName: "Zeiterfassung", name: "Anna", link: "https://app.example/abwesenheit" };
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const absence = (over: Partial<NonNullable<RenderTarget["absence"]>> = {}): NonNullable<RenderTarget["absence"]> => ({
  type: "VACATION",
  status: "APPROVED",
  startDate: day("2026-08-03"),
  endDate: day("2026-08-07"),
  hours: null,
  workingDaysCount: 5,
  ...over,
});

describe("catalogue", () => {
  it("has unique keys, every audit action and punch", () => {
    const keys = KINDS.map((k) => k.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const a of ACTION_KEYS) expect(kindDef(a), a).not.toBeNull();
    expect(kindDef("punch")?.behaviour).toBe(true);
  });

  it("covers every audit action written in src (a new action cannot be missing)", () => {
    const found = new Set<string>();
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const file = path.join(dir, name);
        if (statSync(file).isDirectory()) {
          if (name !== "generated") walk(file);
        } else if (/\.tsx?$/.test(name) && !name.endsWith(".test.ts")) {
          const text = readFileSync(file, "utf8");
          // `action: "x.y"`, and the branches of `action: cond ? "x.y" : "x.z"`.
          for (const m of text.matchAll(/\baction:\s*([^,]*?(?:"[a-z0-9.-]+"[^,]*?)+),/gi)) {
            for (const k of m[1]!.matchAll(/"([a-z0-9.-]+\.[a-z0-9.-]+)"/gi)) found.add(k[1]!);
          }
        }
      }
    };
    walk(path.join(process.cwd(), "src"));
    expect(found.size).toBeGreaterThan(40);
    expect([...found].filter((a) => !kindDef(a))).toEqual([]);
  });

  it("offers activity kinds to administrators only", () => {
    const employee = kindsFor("EMPLOYEE").map((k) => k.key);
    expect(employee).toContain("absence.decided");
    expect(employee).not.toContain("absence.vacation.request");
    expect(employee).not.toContain("punch");
    expect(employee).not.toContain("reminder.request_overdue");
    expect(kindsFor("ADMIN").length).toBeGreaterThan(employee.length);
    expect(kindAllowed(kindDef("punch")!, "EMPLOYEE")).toBe(false);
  });

  it("splits the page: an employee has only their own part, every audit action is in the admin part", () => {
    expect(kindsInSection("admin", "EMPLOYEE")).toEqual([]);
    const own = kindsInSection("own", "ADMIN");
    expect(own.map((k) => k.key)).toEqual(kindsFor("EMPLOYEE").map((k) => k.key));
    expect(own.every((k) => k.group === "personal" || k.group === "reminder")).toBe(true);
    const admin = kindsInSection("admin", "ADMIN");
    for (const key of ACTION_KEYS) expect(admin.map((k) => k.key)).toContain(key);
    expect(admin.some((k) => k.group === "personal" || k.group === "reminder")).toBe(false);
    expect(kindDef("reminder.request_overdue")!.group).toBe("adminReminder");
  });

  it("defaults: requests, withdrawals and sick days on, everything else off", () => {
    for (const k of ["absence.vacation.request", "absence.request", "correction.submit", "absence.withdraw", "absence.sick.record"]) {
      expect(kindDef(k)!.defaults).toEqual({ inApp: true, email: "IMMEDIATE" });
    }
    for (const k of ["month.close", "user.anonymize", "settings.general", "punch", "sso.login", "timeentry.correct"]) {
      expect(kindDef(k)!.defaults).toEqual({ inApp: false, email: "OFF" });
    }
    expect(kindDef("absence.decided")!.defaults).toEqual({ inApp: true, email: "IMMEDIATE" });
    expect(kindDef("entry.changed_by_admin")!.defaults).toEqual({ inApp: true, email: "IMMEDIATE" });
    expect(kindDef("leave.booked")!.defaults).toEqual({ inApp: true, email: "OFF" });
  });

  it("marks the requests actionable and the behaviour kinds with the works council hint", () => {
    expect(kindDef("absence.vacation.request")!.actionable).toBe(true);
    expect(kindDef("correction.submit")!.actionable).toBe(true);
    expect(kindDef("absence.approve")!.actionable).toBe(false);
    expect(kindDef("punch")!.behaviour).toBe(true);
    expect(kindDef("sso.login")!.behaviour).toBe(true);
    expect(kindDef("month.close")!.behaviour).toBe(false);
  });
});

describe("resolvePreference", () => {
  const stored = { inApp: false, email: "OFF" as const };
  it("uses the default without a stored choice", () => {
    expect(resolvePreference(kindDef("absence.decided")!, null, "EMPLOYEE")).toEqual({ inApp: true, email: "IMMEDIATE" });
  });
  it("uses the stored choice", () => {
    expect(resolvePreference(kindDef("absence.decided")!, stored, "EMPLOYEE")).toEqual(stored);
  });
  it("cannot switch a mandatory kind off, whatever is stored", () => {
    expect(kindDef("leave.notice")!.mandatory).toBe(true);
    expect(resolvePreference(kindDef("leave.notice")!, stored, "EMPLOYEE")).toEqual({ inApp: true, email: "IMMEDIATE" });
  });
  it("gives an employee nothing for an admin kind, even with a stored choice", () => {
    const on = { inApp: true, email: "IMMEDIATE" as const };
    expect(resolvePreference(kindDef("absence.vacation.request")!, on, "EMPLOYEE")).toEqual({ inApp: false, email: "OFF" });
    expect(resolvePreference(kindDef("absence.vacation.request")!, on, "ADMIN")).toEqual(on);
  });
});

describe("render", () => {
  it("absence decided, with the period and the days", () => {
    const r = render({ kind: "absence.decided", params: null }, { absence: absence() });
    expect(r.title).toBe("Urlaub genehmigt");
    expect(r.body).toContain("Mo, 03.08.2026 bis Fr, 07.08.2026");
    expect(r.href).toBe("/abwesenheit");
    expect(render({ kind: "absence.decided", params: null }, { absence: absence({ status: "REJECTED" }) }).title).toBe("Urlaub abgelehnt");
  });
  it("absence cancelled and changed by an admin", () => {
    expect(render({ kind: "absence.cancelled", params: null }, { absence: absence() }).title).toBe("Urlaub storniert");
    expect(render({ kind: "absence.changed_by_admin", params: { change: "recorded" } }, { absence: absence() }).title).toBe("Urlaub eingetragen");
    expect(render({ kind: "absence.changed_by_admin", params: { change: "corrected" } }, { absence: absence() }).title).toBe("Urlaub geändert");
  });
  it("correction decided", () => {
    const r = render(
      { kind: "correction.decided", params: null },
      { correction: { status: "REJECTED", proposedType: "WORK", proposedStart: new Date("2026-08-03T06:00:00Z"), proposedEnd: new Date("2026-08-03T14:30:00Z"), decisionNote: "geheim" } },
    );
    expect(r.title).toBe("Korrekturantrag abgelehnt");
    expect(r.body).toContain("08:00 bis 16:30 Uhr (Arbeit)");
    // The decision note is never part of the in-app text.
    expect(JSON.stringify(r)).not.toContain("geheim");
    expect(r.href).toBe("/zeiten");
  });
  it("entry changed, leave booked, leave notice, reminders", () => {
    expect(render({ kind: "entry.changed_by_admin", params: { change: "corrected", day: "2026-08-03" } }, {}).body).toContain("Mo, 03.08.2026");
    expect(render({ kind: "entry.changed_by_admin", params: { change: "batch", from: "2026-08-03", to: "2026-08-07" } }, {}).title).toBe("Zeiten nachgetragen");
    expect(render({ kind: "leave.booked", params: { year: 2026, change: "book" } }, {}).title).toBe("Urlaubskonto gebucht");
    expect(render({ kind: "leave.booked", params: { year: 2026, change: "reverse" } }, {}).title).toBe("Urlaubsbuchung storniert");
    expect(render({ kind: "leave.notice", params: { year: 2026 } }, {}).title).toContain("Resturlaub 2026");
    expect(render({ kind: "reminder.open_entry", params: { day: "2026-08-03" } }, {}).body).toContain("03.08.2026");
    expect(render({ kind: "reminder.minijob", params: { count: 2 } }, {}).body).toContain("2 Einträge");
    expect(render({ kind: "reminder.request_overdue", params: { absences: 1, corrections: 2 } }, {}).href).toBe("/admin/abwesenheiten");
    expect(render({ kind: "reminder.remote_punch_review", params: { count: 1 } }, {}).href).toBe("/admin/korrekturen");
  });
  it("every personal kind renders an internal link", () => {
    for (const k of KINDS.filter((k) => k.audience === "all")) {
      const r = render({ kind: k.key, params: { change: "book", year: 2026, count: 1, day: "2026-08-03" } }, { absence: absence() });
      expect(r.href.startsWith("/") && !r.href.startsWith("//"), k.key).toBe(true);
      expect(r.title.length).toBeGreaterThan(0);
    }
  });
  it("falls back to a neutral line when the target is gone", () => {
    for (const kind of ["absence.decided", "absence.cancelled", "absence.changed_by_admin", "correction.decided"]) {
      const r = render({ kind, params: null }, { absence: null, correction: null });
      expect(r.body, kind).toBe("Der zugehörige Eintrag ist nicht mehr vorhanden.");
      expect(r.href.startsWith("/")).toBe(true);
    }
    const a = render({ kind: "absence.vacation.request", params: null }, { audit: null });
    expect(a.title).toBe("Urlaub beantragt");
    expect(a.body).toContain("nicht mehr vorhanden");
  });
  it("an activity item uses the audit label, the actor and the subject", () => {
    const r = render(
      { kind: "absence.vacation.request", params: null },
      { actorName: "Anna Becker", audit: { action: "absence.vacation.request", subjectName: "Anna Becker", targetType: "Absence", targetId: "x" } },
    );
    expect(r.title).toBe("Urlaub beantragt");
    expect(r.body).toBe("von Anna Becker, betrifft Anna Becker");
    expect(r.href).toBe("/admin/abwesenheiten");
    expect(render({ kind: "punch", params: { event: "CLOCK_IN" } }, { actorName: "Anna Becker" }).body).toBe("Anna Becker: eingestempelt");
  });
});

describe("mail", () => {
  it("decided absence uses the existing template", () => {
    const m = mailFor({ kind: "absence.decided", params: null }, { absence: absence() }, ctx);
    expect(m.subject).toBe("Zeiterfassung: Antrag genehmigt");
    expect(m.text).toContain("Zeitraum: Mo, 03.08.2026 bis Fr, 07.08.2026");
    expect(m.text).toContain("https://app.example/abwesenheit");
  });
  it("decided correction keeps the decision note in the mail", () => {
    const m = mailFor(
      { kind: "correction.decided", params: null },
      { correction: { status: "APPROVED", proposedType: null, proposedStart: null, proposedEnd: null, decisionNote: "Passt." } },
      ctx,
    );
    expect(m.text).toContain("Anmerkung der Verwaltung: Passt.");
  });
  it("sick absences never put details into a mail", () => {
    for (const type of ["SICK", "CHILD_SICK"]) {
      const t = { absence: absence({ type }) };
      for (const kind of ["absence.decided", "absence.cancelled", "absence.changed_by_admin"]) {
        expect(mayDetail({ kind, params: null }, t)).toBe(false);
        const m = mailFor({ kind, params: null }, t, ctx);
        expect(m.subject).toBe("Zeiterfassung: Neue Meldung");
        expect(m.text).toContain("Neue Meldung in der Zeiterfassung");
        expect(m.text).toContain(ctx.link);
        expect(m.text).not.toMatch(/Krank|Kind krank|03\.08|Zeitraum/);
      }
      expect(digestLine({ kind: "absence.decided", params: null }, t)).toEqual({ title: NO_DETAIL_TITLE });
    }
  });
  it("sick-related kinds never put details into a mail", () => {
    for (const action of ["absence.sick.record", "absence.admin.sick", "absence.sicknote.confirm", "absence.creditback"]) {
      expect(kindDef(action)!.mailDetail, action).toBe(false);
      const t: RenderTarget = {
        actorName: "Anna Becker",
        audit: { action, subjectName: "Anna Becker", targetType: "Absence", targetId: "a" },
      };
      const m = mailFor({ kind: action, params: null }, t, ctx);
      expect(m.text).not.toContain("Anna Becker");
      expect(m.text).toContain("Neue Meldung in der Zeiterfassung");
    }
  });
  it("other kinds get the generic mail with the title and the link", () => {
    const m = mailFor({ kind: "entry.changed_by_admin", params: { change: "removed", day: "2026-08-03" } }, {}, ctx);
    expect(m.subject).toBe("Zeiterfassung: Zeiteintrag entfernt");
    expect(m.text).toContain("03.08.2026");
  });
  it("the leave notice mail names the year", () => {
    expect(mailFor({ kind: "leave.notice", params: { year: 2026 } }, {}, ctx).subject).toContain("Resturlaub 2026");
  });
});

describe("absence.substitute", () => {
  const assigned = { kind: "absence.substitute", params: { event: "assigned", from: "2026-12-22", to: "2027-01-02", person: "u1" } };
  const target: RenderTarget = { personName: "Max Muster" };

  it("is a personal kind, on by default, with mail detail", () => {
    const def = kindDef("absence.substitute")!;
    expect(def.label).toBe("Als Vertretung eingetragen oder ausgetragen");
    expect(def.audience).toBe("all");
    expect(def.group).toBe("personal");
    expect(def.defaults).toEqual({ inApp: true, email: "IMMEDIATE" });
    expect(def.mailDetail).toBe(true);
    expect(def.mandatory).toBe(false);
  });

  it("renders each event with the dates and the absent person", () => {
    const r = render(assigned, target);
    expect(r.title).toBe("Vertretung eingetragen");
    expect(r.body).toBe("Sie sind vom 22.12.2026 bis 02.01.2027 als Vertretung für Max Muster eingetragen.");
    expect(r.href).toBe("/abwesenheit");
    expect(render({ ...assigned, params: { ...assigned.params, from: "2026-12-22", to: "2026-12-22" } }, target).body).toContain("am 22.12.2026");
    expect(render({ ...assigned, params: { ...assigned.params, event: "changed" } }, target).body).toBe(
      "Der Zeitraum Ihrer Vertretung für Max Muster ist jetzt vom 22.12.2026 bis 02.01.2027.",
    );
    expect(render({ ...assigned, params: { ...assigned.params, event: "removed" } }, target).body).toContain("nicht mehr als Vertretung für Max Muster");
    expect(render({ ...assigned, params: { ...assigned.params, event: "cancelled" } }, target).body).toContain("wurde storniert");
    const gone = render({ kind: "absence.substitute", params: { event: "unavailable", from: "2026-12-22", to: "2027-01-02" } }, {});
    expect(gone.title).toBe("Vertretung nicht mehr verfügbar");
    expect(gone.body).toBe(
      "Ihre Vertretung für Ihre Abwesenheit vom 22.12.2026 bis 02.01.2027 ist nicht mehr verfügbar. Bitte wählen Sie eine neue Vertretung.",
    );
  });

  it("copes with a missing name and bad params", () => {
    expect(render(assigned, {}).body).toContain("eine Kollegin oder einen Kollegen");
    expect(render({ kind: "absence.substitute", params: null }, {}).title).toBe("Vertretung");
    expect(render({ kind: "absence.substitute", params: { event: "assigned", from: "x" } }, target).body).toBe(
      "Sie sind als Vertretung für Max Muster eingetragen.",
    );
  });

  it("never names the absence type, the note or the sick note, in text or mail", () => {
    // The notification points at no absence row, so the type cannot reach it;
    // even if a sick absence were passed along, nothing of it is rendered.
    const sick: RenderTarget = {
      personName: "Max Muster",
      absence: absence({ type: "SICK", workingDaysCount: 5 }),
    };
    for (const event of ["assigned", "changed", "removed", "cancelled", "unavailable"]) {
      const n = { kind: "absence.substitute", params: { event, from: "2026-12-22", to: "2027-01-02", person: "u1" } };
      const r = render(n, target);
      const text = JSON.stringify([r, mailFor(n, target, ctx)]);
      expect(text, event).not.toMatch(/Krank|krank|Urlaub|SICK|VACATION|Notiz|AU\b/);
      // Passing a sick absence along changes nothing about the text.
      expect(render(n, sick)).toEqual(r);
    }
    const m = mailFor(assigned, target, ctx);
    expect(m.subject).toBe("Zeiterfassung: Vertretung eingetragen");
    expect(m.text).toContain("Max Muster");
    expect(m.text).toContain("22.12.2026");
    expect(m.text).toContain(ctx.link);
  });
});
