import { SMTPServer } from "smtp-server";
import { simpleParser } from "mailparser";
import { expect, test, type Page } from "@playwright/test";
import { SMTP_PORT, signIn, STATE } from "./helpers";

// Mail: invitation and "Passwort vergessen", against a tiny in-process SMTP
// sink that plays the mail server. The app is started with SMTP_URL pointing
// here (playwright.config.ts). Uses an account of its own, created below, so no
// other spec's login is touched.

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

const stamp = Date.now();
const person = { name: "Mail Test", email: `mailtest+${stamp}@firma.de` };
const FIRST = "Erstes-Passwort-2026";
const SECOND = "Zweites-Passwort-2026";

/**
 * The link of the newest mail to the person once more than `seen` have arrived,
 * as a path (the origin in the mail may differ from the test's).
 */
async function waitForLink(seen = 0): Promise<string> {
  await expect.poll(mailsToPerson, { timeout: 15_000 }).toBeGreaterThan(seen);
  const mail = inbox.filter((m) => m.to.includes(person.email)).at(-1)!;
  const match = /https?:\/\/\S+(\/passwort-setzen\/[A-Za-z0-9_-]{43})/.exec(mail.text);
  expect(match, mail.text).not.toBeNull();
  return match![1]!;
}

const mailsToPerson = () => inbox.filter((m) => m.to.includes(person.email)).length;

async function setPassword(page: Page, link: string, password: string): Promise<void> {
  await page.goto(link);
  await page.getByLabel("Neues Passwort").fill(password);
  await page.getByLabel("Passwort wiederholen").fill(password);
  await page.getByRole("button", { name: "Passwort speichern" }).click();
  await expect(page.getByText("Das Passwort wurde gespeichert.")).toBeVisible();
}

let inviteLink = "";
let resetLink = "";

test.describe("invitation", () => {
  test.use({ storageState: STATE.admin });

  test("an account created without a password gets an invitation", async ({ page }) => {
    await page.goto("/admin/mitarbeitende");
    await page.locator("#c-name").fill(person.name);
    await page.locator("#c-email").fill(person.email);
    await expect(page.locator("#c-pw")).not.toHaveAttribute("required", "");
    await page.getByRole("button", { name: "Konto anlegen" }).click();
    await expect(page).toHaveURL(/\/admin\/mitarbeitende\/[a-z0-9]+$/);
    await expect(page.getByText("Einladung offen")).toBeVisible();

    inviteLink = await waitForLink();
    const mail = inbox.filter((m) => m.to.includes(person.email)).at(-1)!;
    expect(mail.subject).toContain("Einladung");
    expect(mail.text).toContain(person.email);
  });
});

test.describe("password reset", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("the login page offers the reset; an invited account cannot sign in yet", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("link", { name: "Passwort vergessen?" })).toBeVisible();
    await page.getByLabel("E-Mail-Adresse").fill(person.email);
    await page.locator("#password").fill(FIRST);
    await page.getByRole("button", { name: "Anmelden", exact: true }).click();
    await expect(page.getByText("E-Mail-Adresse oder Passwort ist falsch.")).toBeVisible();
  });

  test("a pending invitation gets no reset mail", async ({ page }) => {
    const before = mailsToPerson();
    await page.goto("/passwort-vergessen");
    await page.getByLabel("E-Mail-Adresse").fill(person.email);
    await page.getByRole("button", { name: "Link senden" }).click();
    await expect(page.getByText("Wenn zu dieser E-Mail-Adresse ein Konto besteht")).toBeVisible();
    await page.waitForTimeout(1500);
    expect(mailsToPerson()).toBe(before);
  });

  test("the invitation link sets the first password, once", async ({ page }) => {
    await setPassword(page, inviteLink, FIRST);
    await signIn(page, { email: person.email, password: FIRST });

    await page.context().clearCookies();
    await page.goto(inviteLink);
    await expect(page.getByRole("heading", { name: "Link ungültig" })).toBeVisible();
  });

  test("forgotten password: the link arrives, sets a new password, and works once", async ({ page }) => {
    const before = mailsToPerson();
    await page.goto("/passwort-vergessen");
    const message = page.getByText("Wenn zu dieser E-Mail-Adresse ein Konto besteht");
    await page.getByLabel("E-Mail-Adresse").fill(person.email);
    await page.getByRole("button", { name: "Link senden" }).click();
    await expect(message).toBeVisible();
    resetLink = await waitForLink(before);
    expect(mailsToPerson()).toBe(before + 1);

    // A second request within five minutes sends nothing.
    await page.goto("/passwort-vergessen");
    await page.getByLabel("E-Mail-Adresse").fill(person.email);
    await page.getByRole("button", { name: "Link senden" }).click();
    await expect(message).toBeVisible();
    await page.waitForTimeout(1500);
    expect(mailsToPerson()).toBe(before + 1);

    await setPassword(page, resetLink, SECOND);
    await signIn(page, { email: person.email, password: SECOND });

    // The old password no longer works, and the link is spent.
    await page.context().clearCookies();
    await page.goto("/login");
    await page.getByLabel("E-Mail-Adresse").fill(person.email);
    await page.locator("#password").fill(FIRST);
    await page.getByRole("button", { name: "Anmelden", exact: true }).click();
    await expect(page.getByText("E-Mail-Adresse oder Passwort ist falsch.")).toBeVisible();

    await page.goto(resetLink);
    await expect(page.getByRole("heading", { name: "Link ungültig" })).toBeVisible();
  });

  test("an unknown address gets the same answer and no mail", async ({ page }) => {
    const before = inbox.length;
    await page.goto("/passwort-vergessen");
    await page.getByLabel("E-Mail-Adresse").fill(`nobody+${stamp}@firma.de`);
    await page.getByRole("button", { name: "Link senden" }).click();
    await expect(page.getByText("Wenn zu dieser E-Mail-Adresse ein Konto besteht")).toBeVisible();
    await page.waitForTimeout(1500);
    expect(inbox.length).toBe(before);
  });

  test("a made-up link is refused", async ({ page }) => {
    await page.goto(`/passwort-setzen/${"A".repeat(43)}`);
    await expect(page.getByRole("heading", { name: "Link ungültig" })).toBeVisible();
  });
});
