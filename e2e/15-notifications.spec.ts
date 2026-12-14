import { SMTPServer } from "smtp-server";
import { simpleParser } from "mailparser";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, CRON_SECRET, EMPLOYEE, SMTP_PORT, STATE, leaveInWeeks } from "./helpers";

// Notifications (#84): the bell and inbox, the per-user preferences, e-mail
// (immediate and digest) against an in-process SMTP sink, and the secret-
// protected cron endpoint. Runs after 13-mail, which has closed its own sink.

interface Received {
  to: string;
  subject: string;
  text: string;
}
const inbox: Received[] = [];
let sink: SMTPServer;

test.beforeAll(async () => {
  sink = new SMTPServer({
    authOptional: true,
    disabledCommands: ["STARTTLS", "AUTH"],
    onData(stream, _session, done) {
      simpleParser(stream).then(
        (mail) => {
          const to = Array.isArray(mail.to) ? mail.to[0]?.text : mail.to?.text;
          inbox.push({ to: to ?? "", subject: mail.subject ?? "", text: mail.text ?? "" });
          done();
        },
        (e: Error) => done(e),
      );
    },
  });
  await new Promise<void>((resolve, reject) => {
    sink.once("error", reject);
    sink.listen(SMTP_PORT, "127.0.0.1", resolve);
  });
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => sink.close(() => resolve()));
});

test.describe.configure({ mode: "serial" });

const mailsTo = (address: string, subject?: string) =>
  inbox.filter((m) => m.to.includes(address) && (!subject || m.subject.includes(subject)));

async function bellCount(page: Page): Promise<number> {
  const bell = page.getByTestId("bell-count");
  return (await bell.count()) ? Number((await bell.textContent())!.replace("+", "")) : 0;
}

async function request(page: Page, from: string, to: string, note: string): Promise<void> {
  await page.goto("/abwesenheit");
  await page.getByRole("button", { name: "Urlaub & Abwesenheit beantragen öffnen" }).click();
  await page.locator("#v-type").selectOption({ label: "Urlaub" });
  await page.locator("#v-substitute").selectOption({ label: "Carla Meyer" });
  await page.locator("#v-start").fill(from);
  await page.locator("#v-end").fill(to);
  await page.locator("#v-note").fill(note);
  await page.getByRole("button", { name: "Antrag einreichen" }).click();
  await expect(page.getByText("Antrag (Urlaub) eingereicht.")).toBeVisible();
}

test("a request reaches the admin, a decision reaches the employee, the item resolves itself", async ({ browser }) => {
  const { from, to } = leaveInWeeks(12);
  const note = `E2E-Meldung ${from}`;
  const employee = await (await browser.newContext({ storageState: STATE.employee })).newPage();
  const admin = await (await browser.newContext({ storageState: STATE.admin })).newPage();

  await admin.goto("/dashboard");
  const adminBefore = await bellCount(admin);
  await employee.goto("/dashboard");
  const employeeBefore = await bellCount(employee);

  await request(employee, from, to, note);

  // The admin sees the bell count rise and the item, and got an immediate mail.
  await admin.goto("/dashboard");
  await expect.poll(() => bellCount(admin)).toBe(adminBefore + 1);
  await expect.poll(() => mailsTo(ADMIN.email, "Urlaub beantragt").length, { timeout: 15_000 }).toBeGreaterThan(0);
  // The employee's own request is not a notification for the employee.
  await employee.goto("/dashboard");
  expect(await bellCount(employee)).toBe(employeeBefore);
  await admin.goto("/benachrichtigungen");
  const open = admin.locator("li", { hasText: "Urlaub beantragt" }).filter({ hasNotText: "erledigt" }).first();
  await expect(open).toContainText(`von ${EMPLOYEE.name}`);

  // The decision resolves the admin's item and tells the employee.
  await admin.goto("/admin/abwesenheiten");
  const approve = admin.getByRole("button", { name: "Genehmigen" });
  const row = admin.locator("li", { hasText: note }).filter({ has: approve });
  await row.getByRole("button", { name: "Genehmigen" }).click();
  await expect(row).toHaveCount(0);
  await admin.goto("/dashboard");
  await expect.poll(() => bellCount(admin)).toBe(adminBefore);

  await employee.goto("/dashboard");
  await expect.poll(() => bellCount(employee)).toBe(employeeBefore + 1);
  await expect.poll(() => mailsTo(EMPLOYEE.email, "Antrag genehmigt").length, { timeout: 15_000 }).toBeGreaterThan(0);
  await employee.goto("/benachrichtigungen");
  const decided = employee.locator("li", { hasText: "Urlaub genehmigt" }).first();
  await expect(decided).toBeVisible();
  await decided.getByRole("button").click();
  await expect(employee).toHaveURL(/\/abwesenheit$/);
  await employee.goto("/dashboard");
  await expect.poll(() => bellCount(employee)).toBe(employeeBefore);

  await employee.goto("/benachrichtigungen");
  await expect(employee.getByRole("navigation", { name: "Kategorie" })).toHaveCount(0);
});

test("an admin's choice for digest holds back the immediate mail, the cron run sends it", async ({ browser, request: api }) => {
  const admin = await (await browser.newContext({ storageState: STATE.admin })).newPage();
  const employee = await (await browser.newContext({ storageState: STATE.employee })).newPage();

  // Employees see only their own kinds; admins also the activity kinds.
  await employee.goto("/konto/benachrichtigungen");
  await expect(employee.getByText("Antrag auf Urlaub oder Abwesenheit entschieden")).toBeVisible();
  await expect(employee.getByText("Urlaub beantragt")).toHaveCount(0);
  await expect(employee.getByRole("region", { name: "Meldungen für die Verwaltung" })).toHaveCount(0);
  await expect(employee.getByLabel("Hinweis auf Resturlaub: in der App")).toBeDisabled();

  await admin.goto("/konto/benachrichtigungen");
  const own = admin.getByRole("region", { name: "Meine Meldungen" });
  const adminPart = admin.getByRole("region", { name: "Meldungen für die Verwaltung" });
  await expect(own.getByText("Urlaub beantragt")).toHaveCount(0);
  await expect(adminPart.getByText("Antrag auf Urlaub oder Abwesenheit entschieden")).toHaveCount(0);
  // Saving the admin part leaves the own part alone (and the other way round).
  await own.getByLabel("Urlaubskonto von der Verwaltung gebucht: in der App").uncheck();
  await own.getByRole("button", { name: "Speichern" }).click();
  await expect(own.getByText("Gespeichert.")).toBeVisible();
  const select = adminPart.getByLabel("Urlaub beantragt: per E-Mail");
  await select.selectOption("DIGEST");
  await adminPart.getByRole("button", { name: "Speichern" }).click();
  await expect(adminPart.getByText("Gespeichert.")).toBeVisible();
  await admin.reload();
  await expect(admin.getByLabel("Urlaubskonto von der Verwaltung gebucht: in der App")).not.toBeChecked();
  await expect(admin.getByLabel("Urlaub beantragt: per E-Mail")).toHaveValue("DIGEST");

  // The digest goes out from any hour on.
  await admin.goto("/admin/benachrichtigungen");
  await admin.locator("#np-digest").fill("0");
  await admin.getByRole("button", { name: "Speichern" }).click();
  await expect(admin.getByText("Einstellungen gespeichert.")).toBeVisible();

  const { from, to } = leaveInWeeks(14);
  const note = `E2E-Digest ${from}`;
  const before = mailsTo(ADMIN.email).length;
  await request(employee, from, to, note);
  await admin.goto("/benachrichtigungen");
  await expect(admin.locator("li", { hasText: "Urlaub beantragt" }).first()).toBeVisible();
  await admin.waitForTimeout(2000);
  expect(mailsTo(ADMIN.email).length).toBe(before);

  // The endpoint refuses callers without the secret.
  const url = "/api/cron/notifications";
  expect((await api.post(url)).status()).toBe(401);
  expect((await api.post(url, { headers: { Authorization: "Bearer wrong" } })).status()).toBe(401);
  expect((await api.get(url, { headers: { Authorization: `Bearer ${CRON_SECRET}` } })).status()).toBe(405);
  expect(mailsTo(ADMIN.email).length).toBe(before);

  const run = await api.post(url, { headers: { Authorization: `Bearer ${CRON_SECRET}` } });
  expect(run.status()).toBe(200);
  expect(run.headers()["cache-control"]).toBe("no-store");
  expect((await run.json()).digestSent).toBeGreaterThanOrEqual(1);
  await expect.poll(() => mailsTo(ADMIN.email, "neue Meldung").length, { timeout: 15_000 }).toBeGreaterThan(0);
  const digest = mailsTo(ADMIN.email, "neue Meldung").at(-1)!;
  expect(digest.text).toContain("Urlaub beantragt");
  expect(digest.text).not.toContain(note);

  // A second run the same day sends no second digest.
  const again = await api.post(url, { headers: { Authorization: `Bearer ${CRON_SECRET}` } });
  expect((await again.json()).digestSent).toBeNull();
  const sent = mailsTo(ADMIN.email).length;
  await admin.waitForTimeout(1000);
  expect(mailsTo(ADMIN.email).length).toBe(sent);

  // The admin page shows when the scheduler last ran.
  await admin.goto("/admin/benachrichtigungen");
  await expect(admin.getByTestId("cron-last-run")).not.toContainText("noch nie");

  // Tidy up: back to the defaults, and the request withdrawn.
  await admin.goto("/konto/benachrichtigungen");
  await adminPart.getByLabel("Urlaub beantragt: per E-Mail").selectOption("IMMEDIATE");
  await adminPart.getByRole("button", { name: "Speichern" }).click();
  await expect(adminPart.getByText("Gespeichert.")).toBeVisible();
  await own.getByLabel("Urlaubskonto von der Verwaltung gebucht: in der App").check();
  await own.getByRole("button", { name: "Speichern" }).click();
  await expect(own.getByText("Gespeichert.")).toBeVisible();
  await admin.goto("/admin/benachrichtigungen");
  await admin.locator("#np-digest").fill("7");
  await admin.getByRole("button", { name: "Speichern" }).click();
  await expect(admin.getByText("Einstellungen gespeichert.")).toBeVisible();
  await employee.goto("/abwesenheit");
  const mine = employee.locator("li", { hasText: note });
  await mine.getByRole("button", { name: "Antrag zurückziehen" }).click();
  await expect(mine).toContainText("zurückgezogen");
});
