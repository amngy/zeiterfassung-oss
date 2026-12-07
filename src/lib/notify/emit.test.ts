import { beforeEach, describe, expect, it, vi } from "vitest";

// An in-memory stand-in for the few tables the emit module touches.
interface UserRow {
  id: string;
  role: "ADMIN" | "EMPLOYEE";
  active: boolean;
  anonymizedAt: Date | null;
  totpEnabledAt: Date | null;
  email: string;
}
const db = vi.hoisted(() => ({
  users: [] as UserRow[],
  prefs: [] as { userId: string; kind: string; inApp: boolean; email: string }[],
  created: [] as Record<string, unknown>[],
  audit: null as Record<string, unknown> | null,
  resolved: [] as unknown[],
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => db.users.find((u) => u.id === where.id) ?? null,
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        db.users.filter(
          (u) =>
            u.role === where.role &&
            u.active === where.active &&
            u.anonymizedAt === where.anonymizedAt &&
            u.totpEnabledAt !== null &&
            (!where.id || u.id !== (where.id as { not: string }).not),
        ),
    },
    notificationPreference: {
      findMany: async ({ where }: { where: { kind: string; userId: { in: string[] } } }) =>
        db.prefs.filter((p) => p.kind === where.kind && where.userId.in.includes(p.userId)),
    },
    notification: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const dup = data.dedupeKey && db.created.some((c) => c.userId === data.userId && c.dedupeKey === data.dedupeKey);
        if (dup) throw Object.assign(new Error("unique"), { code: "P2002" });
        const row = { id: `n${db.created.length + 1}`, ...data };
        db.created.push(row);
        return { id: row.id, email: data.email };
      },
      updateMany: async (args: unknown) => {
        db.resolved.push(args);
        return { count: 1 };
      },
    },
    auditLog: { findUnique: async () => db.audit },
  },
}));
const sendImmediate = vi.hoisted(() => vi.fn(async () => 0));
vi.mock("@/lib/notify/deliver", () => ({ sendImmediate }));
const env = vi.hoisted(() => ({ mail: true, cron: true }));
vi.mock("@/lib/notify/mail-env", () => ({ mailOn: () => env.mail, cronConfigured: () => env.cron }));

import { notify, notifyActivity } from "./emit";

const user = (over: Partial<UserRow> & { id: string }): UserRow => ({
  role: "EMPLOYEE",
  active: true,
  anonymizedAt: null,
  totpEnabledAt: null,
  email: `${over.id}@firma.de`,
  ...over,
});
const admin = (id: string, over: Partial<UserRow> = {}) =>
  user({ id, role: "ADMIN", totpEnabledAt: new Date(), ...over });

beforeEach(() => {
  db.users = [];
  db.prefs = [];
  db.created = [];
  db.audit = null;
  db.resolved = [];
  env.mail = true;
  env.cron = true;
  sendImmediate.mockClear();
});

describe("notify (personal kinds)", () => {
  it("creates an in-app and immediate-mail item by default and mails it", async () => {
    db.users = [user({ id: "anna" })];
    await notify({ kind: "absence.decided", userId: "anna", targetType: "Absence", targetId: "a1", actorId: "boss" });
    expect(db.created).toHaveLength(1);
    expect(db.created[0]).toMatchObject({ userId: "anna", inApp: true, email: "IMMEDIATE", readAt: null });
    expect(sendImmediate).toHaveBeenCalledWith({ ids: ["n1"] });
  });

  it("skips inactive and anonymised accounts", async () => {
    db.users = [user({ id: "gone", active: false }), user({ id: "anon", anonymizedAt: new Date() })];
    await notify({ kind: "absence.decided", userId: "gone", actorId: "boss" });
    await notify({ kind: "absence.decided", userId: "anon", actorId: "boss" });
    await notify({ kind: "absence.decided", userId: "nobody", actorId: "boss" });
    expect(db.created).toHaveLength(0);
  });

  it("tells nobody about their own action (an admin deciding their own request)", async () => {
    db.users = [admin("boss")];
    await notify({ kind: "absence.decided", userId: "boss", actorId: "boss" });
    expect(db.created).toHaveLength(0);
  });

  it("honours a stored choice and creates nothing when both are off", async () => {
    db.users = [user({ id: "anna" })];
    db.prefs = [{ userId: "anna", kind: "absence.decided", inApp: false, email: "OFF" }];
    await notify({ kind: "absence.decided", userId: "anna", actorId: "boss" });
    expect(db.created).toHaveLength(0);
  });

  it("keeps a hidden row (in-app off, mail on) so the mail can be sent, marked read", async () => {
    db.users = [user({ id: "anna" })];
    db.prefs = [{ userId: "anna", kind: "absence.decided", inApp: false, email: "IMMEDIATE" }];
    await notify({ kind: "absence.decided", userId: "anna", actorId: "boss" });
    expect(db.created[0]).toMatchObject({ inApp: false, email: "IMMEDIATE" });
    expect(db.created[0]!.readAt).toBeInstanceOf(Date);
  });

  it("cannot switch a mandatory kind off", async () => {
    db.users = [user({ id: "anna" })];
    db.prefs = [{ userId: "anna", kind: "leave.notice", inApp: false, email: "OFF" }];
    await notify({ kind: "leave.notice", userId: "anna", actorId: "boss", params: { year: 2026 } });
    expect(db.created[0]).toMatchObject({ inApp: true, email: "IMMEDIATE" });
  });

  it("sends no mail row when mail is off, and turns a digest into an immediate mail without cron", async () => {
    db.users = [user({ id: "anna" })];
    env.mail = false;
    await notify({ kind: "absence.decided", userId: "anna", actorId: "boss" });
    expect(db.created[0]).toMatchObject({ inApp: true, email: "OFF" });
    expect(sendImmediate).not.toHaveBeenCalled();

    db.created = [];
    env.mail = true;
    env.cron = false;
    db.prefs = [{ userId: "anna", kind: "absence.decided", inApp: true, email: "DIGEST" }];
    await notify({ kind: "absence.decided", userId: "anna", actorId: "boss" });
    expect(db.created[0]).toMatchObject({ email: "IMMEDIATE" });

    db.created = [];
    env.cron = true;
    await notify({ kind: "absence.decided", userId: "anna", actorId: "boss" });
    expect(db.created[0]).toMatchObject({ email: "DIGEST" });
    expect(sendImmediate).toHaveBeenCalledTimes(1); // only the immediate one; a digest row waits
  });

  it("deduplicates a repeated reminder", async () => {
    db.users = [user({ id: "anna" })];
    const event = { kind: "reminder.open_entry", userId: "anna", dedupeKey: "reminder.open_entry:e1:2026-12-07" };
    await notify(event);
    await notify(event);
    expect(db.created).toHaveLength(1);
  });

  it("never throws", async () => {
    db.users = null as never;
    await expect(notify({ kind: "absence.decided", userId: "anna" })).resolves.toBeUndefined();
  });
});

describe("notifyActivity (admins)", () => {
  const request = { action: "absence.vacation.request", actorUserId: "anna", targetType: "Absence", targetId: "a1" };

  it("goes to active admins with a second factor, by default, never to the actor", async () => {
    db.users = [
      user({ id: "anna" }),
      admin("boss"),
      admin("boss2"),
      admin("nofactor", { totpEnabledAt: null }),
      admin("off", { active: false }),
      admin("anon", { anonymizedAt: new Date() }),
    ];
    db.audit = request;
    await notifyActivity("log1");
    expect(db.created.map((c) => c.userId).sort()).toEqual(["boss", "boss2"]);
    expect(db.created[0]).toMatchObject({ kind: "absence.vacation.request", auditLogId: "log1", actorId: "anna", targetType: "Absence" });
  });

  it("an admin's own request goes to the other admins, not to themselves", async () => {
    db.users = [admin("boss"), admin("boss2")];
    db.audit = { ...request, actorUserId: "boss" };
    await notifyActivity("log1");
    expect(db.created.map((c) => c.userId)).toEqual(["boss2"]);
  });

  it("respects an admin's preference per kind", async () => {
    db.users = [admin("boss"), admin("boss2"), admin("boss3")];
    db.prefs = [
      { userId: "boss", kind: "absence.vacation.request", inApp: false, email: "OFF" },
      { userId: "boss2", kind: "absence.vacation.request", inApp: true, email: "DIGEST" },
    ];
    db.audit = { ...request, actorUserId: "anna" };
    await notifyActivity("log1");
    expect(db.created.map((c) => [c.userId, c.inApp, c.email])).toEqual([
      ["boss2", true, "DIGEST"],
      ["boss3", true, "IMMEDIATE"],
    ]);
  });

  it("creates nothing for a kind nobody subscribed to, or an unknown action", async () => {
    db.users = [admin("boss")];
    db.audit = { action: "month.close", actorUserId: "x", targetType: "MonthClosing", targetId: null };
    await notifyActivity("log1");
    db.audit = { action: "something.new", actorUserId: "x", targetType: "X", targetId: null };
    await notifyActivity("log1");
    expect(db.created).toHaveLength(0);
  });

  it("does nothing when the audit row is not found (the change rolled back)", async () => {
    db.users = [admin("boss")];
    db.audit = null;
    await notifyActivity("gone");
    expect(db.created).toHaveLength(0);
  });

  it("a decision resolves the open request items", async () => {
    db.users = [admin("boss")];
    db.audit = { action: "absence.approve", actorUserId: "boss", targetType: "Absence", targetId: "a1" };
    await notifyActivity("log1");
    expect(db.resolved).toHaveLength(1);
    expect(db.resolved[0]).toMatchObject({ where: { targetType: "Absence", targetId: "a1", resolvedAt: null } });
  });
});
