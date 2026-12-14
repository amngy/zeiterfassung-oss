import { expect, test } from "@playwright/test";
import { EMPLOYEE, STATE, germanDay, leaveInWeeks } from "./helpers";

// Automatic out-of-office reply and forwarding (#93). The main e2e server runs
// with the fake provider (playwright.config.ts): nothing reaches a mailbox, the
// spec checks what the app shows and stores.

test("employee opts in, a sick day and approved leave are planned, the preview names the substitute and no kind", async ({ browser }) => {
  const sick = leaveInWeeks(2);
  const vacation = leaveInWeeks(5);
  const note = `E2E-Notiz ${vacation.from}`;

  const employee = await (await browser.newContext({ storageState: STATE.employee })).newPage();

  // Mein Konto: switch the reply on.
  await employee.goto("/konto");
  const optIn = employee.locator("form", { has: employee.getByLabel("Abwesenheitsnotiz einschalten") });
  await optIn.getByLabel("Abwesenheitsnotiz einschalten").check();
  await optIn.getByRole("button", { name: "Speichern" }).click();
  await expect(employee.getByText("Abwesenheitsnotiz gespeichert.")).toBeVisible();

  // Sick day with a substitute: the forwarding box is offered and ticked.
  await employee.goto("/abwesenheit");
  await employee.getByRole("button", { name: "Krankheit melden öffnen" }).click();
  await employee.locator("#s-start").fill(sick.from);
  await employee.locator("#s-end").fill(sick.from);
  await employee.locator("#s-substitute").selectOption({ label: "Carla Meyer" });
  await expect(employee.locator("#s-forward")).toBeChecked();
  await employee.getByRole("button", { name: "Krankheit erfassen" }).click();
  await expect(employee.getByText("Krankmeldung erfasst.")).toBeVisible();

  // Vacation with a substitute and forwarding, then the admin approves it.
  await employee.goto("/abwesenheit");
  await employee.getByRole("button", { name: "Urlaub & Abwesenheit beantragen öffnen" }).click();
  await employee.locator("#v-type").selectOption({ label: "Urlaub" });
  await employee.locator("#v-substitute").selectOption({ label: "Carla Meyer" });
  await expect(employee.locator("#v-forward")).toBeChecked();
  await employee.locator("#v-start").fill(vacation.from);
  await employee.locator("#v-end").fill(vacation.to);
  await employee.locator("#v-note").fill(note);
  await employee.getByRole("button", { name: "Antrag einreichen" }).click();
  await expect(employee.getByText("Antrag (Urlaub) eingereicht.")).toBeVisible();

  const admin = await (await browser.newContext({ storageState: STATE.admin })).newPage();
  await admin.goto("/admin/abwesenheiten");
  const approve = admin.getByRole("button", { name: "Genehmigen" });
  const request = admin.locator("li", { hasText: note }).filter({ has: approve });
  await expect(request.getByRole("checkbox", { name: "Weiterleiten" })).toBeChecked();
  await request.getByRole("button", { name: "Genehmigen" }).click();
  await expect(request).toHaveCount(0);

  // The status page lists the employee once a reply is planned.
  await admin.goto("/admin/abwesenheitsnotiz");
  await expect(admin.locator("tr", { hasText: EMPLOYEE.name })).toBeVisible();

  // Mein Konto: the next block (the sick day) is planned, and its preview names
  // the substitute but neither the kind of absence nor the word for leave.
  await expect(async () => {
    await employee.goto("/konto");
    await expect(employee.getByText(/Die Notiz ist geplant ab/)).toBeVisible();
  }).toPass({ timeout: 30_000 });
  const preview = employee.locator("pre").first();
  await expect(preview).toContainText("Carla Meyer");
  await expect(preview).not.toContainText(/Krank|Urlaub/);
  await expect(employee.getByText(`${germanDay(sick.from)}`).first()).toBeVisible();
});
