import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  finds: [] as Record<string, unknown>[],
  updates: [] as Record<string, unknown>[],
}));
vi.mock("@/lib/db", () => ({
  prisma: {
    notification: {
      findFirst: async (a: Record<string, unknown>) => {
        db.finds.push(a);
        return db.row;
      },
      updateMany: async (a: Record<string, unknown>) => void db.updates.push(a),
    },
    absence: { findMany: async () => [] },
    correctionRequest: { findMany: async () => [] },
    auditLog: { findMany: async () => [] },
    user: { findMany: async () => [] },
  },
}));
vi.mock("@/lib/audit", () => ({ resolveActors: async () => [] }));

import { markAllRead, openItem } from "./inbox";

beforeEach(() => {
  db.row = null;
  db.finds = [];
  db.updates = [];
});

describe("inbox", () => {
  it("only looks up and marks the caller's own rows", async () => {
    db.row = { id: "n1", userId: "me", kind: "leave.notice", params: { year: 2026 }, readAt: null, targetType: "User", targetId: "me", auditLogId: null, actorId: null };
    expect(await openItem("me", "EMPLOYEE", "n1")).toBe("/abwesenheit");
    expect(db.finds[0]).toMatchObject({ where: { id: "n1", userId: "me" } });
    expect(db.updates[0]).toMatchObject({ where: { id: "n1", userId: "me", readAt: null } });
    await markAllRead("me", "EMPLOYEE");
    expect(db.updates[1]).toMatchObject({ where: { userId: "me" } });
  });

  it("gives nothing for somebody else's id", async () => {
    db.row = null;
    expect(await openItem("me", "EMPLOYEE", "theirs")).toBeNull();
    expect(db.updates).toHaveLength(0);
  });

  it("hides admin activity kinds from someone who is no longer an admin", async () => {
    await openItem("me", "EMPLOYEE", "n1");
    const kinds = (db.finds[0] as { where: { kind?: { in: string[] } } }).where.kind?.in ?? [];
    expect(kinds).toContain("absence.decided");
    expect(kinds).not.toContain("absence.vacation.request");
    expect(kinds).not.toContain("punch");
    await openItem("me", "ADMIN", "n1");
    expect((db.finds[1] as { where: { kind?: unknown } }).where.kind).toBeUndefined();
  });
});
