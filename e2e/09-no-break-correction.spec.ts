import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { EMPLOYEE, STATE, berlinDay, germanDay } from "./helpers";

// The reported bug: a day clocked 08:00–14:30 without a break gets the
// automatic break deducted; the employee corrects it ("no break taken") and
// the administration saw a request to book a 6½-hour BREAK. A correction is
// always working time now, with the break stated inside it — and once approved,
// nothing is deducted for that shift (the §4 hint stays).

const DAY_MS = 86_400_000;

/** The latest weekday at least three days back (Berlin). */
function recentWeekday(now = new Date()): string {
  for (let back = 3; back < 10; back++) {
    const key = berlinDay(new Date(now.getTime() - back * DAY_MS));
    const dow = new Date(`${key}T12:00:00Z`).getUTCDay();
    if (dow >= 1 && dow <= 5) return key;
  }
  throw new Error("no weekday found");
}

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

/** A figure from the day's card (the clock card above has its own "Pause"). */
async function stat(page: Page, day: string, label: string): Promise<string> {
  const card = page.locator("div.rounded-2xl", { has: page.getByRole("heading", { name: germanDay(day) }) }).last();
  const cell = card.locator("dl > div").filter({ has: page.locator("dt", { hasText: new RegExp(`^${label}$`) }) });
  return ((await cell.locator("dd").textContent()) ?? "").trim();
}

test("a no-break day is corrected as working time and is no longer deducted", async ({ browser }) => {
  const day = recentWeekday();
  const prisma = new PrismaClient();
  try {
    // A day clocked without any break, as the time clock records it.
    const anna = await prisma.user.findUniqueOrThrow({ where: { email: EMPLOYEE.email } });
    await prisma.timeEntry.create({
      data: {
        userId: anna.id,
        type: "WORK",
        start: berlinInstant(day, "08:00"),
        end: berlinInstant(day, "14:30"),
        source: "CLOCK",
        createdById: anna.id,
      },
    });
  } finally {
    await prisma.$disconnect();
  }

  // ── Employee: the automatic break is deducted, so she corrects the day ──
  const emp = await browser.newContext({ storageState: STATE.employee });
  const p = await emp.newPage();
  await p.goto(`/zeiten?view=day&d=${day}`);
  expect(await stat(p, day, "Ist")).toBe("6:00 h");
  await p.getByRole("link", { name: "Pause angeben" }).click();
  await expect(p.locator("#timeEntryId")).not.toHaveValue("");
  await p.getByLabel("Nein, keine Pause").check();
  await p.locator("#reason").fill("E2E: durchgearbeitet, keine Pause gemacht");
  await p.getByRole("button", { name: "Korrektur einreichen" }).click();
  await expect(p.getByText("Korrektur eingereicht.")).toBeVisible();

  // ── Admin: the request reads as working time, not as a break ──
  const adm = await browser.newContext({ storageState: STATE.admin });
  const a = await adm.newPage();
  await a.goto("/admin/korrekturen");
  const card = a.locator("div.rounded-2xl", { hasText: EMPLOYEE.name }).filter({ hasText: "durchgearbeitet" }).last();
  await expect(card).toContainText("Bisher: Arbeit");
  await expect(card).toContainText("Neu: Arbeit");
  await expect(card).toContainText("08:00–14:30");
  await expect(card).toContainText("Pause: keine");
  await expect(card).not.toContainText("Neu: Pause");
  await card.getByRole("button", { name: "Genehmigen" }).click();
  await expect(card).toBeHidden();

  // ── Employee: no deduction for the confirmed shift; the §4 hint remains ──
  await p.goto(`/zeiten?view=day&d=${day}`);
  expect(await stat(p, day, "Ist")).toBe("6:30 h");
  expect(await stat(p, day, "Pause")).toBe("0:00 h");
  await expect(p.getByText(/Laut bestätigter Angabe keine Pause/)).toBeVisible();

  await emp.close();
  await adm.close();
});
