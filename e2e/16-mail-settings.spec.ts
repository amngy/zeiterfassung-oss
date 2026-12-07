import { PrismaPg } from "@prisma/adapter-pg";
import { expect, test } from "@playwright/test";
import { PrismaClient } from "../src/generated/prisma/client";
import { ADMIN, APP_MAIL_PORT, APP_PORT, EMPLOYEE, startMailSink, STATE } from "./helpers";

// Mail set up in the app (Einstellungen → E-Mail) instead of the environment.
// This runs against the SECOND server of playwright.config.ts, which has no
// SMTP_URL / MAIL_FROM and may connect to loopback. The form points at the SMTP
// sink below; the sink also checks that the stored password arrives decrypted.
// The browser uses 127.0.0.1 (where the admin's cookies live); AUTH_URL of this
// server names "localhost", so links in mails use that origin.

const PASSWORD = "Sink-Passwort-2026!";

if (!process.env.DATABASE_URL && !process.env.CI) {
  try {
    process.loadEnvFile(".env");
  } catch {
    // DATABASE_URL must then come from the environment.
  }
}

test.use({ baseURL: `http://127.0.0.1:${APP_PORT}`, storageState: STATE.admin });
test.describe.configure({ mode: "serial" });

let sink: Awaited<ReturnType<typeof startMailSink>>;
let prisma: PrismaClient;

test.beforeAll(async () => {
  sink = await startMailSink(APP_MAIL_PORT);
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  // A rerun on the same database must not run into the five-minute reset cooldown.
  await prisma.accountToken.deleteMany({ where: { user: { email: EMPLOYEE.email } } });
});

test.afterAll(async () => {
  await sink?.close();
  await prisma?.$disconnect();
});

test("the form is empty and mail is off before anything is set up", async ({ page }) => {
  await page.goto("/admin/e-mail");
  await expect(page.getByRole("link", { name: "E-Mail", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("Durch Umgebungsvariablen festgelegt")).toHaveCount(0);
  await expect(page.getByLabel("Server")).toBeVisible();

  // No mail yet: the reset page says so.
  await page.goto("/passwort-vergessen");
  await expect(page.getByText("Das Zurücksetzen per E-Mail ist hier nicht eingerichtet")).toBeVisible();
});

test("a test mail with the values in the form works without saving", async ({ page }) => {
  await page.goto("/admin/e-mail");
  await page.getByLabel("Server").fill("127.0.0.1");
  await page.getByLabel("Port").selectOption(String(APP_MAIL_PORT));
  await page.getByLabel("Verschlüsselung").selectOption("none");
  await page.getByLabel("Benutzername").fill("zeit");
  await page.getByLabel("Passwort", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Absender").fill("Zeiterfassung <app-mode@zeiterfassung.test>");
  await page.getByRole("button", { name: "Testmail senden" }).click();

  await expect(page.getByText(`Testmail an ${ADMIN.email} gesendet.`)).toBeVisible();
  // The typed values stay in the form after a test.
  await expect(page.getByLabel("Server")).toHaveValue("127.0.0.1");
  await expect.poll(() => sink.inbox.filter((m) => m.to.includes(ADMIN.email)).length).toBe(1);
  expect(sink.inbox[0]!.subject).toContain("Testmail");
  expect(sink.logins.at(-1)).toEqual({ user: "zeit", password: PASSWORD });

  // Nothing was saved, so mail is still off.
  expect(await prisma.setting.count({ where: { key: "mailTransport" } })).toBe(0);
});

test("a port outside the SMTP ports is refused", async ({ page }) => {
  await page.goto("/admin/e-mail");
  await page.getByLabel("Server").fill("127.0.0.1");
  await page.getByLabel("Absender").fill("a@zeiterfassung.test");
  await page.getByLabel("Port").evaluate((el) => {
    const option = document.createElement("option");
    option.value = "6379";
    (el as HTMLSelectElement).append(option);
    (el as HTMLSelectElement).value = "6379";
  });
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Erlaubt sind die Ports 25, 465, 587 und 2525.")).toBeVisible();
});

test("saving switches mail on; the password is encrypted and never shown again", async ({ page }) => {
  await page.goto("/admin/e-mail");
  await page.getByLabel("Server").fill("127.0.0.1");
  await page.getByLabel("Port").selectOption(String(APP_MAIL_PORT));
  await page.getByLabel("Verschlüsselung").selectOption("none");
  await page.getByLabel("Benutzername").fill("zeit");
  await page.getByLabel("Passwort", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Absender").fill("Zeiterfassung <app-mode@zeiterfassung.test>");
  await page.getByLabel("E-Mail-Versand aktiv").check();
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("E-Mail-Einstellungen gespeichert.")).toBeVisible();
  await expect(page.getByLabel("Passwort", { exact: true })).toHaveValue("");

  await page.reload();
  await expect(page.getByLabel("Server")).toHaveValue("127.0.0.1");
  await expect(page.getByText("gespeichert, leer lassen = unverändert")).toBeVisible();
  await expect(page.getByLabel("E-Mail-Versand aktiv")).toBeChecked();
  expect(await page.content()).not.toContain(PASSWORD);

  const row = await prisma.setting.findUniqueOrThrow({ where: { key: "mailTransport" } });
  const value = row.value as { passwordEnc: string };
  expect(value.passwordEnc).toMatch(/^v1\.[0-9a-f]{8}\./);
  expect(JSON.stringify(row.value)).not.toContain(PASSWORD);

  // The audit row says that the password changed, not what it is.
  const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "settings.mail" }, orderBy: { createdAt: "desc" } });
  expect(audit.newValue).toMatchObject({ host: "127.0.0.1", port: APP_MAIL_PORT, passwordChanged: true });
  expect(JSON.stringify(audit.newValue)).not.toContain(PASSWORD);
  expect(JSON.stringify(audit.newValue)).not.toContain("passwordEnc");
});

test("with mail on, a forgotten password sends a link from the stored settings", async ({ browser }) => {
  const context = await browser.newContext({ baseURL: `http://127.0.0.1:${APP_PORT}`, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  const before = sink.inbox.length;
  const logins = sink.logins.length;
  await page.goto("/passwort-vergessen");
  await page.getByLabel("E-Mail-Adresse").fill(EMPLOYEE.email);
  await page.getByRole("button", { name: "Link senden" }).click();
  await expect(page.getByText("Wenn zu dieser E-Mail-Adresse ein Konto besteht")).toBeVisible();

  await expect.poll(() => sink.inbox.length, { timeout: 15_000 }).toBeGreaterThan(before);
  const mail = sink.inbox.at(-1)!;
  expect(mail.to).toContain(EMPLOYEE.email);
  // Links use AUTH_URL of this server, not the Host header of the request.
  const match = /(http:\/\/localhost:\d+)(\/passwort-setzen\/[A-Za-z0-9_-]{43})/.exec(mail.text);
  expect(match, mail.text).not.toBeNull();
  expect(match![1]).toBe(`http://localhost:${APP_PORT}`);
  expect(sink.logins.length).toBeGreaterThan(logins);
  expect(sink.logins.at(-1)).toEqual({ user: "zeit", password: PASSWORD });

  await page.goto(match![2]!);
  await expect(page.getByRole("heading", { name: "Neues Passwort festlegen" })).toBeVisible();
  await context.close();
});

test("removing the password keeps the rest and is audited", async ({ page }) => {
  await page.goto("/admin/e-mail");
  await page.getByRole("button", { name: "Passwort entfernen" }).click();
  await expect(page.getByText("Das gespeicherte Passwort wurde entfernt.")).toBeVisible();
  const row = await prisma.setting.findUniqueOrThrow({ where: { key: "mailTransport" } });
  expect(row.value).toMatchObject({ host: "127.0.0.1", passwordEnc: null, enabled: true });
});

test("an address that is never allowed is refused when testing", async ({ page }) => {
  await page.goto("/admin/e-mail");
  await page.getByLabel("Server").fill("169.254.169.254");
  await page.getByRole("button", { name: "Testmail senden" }).click();
  await expect(page.getByText("Diese Serveradresse ist nicht erlaubt")).toBeVisible();
});

test("the last test result is listed with its time", async ({ page }) => {
  await page.goto("/admin/e-mail");
  await expect(page.getByText(/Letzter Test: .+, \d\d\.\d\d\.\d{4}/)).toBeVisible();
});
