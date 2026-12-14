import { expect, test } from "@playwright/test";
import { EMPLOYEE, STATE, berlinDay, futureLeave, germanDay } from "./helpers";

test("employee requests leave, admin approves it", async ({ browser }) => {
  const { from, to } = futureLeave();
  const note = `E2E-Urlaub ${from}`;

  const employee = await (await browser.newContext({ storageState: STATE.employee })).newPage();
  await employee.goto("/abwesenheit");
  await employee.getByRole("button", { name: "Urlaub & Abwesenheit beantragen öffnen" }).click();
  await employee.locator("#v-type").selectOption({ label: "Urlaub" });
  await employee.locator("#v-substitute").selectOption({ label: "Carla Meyer" });
  await employee.locator("#v-start").fill(from);
  await employee.locator("#v-end").fill(to);
  await employee.locator("#v-note").fill(note);
  await employee.getByRole("button", { name: "Antrag einreichen" }).click();
  await expect(employee.getByText("Antrag (Urlaub) eingereicht.")).toBeVisible();

  const admin = await (await browser.newContext({ storageState: STATE.admin })).newPage();
  await admin.goto("/admin/abwesenheiten");
  const approve = admin.getByRole("button", { name: "Genehmigen" });
  const request = admin.locator("li", { hasText: note }).filter({ has: approve });
  await expect(request).toContainText(`${EMPLOYEE.name} · Urlaub`);
  await expect(request).toContainText(`${germanDay(from)} – ${germanDay(to)}`);
  await request.getByRole("button", { name: "Genehmigen" }).click();
  await expect(request).toHaveCount(0);

  await employee.reload();
  const row = employee.locator("li", { hasText: `${germanDay(from)} – ${germanDay(to)}` }).first();
  await expect(row).toContainText("genehmigt");
});

test("employee plans leave in next year, but not beyond its end", async ({ browser }) => {
  const nextYear = Number(berlinDay(new Date()).slice(0, 4)) + 1;
  // Tuesday to Wednesday in the first full week of July next year.
  const first = new Date(Date.UTC(nextYear, 6, 1));
  const tuesday = Date.UTC(nextYear, 6, 1 + ((9 - first.getUTCDay()) % 7));
  const from = new Date(tuesday).toISOString().slice(0, 10);
  const to = new Date(tuesday + 86_400_000).toISOString().slice(0, 10);
  const note = `E2E-Planung ${from}`;

  const employee = await (await browser.newContext({ storageState: STATE.employee })).newPage();
  await employee.goto("/abwesenheit");
  await employee.getByRole("button", { name: "Urlaub & Abwesenheit beantragen öffnen" }).click();
  await employee.locator("#v-type").selectOption({ label: "Urlaub" });
  await employee.locator("#v-substitute").selectOption({ label: "Carla Meyer" });
  await employee.locator("#v-start").fill(from);
  await employee.locator("#v-end").fill(to);
  await employee.locator("#v-note").fill(note);
  await employee.getByRole("button", { name: "Antrag einreichen" }).click();
  await expect(employee.getByText("Antrag (Urlaub) eingereicht.")).toBeVisible();

  // The year switch shows the account of next year with the request as planned.
  await employee.goto(`/abwesenheit?jahr=${nextYear}`);
  await expect(employee.getByText(`Urlaubskonto ${nextYear}`)).toBeVisible();
  await expect(employee.getByText("davon 2 beantragt")).toBeVisible();
  await expect(employee.getByText("Übertrag (voraussichtlich)")).toBeVisible();

  // Past 31 December of next year the request is refused.
  const late = `${nextYear + 1}-01-12`;
  await employee.getByRole("button", { name: "Urlaub & Abwesenheit beantragen öffnen" }).click();
  await employee.locator("form:has(#v-start)").evaluate((f) => ((f as HTMLFormElement).noValidate = true));
  await employee.locator("#v-start").fill(late);
  await employee.locator("#v-end").fill(late);
  await employee.getByRole("button", { name: "Antrag einreichen" }).click();
  await expect(
    employee.getByText(`Urlaub kann bis zum 31.12.${nextYear} beantragt werden.`),
  ).toBeVisible();

  // Tidy up so later specs see an untouched balance.
  await employee.goto("/abwesenheit");
  const row = employee.locator("li", { hasText: note });
  await row.getByRole("button", { name: "Antrag zurückziehen" }).click();
  await expect(row).toContainText("zurückgezogen");
});
