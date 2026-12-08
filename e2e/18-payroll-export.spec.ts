import { expect, test } from "@playwright/test";
import { STATE, berlinDay } from "./helpers";

test.use({ storageState: STATE.admin });

// #20 Lohnexport: the current month is open for everybody, so it can never be
// exported. The preview names that blocker and the download is refused with 409.
// A full export after a month closing is covered by the unit tests.
test("the overview target is set up and the open month is blocked", async ({ page }) => {
  const month = berlinDay(new Date()).slice(0, 7);

  await page.goto("/admin/lohnexport/einstellungen");
  await page.getByLabel("Ziel des Exports").selectOption("overview");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Einstellungen zum Lohnexport gespeichert.")).toBeVisible();

  await page.goto(`/admin/lohnexport?monat=${month}`);
  await expect(page.getByText("Lohnprogramm: Monatsübersicht")).toBeVisible();
  await expect(page.getByText("Der Export ist gesperrt, bis diese Punkte behoben sind:")).toBeVisible();
  await expect(
    page.getByText("Der Monat ist noch nicht abgelaufen und kann noch nicht exportiert werden."),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Lohnexport herunterladen" })).toHaveCount(0);

  const res = await page.request.get(`/api/admin/export/lohn?monat=${month}`);
  expect(res.status()).toBe(409);
  expect(await res.text()).toContain("Der Monat ist noch nicht abgelaufen und kann noch nicht exportiert werden.");
});
