import fs from "node:fs";
import path from "node:path";
import { simpleParser } from "mailparser";
import { SMTPServer } from "smtp-server";
import { expect, type Page } from "@playwright/test";
import { totpCode, totpStep } from "../src/lib/totp";

/** Port of the in-process SMTP sink that e2e/13-mail.spec.ts starts. */
export const SMTP_PORT = Number(process.env.E2E_SMTP_PORT ?? 3125);

/** Bearer secret of POST /api/cron/notifications; the app is started with it (playwright.config.ts). */
export const CRON_SECRET = process.env.E2E_CRON_SECRET ?? "e2e-cron-secret-0123456789abcdef0123456789";

export const EMPLOYEE = { email: "anna@firma.de", password: "Mitarbeiter!2026", name: "Anna Becker" };
export const ADMIN = {
  email: process.env.SEED_ADMIN_EMAIL ?? "admin@firma.de",
  password: process.env.SEED_ADMIN_PASSWORD ?? "ChangeMe!2026",
};

const AUTH_DIR = path.join(import.meta.dirname, ".auth");
export const STATE = {
  employee: path.join(AUTH_DIR, "employee.json"),
  admin: path.join(AUTH_DIR, "admin.json"),
};
const SECRET_FILE = path.join(AUTH_DIR, "admin-totp.txt");

export function saveAdminSecret(secret: string): void {
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  fs.writeFileSync(SECRET_FILE, secret);
}

/**
 * A code the server has not seen yet: each code works once, so take the next
 * 30-second step (still inside the accepted window) rather than the current.
 */
export function nextAdminCode(): string {
  return totpCode(fs.readFileSync(SECRET_FILE, "utf8").trim(), totpStep(new Date()) + 1);
}

export async function signIn(page: Page, who: { email: string; password: string }, code?: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("E-Mail-Adresse").fill(who.email);
  await page.locator("#password").fill(who.password);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  if (code) {
    await page.locator("#code").fill(code);
    await page.getByRole("button", { name: "Code bestätigen" }).click();
  }
  await expect(page).toHaveURL(/\/(dashboard|konto)/);
}

/** "YYYY-MM-DD" of a date in Europe/Berlin. */
export function berlinDay(d: Date): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(d);
}

/** The value of the <option> for `name` in a <select>, i.e. the user id. */
export async function userIdFor(page: Page, selectId: string, name: string): Promise<string> {
  const value = await page.locator(`#${selectId} option`, { hasText: name }).first().getAttribute("value");
  if (!value) throw new Error(`no option for ${name}`);
  return value;
}

const DAY_MS = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Monday to Friday of the second full week of last month (Berlin): far enough
 * back to be editable history, inside one month for the monthly views.
 */
export function lastMonthWeek(now = new Date()): { from: string; to: string; month: string } {
  const [y, m] = berlinDay(now).split("-").map(Number) as [number, number];
  const first = Date.UTC(m === 1 ? y - 1 : y, m === 1 ? 11 : m - 2, 1);
  const dow = new Date(first).getUTCDay(); // 0 = Sunday
  const firstMonday = first + ((8 - dow) % 7) * DAY_MS;
  const monday = firstMonday + 7 * DAY_MS;
  return { from: isoDay(monday), to: isoDay(monday + 4 * DAY_MS), month: isoDay(monday).slice(0, 7) };
}

/** Tuesday and Wednesday `weeks` weeks ahead, clear of anything seeded or of another spec's. */
export function leaveInWeeks(weeks: number, now = new Date()): { from: string; to: string } {
  const base = Date.parse(`${berlinDay(now)}T00:00:00Z`) + weeks * 7 * DAY_MS;
  const dow = new Date(base).getUTCDay();
  const tuesday = base + ((9 - dow) % 7) * DAY_MS;
  return { from: isoDay(tuesday), to: isoDay(tuesday + DAY_MS) };
}

/** Tuesday and Wednesday about nine weeks ahead, clear of anything seeded. */
export function futureLeave(now = new Date()): { from: string; to: string } {
  const base = Date.parse(`${berlinDay(now)}T00:00:00Z`) + 63 * DAY_MS;
  const dow = new Date(base).getUTCDay();
  const tuesday = base + ((9 - dow) % 7) * DAY_MS;
  return { from: isoDay(tuesday), to: isoDay(tuesday + DAY_MS) };
}

/** "Di, 15.12.2026", how the app prints a day. */
export function germanDay(key: string): string {
  const [y, m, d] = key.split("-");
  const dow = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"][new Date(`${key}T00:00:00Z`).getUTCDay()];
  return `${dow}, ${d}.${m}.${y}`;
}

/** Port of the SMTP sink in e2e/16 and 17; an allowed SMTP port, as the in-app form only takes those. */
export const APP_MAIL_PORT = Number(process.env.E2E_APP_MAIL_PORT ?? 2525);

/** The second app server (no SMTP_URL, mail set up in the form), see playwright.config.ts. */
export const APP_PORT = Number(process.env.E2E_APP_PORT ?? 3126);

export interface SinkMail {
  to: string;
  subject: string;
  text: string;
}

/**
 * A tiny in-process SMTP server for the specs. It accepts any login and keeps
 * the credentials it was given, so a spec can check the stored password arrives.
 */
export async function startMailSink(port: number) {
  const inbox: SinkMail[] = [];
  const logins: { user: string; password: string }[] = [];
  const sink = new SMTPServer({
    authOptional: true,
    allowInsecureAuth: true,
    disabledCommands: ["STARTTLS"],
    onAuth(auth, _session, done) {
      logins.push({ user: auth.username ?? "", password: auth.password ?? "" });
      done(null, { user: auth.username });
    },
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
    sink.listen(port, "127.0.0.1", resolve);
  });
  return {
    inbox,
    logins,
    close: () => new Promise<void>((resolve) => sink.close(() => resolve())),
  };
}
