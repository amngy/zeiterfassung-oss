import { prisma } from "../src/lib/db";
import { expect, test } from "@playwright/test";
import { ADMIN, EMPLOYEE, STATE, berlinDay } from "./helpers";

// "Pausen bestätigen": an administrator confirms "keine Pause" for a past shift
// they entered themselves, in bulk and with a reason, then takes it back. The
// flag is the same per-entry one the single editor sets, so the assertions read
// it straight from the database.

const DAY_MS = 86_400_000;
const REASON = "E2E: durchgearbeitet laut Nachweis";

/** A Berlin wall-clock time on `day` as an instant (CET or CEST). */
function berlinInstant(day: string, hhmm: string): Date {
  for (const offset of ["+01:00", "+02:00"]) {
    const d = new Date(`${day}T${hhmm}:00${offset}`);
    const shown = new Intl.DateTimeFormat("de-DE", {
      timeZone: "Europe/Berlin",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
    if (shown === hhmm) return d;
  }
  throw new Error(`cannot place ${hhmm} on ${day}`);
}

const dmy = (key: string) => key.split("-").reverse().join(".");

test("a bulk 'no break' confirmation sets the flag and can be undone", async ({ browser }) => {
  const anna = await prisma.user.findUniqueOrThrow({ where: { email: EMPLOYEE.email } });
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: ADMIN.email } });

  // A recent weekday nobody else has used: no entries for Anna, month not closed.
  const closed = new Set(
    (await prisma.monthClosing.findMany({ where: { userId: anna.id } })).map((c) => c.month.toISOString().slice(0, 7)),
  );
  let day = "";
  for (let back = 6; back < 40 && !day; back++) {
    const key = berlinDay(new Date(Date.now() - back * DAY_MS));
    const dow = new Date(`${key}T12:00:00Z`).getUTCDay();
    if (dow < 1 || dow > 5 || closed.has(key.slice(0, 7))) continue;
    const busy = await prisma.timeEntry.count({
      where: {
        userId: anna.id,
        start: { lt: new Date(berlinInstant(key, "23:00").getTime() + DAY_MS) },
        OR: [{ end: null }, { end: { gt: new Date(berlinInstant(key, "00:00").getTime() - DAY_MS) } }],
      },
    });
    if (busy === 0) day = key;
  }
  expect(day, "a free weekday").not.toBe("");
  const dayStart = berlinInstant(day, "00:00");
  const window = { userId: anna.id, start: { gte: dayStart, lt: new Date(dayStart.getTime() + DAY_MS) } };

  try {
    // 7 h without a break, entered by the administration: 30 min are deducted.
    await prisma.timeEntry.create({
      data: {
        userId: anna.id,
        type: "WORK",
        start: berlinInstant(day, "08:00"),
        end: berlinInstant(day, "15:00"),
        source: "MANUAL",
        createdById: admin.id,
      },
    });

    const ctx = await browser.newContext({ storageState: STATE.admin });
    const p = await ctx.newPage();

    // ── Preview, confirm ──
    await p.goto("/admin/pausen");
    await p.locator("#p-user").selectOption({ label: EMPLOYEE.name });
    await p.locator("#p-from").fill(day);
    await p.locator("#p-to").fill(day);
    await p.getByRole("button", { name: "Vorschau", exact: true }).click();

    const row = p.locator("tbody tr", { hasText: dmy(day) }).first();
    await expect(row).toContainText("08:00–15:00");
    await expect(row).toContainText("Manuell");
    await expect(row).toContainText("> 6 Std.");
    await expect(row.getByRole("checkbox")).toBeChecked();
    await expect(p.getByText(/1 Schicht über 6 Std\. werden danach als Verstoß gegen §4 ArbZG/)).toBeVisible();

    await p.getByLabel("Ich bestätige, dass an den gewählten Tagen keine Pause gemacht wurde.").check();
    await p.locator("#p-reason").fill(REASON);
    await p.getByRole("button", { name: "Keine Pause bestätigen" }).click();
    await expect(p.getByText(/Für 1 Schicht wurde .keine Pause. bestätigt \(30 Min\./)).toBeVisible();

    const active = await prisma.timeEntry.findMany({ where: { ...window, status: "ACTIVE" } });
    expect(active).toHaveLength(1);
    expect(active[0]!.noBreak).toBe(true);
    expect(active[0]!.supersedesId).not.toBeNull();

    // ── Undo ──
    await p.goto("/admin/pausen");
    const run = p.locator("tbody tr", { hasText: REASON }).first();
    await run.getByRole("button", { name: "zurücknehmen" }).click();
    await run.getByPlaceholder("Grund der Rücknahme").fill("E2E: zurück");
    await run.getByRole("button", { name: "Bestätigen" }).click();
    // The page refreshes after the undo, so the row shows its badge instead of the form.
    await expect(run.getByText("zurückgenommen", { exact: true })).toBeVisible();

    const after = await prisma.timeEntry.findMany({ where: { ...window, status: "ACTIVE" } });
    expect(after).toHaveLength(1);
    expect(after[0]!.noBreak).toBe(false);

    await ctx.close();
  } finally {
    // Newest version first: each row points at the one it replaced.
    for (;;) {
      const rows = await prisma.timeEntry.findMany({ where: window, select: { id: true } });
      if (rows.length === 0) break;
      const leaves = await prisma.timeEntry.findMany({
        where: { id: { in: rows.map((r) => r.id) }, supersededBy: null },
        select: { id: true },
      });
      await prisma.timeEntry.deleteMany({ where: { id: { in: leaves.map((r) => r.id) } } });
    }
    await prisma.$disconnect();
  }
});
