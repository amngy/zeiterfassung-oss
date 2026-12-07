import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  upserts: [] as Record<string, unknown>[],
  deletes: [] as Record<string, unknown>[],
}));
vi.mock("@/lib/db", () => ({
  prisma: {
    notificationPreference: {
      upsert: async (a: Record<string, unknown>) => void db.upserts.push(a),
      deleteMany: async (a: Record<string, unknown>) => void db.deletes.push(a),
    },
  },
}));

import { savePreferences } from "./preferences";

beforeEach(() => {
  db.upserts = [];
  db.deletes = [];
});

describe("savePreferences", () => {
  it("stores a choice that differs from the default", async () => {
    const n = await savePreferences("u1", "EMPLOYEE", [{ kind: "absence.decided", inApp: false, email: "DIGEST" }]);
    expect(n).toBe(1);
    expect(db.upserts[0]).toMatchObject({
      where: { userId_kind: { userId: "u1", kind: "absence.decided" } },
      create: { userId: "u1", kind: "absence.decided", inApp: false, email: "DIGEST" },
    });
  });

  it("drops the stored row when the choice equals the default", async () => {
    await savePreferences("u1", "EMPLOYEE", [{ kind: "absence.decided", inApp: true, email: "IMMEDIATE" }]);
    expect(db.upserts).toHaveLength(0);
    expect(db.deletes[0]).toMatchObject({ where: { userId: "u1", kind: "absence.decided" } });
  });

  it("ignores an unknown kind, a mandatory kind and an invalid mail mode", async () => {
    const n = await savePreferences("u1", "EMPLOYEE", [
      { kind: "no.such.kind", inApp: true, email: "IMMEDIATE" },
      { kind: "leave.notice", inApp: false, email: "OFF" },
      { kind: "absence.decided", inApp: true, email: "SOMETIMES" },
    ]);
    expect(n).toBe(0);
    expect(db.upserts).toHaveLength(0);
    expect(db.deletes).toHaveLength(0);
  });

  it("ignores activity kinds for an employee but takes them for an admin", async () => {
    const input = [{ kind: "month.close", inApp: true, email: "IMMEDIATE" }];
    expect(await savePreferences("u1", "EMPLOYEE", input)).toBe(0);
    expect(await savePreferences("a1", "ADMIN", input)).toBe(1);
    expect(db.upserts).toHaveLength(1);
    expect(db.upserts[0]).toMatchObject({ where: { userId_kind: { userId: "a1", kind: "month.close" } } });
  });
});
