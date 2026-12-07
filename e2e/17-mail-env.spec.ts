import { expect, test } from "@playwright/test";
import { ADMIN, SMTP_PORT, startMailSink, STATE } from "./helpers";

// The main server is started with SMTP_URL and MAIL_FROM (playwright.config.ts),
// so the environment decides: the E-Mail tab shows the values read-only, and a
// row the form of the second server stored (e2e/16) has no effect here. The
// Anmeldung tab shows the OIDC provider the same server was started with.

test.use({ storageState: STATE.admin });

let sink: Awaited<ReturnType<typeof startMailSink>>;

test.beforeAll(async () => {
  sink = await startMailSink(SMTP_PORT);
});

test.afterAll(async () => {
  await sink?.close();
});

test("the E-Mail tab shows the environment's values and cannot be edited", async ({ page }) => {
  await page.goto("/admin/e-mail");
  await expect(page.getByText("Durch Umgebungsvariablen festgelegt")).toBeVisible();
  await expect(page.getByText("Diese Werte kommen aus den Umgebungsvariablen und haben Vorrang.")).toBeVisible();
  await expect(page.getByText("127.0.0.1", { exact: true })).toBeVisible();
  await expect(page.getByText(String(SMTP_PORT), { exact: true })).toBeVisible();
  await expect(page.getByText("Zeiterfassung <no-reply@zeiterfassung.test>")).toBeVisible();
  await expect(page.getByText("nicht gesetzt", { exact: true })).toBeVisible(); // password

  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Speichern" })).toHaveCount(0);
  await expect(page.getByLabel("E-Mail-Versand aktiv")).toHaveCount(0);
});

test("the test button still works in environment mode", async ({ page }) => {
  await page.goto("/admin/e-mail");
  await page.getByRole("button", { name: "Testmail senden" }).click();
  await expect(page.getByText(`Testmail an ${ADMIN.email} gesendet.`)).toBeVisible();
  await expect.poll(() => sink.inbox.filter((m) => m.to.includes(ADMIN.email)).length).toBe(1);
});

test("the reset page offers mail through the environment, whatever a stored row says", async ({ page }) => {
  await page.goto("/passwort-vergessen");
  await expect(page.getByRole("button", { name: "Link senden" })).toBeVisible();
});

test("the Anmeldung tab shows OIDC as active with its callback URL", async ({ page }) => {
  await page.goto("/admin/anmeldung");
  await expect(page.getByRole("link", { name: "Anmeldung", exact: true })).toHaveAttribute("aria-current", "page");

  const oidc = page.getByRole("region", { name: "OpenID Connect" });
  await expect(oidc.getByText("aktiv", { exact: true })).toBeVisible();
  await expect(oidc.getByText("http://localhost:3123/api/auth/callback/oidc")).toBeVisible();
  await expect(oidc.getByRole("button", { name: /kopieren/ })).toBeVisible();

  const entra = page.getByRole("region", { name: "Microsoft Entra ID" });
  await expect(entra.getByText("nicht eingerichtet")).toBeVisible();
  await expect(entra.getByText("AUTH_MICROSOFT_ENTRA_ID_SECRET")).toBeVisible();

  // Never a secret.
  expect(await page.content()).not.toContain("e2e-secret");
  await expect(page.getByText("AUTH_URL:")).toBeVisible();
  // The browser uses 127.0.0.1, AUTH_URL names localhost.
  await expect(page.getByText("Die Seite wird unter einer anderen Adresse aufgerufen als AUTH_URL.")).toBeVisible();
});

test("the sign-in policy moved from Allgemein to Anmeldung", async ({ page }) => {
  await page.goto("/admin/einstellungen");
  await expect(page.getByText("Passwort-Login nur für Administration")).toHaveCount(0);
  await page.goto("/admin/anmeldung");
  await expect(page.getByLabel("Passwort-Login nur für Administration")).toBeVisible();
});
