import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { EMPLOYEE, STATE, berlinDay, germanDay } from "./helpers";

// The reported bug: a clock-in on 3 July was never clocked out, and on 9 October
// "Offenen Eintrag abschließen" closed it with that day's date. Every day in
// between counted 24 h. Now neither a punch nor that form closes an entry past
// 16 h, and an entry over 16 h is flagged instead of counted.

const DAY_MS = 86_400_000;

/** A Berlin wall-clock time on `day` as an instant (CET or CEST). */
function berlinInstant(day: string, hhmm: string): Date {
  for (const offset of ["+01:00", "+02:00"]) {
    const d = new Date(`${day}T${hhmm}:00${offset}`);
    const shown = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(d);
    if (shown === hhmm) return d;
  }
  throw new Error(`cannot place ${hhmm} on ${day}`);
}

/** The Friday at least five weeks back (Berlin). */
function pastFriday(now = new Date()): string {
  for (let back = 35; back < 42; back++) {
    const key = berlinDay(new Date(now.getTime() - back * DAY_MS));
    if (new Date(`${key}T12:00:00Z`).getUTCDay() === 5) return key;
  }
  throw new Error("no Friday found");
}

const addDays = (key: string, n: number) => new Date(Date.parse(`${key}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

async function stat(page: Page, day: string, label: string): Promise<string> {
  const card = page.locator("div.rounded-2xl", { has: page.getByRole("heading", { name: germanDay(day) }) }).last();
  const cell = card.locator("dl > div").filter({ has: page.locator("dt", { hasText: new RegExp(`^${label}$`) }) });
  return ((await cell.locator("dd").textContent()) ?? "").trim();
}

test.describe.configure({ mode: "serial" });

/** The latest Sunday at least two days back: clear of the weekday entries other specs book. */
function pastSunday(now = new Date()): string {
  for (let back = 2; back < 9; back++) {
    const key = berlinDay(new Date(now.getTime() - back * DAY_MS));
    if (new Date(`${key}T12:00:00Z`).getUTCDay() === 0) return key;
  }
  throw new Error("no Sunday found");
}

const startDay = pastSunday();

test("an entry open for days can be neither punched out nor closed past 16 h", async ({ browser }, testInfo) => {
  const prisma = new PrismaClient();
  try {
    const anna = await prisma.user.findUniqueOrThrow({ where: { email: EMPLOYEE.email } });
    // Clear whatever an earlier spec left running, then leave a clock-in from days ago open.
    for (const open of await prisma.timeEntry.findMany({ where: { userId: anna.id, status: "ACTIVE", end: null } })) {
      await prisma.timeEntry.update({ where: { id: open.id }, data: { end: new Date(open.start.getTime() + 60_000) } });
    }
    await prisma.timeEntry.create({
      data: { userId: anna.id, type: "WORK", start: berlinInstant(startDay, "08:00"), source: "CLOCK", createdById: anna.id },
    });
  } finally {
    await prisma.$disconnect();
  }

  // ── Terminal: "Ausstempeln" is refused instead of booking three days ──
  const adm = await browser.newContext({ storageState: STATE.admin });
  const a = await adm.newPage();
  const label = `Langer-Eintrag-Terminal ${Date.now()}`;
  await a.goto("/admin/terminals");
  await a.getByLabel("Bezeichnung").fill(label);
  await a.getByRole("button", { name: "Terminal anlegen" }).click();
  const pairUrl = new URL((await a.locator("code", { hasText: "/terminal/einrichten" }).textContent())!);
  const row = a.locator("li", { hasText: label });
  await row.getByRole("button", { name: "Einschalten" }).click();
  await expect(row.getByRole("button", { name: "Ausschalten" })).toBeVisible();
  await a.goto("/admin/mitarbeitende");
  await a.getByRole("link", { name: EMPLOYEE.name }).first().click();
  await a.getByRole("button", { name: /PIN erzeugen/ }).click();
  const pin = (await a.getByRole("status").locator("strong").textContent())!.trim();
  await adm.close();

  const kiosk = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
  const tablet = await kiosk.newPage();
  await tablet.goto(pairUrl.pathname + pairUrl.search);
  await tablet.getByRole("button", { name: "Dieses Gerät als Terminal einrichten" }).click();
  await expect(tablet).toHaveURL(/\/terminal$/);
  await tablet.getByRole("button", { name: "Ohne Handy stempeln (PIN)" }).click();
  await tablet.getByRole("button", { name: EMPLOYEE.name }).click();
  await tablet.locator("#kiosk-pin").fill(pin);
  await tablet.getByRole("button", { name: "Ausstempeln" }).click();
  await expect(tablet.getByRole("alert").filter({ hasText: "seit über 16 Stunden" })).toBeVisible();
  await kiosk.close();

  // ── Employee: today's date as the end is refused, the real end is accepted ──
  const emp = await browser.newContext({ storageState: STATE.employee });
  const p = await emp.newPage();
  await p.goto("/zeiten");
  const end = p.locator("#open-end");
  // The browser's own max would stop the form; take it off to reach the server check.
  await end.evaluate((el) => el.removeAttribute("max"));
  const now = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).format(new Date(Date.now() - 5 * 60_000)).replace(" ", "T");
  await end.fill(now);
  await p.locator("#open-reason").fill("E2E: Ausstempeln vergessen");
  await p.getByRole("button", { name: "Eintrag abschließen" }).click();
  await expect(p.getByText(/höchstens 16 Stunden/)).toBeVisible();

  await end.fill(`${startDay}T10:30`);
  await p.locator("#open-reason").fill("E2E: Ausstempeln vergessen, Ende 10:30");
  await p.getByRole("button", { name: "Eintrag abschließen" }).click();
  // With no open entry left the form is gone (its success note with it).
  await expect(end).toBeHidden();
  await p.goto(`/zeiten?view=day&d=${startDay}`);
  expect(await stat(p, startDay, "Ist")).toBe("2:30 h");
  await emp.close();
});

test("a closed entry over 16 h is flagged, not counted on the days it spans", async ({ browser }) => {
  const friday = pastFriday();
  const saturday = addDays(friday, 1);
  const prisma = new PrismaClient();
  try {
    const anna = await prisma.user.findUniqueOrThrow({ where: { email: EMPLOYEE.email } });
    await prisma.timeEntry.create({
      data: {
        userId: anna.id,
        type: "WORK",
        start: berlinInstant(friday, "18:00"),
        end: berlinInstant(addDays(friday, 3), "07:30"),
        source: "MANUAL",
        createdById: anna.id,
      },
    });
  } finally {
    await prisma.$disconnect();
  }

  const emp = await browser.newContext({ storageState: STATE.employee });
  const p = await emp.newPage();
  await p.goto(`/zeiten?view=day&d=${saturday}`);
  expect(await stat(p, saturday, "Ist")).toBe("0:00 h"); // was 24:00 h
  await p.goto(`/zeiten?view=day&d=${friday}`);
  await expect(p.getByText(/über 16 Stunden langer Eintrag/)).toBeVisible();
  await emp.close();
});
