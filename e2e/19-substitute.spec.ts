import { expect, test } from "@playwright/test";
import { EMPLOYEE, STATE, germanDay, leaveInWeeks, signIn } from "./helpers";

// Substitutes (Vertretung, #93): the substitute is named on the request, the
// admin approves, and the substitute sees the dates only and gets a notice
// that names neither the kind of absence nor a sick note.

const SUBSTITUTE = { email: "carla@firma.de", password: "Mitarbeiter!2026", name: "Carla Meyer" };

test("employee names a substitute, admin approves, the substitute sees the dates and is notified", async ({ browser }) => {
  const { from, to } = leaveInWeeks(20);
  const note = `E2E-Vertretung ${from}`;

  const employee = await (await browser.newContext({ storageState: STATE.employee })).newPage();
  await employee.goto("/abwesenheit");
  await employee.getByRole("button", { name: "Urlaub & Abwesenheit beantragen öffnen" }).click();
  await employee.locator("#v-type").selectOption({ label: "Urlaub" });
  await employee.locator("#v-substitute").selectOption({ label: SUBSTITUTE.name });
  await employee.locator("#v-start").fill(from);
  await employee.locator("#v-end").fill(to);
  await employee.locator("#v-note").fill(note);
  await employee.getByRole("button", { name: "Antrag einreichen" }).click();
  await expect(employee.getByText("Antrag (Urlaub) eingereicht.")).toBeVisible();

  const admin = await (await browser.newContext({ storageState: STATE.admin })).newPage();
  await admin.goto("/admin/abwesenheiten");
  const approve = admin.getByRole("button", { name: "Genehmigen" });
  const request = admin.locator("li", { hasText: note }).filter({ has: approve });
  await expect(request).toContainText(`Vertretung: ${SUBSTITUTE.name}`);
  await request.getByRole("button", { name: "Genehmigen" }).click();
  await expect(request).toHaveCount(0);

  // The substitute sees the absence with name and dates, and no kind.
  const carla = await (await browser.newContext()).newPage();
  await signIn(carla, SUBSTITUTE);
  await carla.goto("/abwesenheit");
  const covered = carla.locator("li", { hasText: `${EMPLOYEE.name} · ${germanDay(from)}` });
  await expect(covered).toHaveText(`${EMPLOYEE.name} · ${germanDay(from)} – ${germanDay(to)}`);

  // The notice arrives in the app and says neither leave nor sickness.
  await carla.goto("/benachrichtigungen");
  const notice = carla.locator("li", { hasText: "Vertretung eingetragen" }).filter({ hasText: EMPLOYEE.name }).first();
  await expect(notice).toBeVisible();
  const text = (await notice.innerText()).replace(/\s+/g, " ");
  expect(text).not.toMatch(/Urlaub|Krank/);
});
