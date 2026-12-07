import { OAuth2Server } from "oauth2-mock-server";
import { PrismaPg } from "@prisma/adapter-pg";
import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "../src/generated/prisma/client";
import { EMPLOYEE } from "./helpers";

// Single sign-on (#25) through the generic OIDC provider, against
// oauth2-mock-server. The app registers the provider at start-up from
// AUTH_OIDC_ID / _SECRET / _ISSUER, which playwright.config.ts sets for the
// webServer (issuer http://127.0.0.1:<E2E_SSO_PORT, default 9100>). The mock is
// started here, in the test process, so its hooks can change the identity per
// test. The database is put back after every test.

const PORT = Number(process.env.E2E_SSO_PORT ?? 9100);
const GENERIC_ERROR = "Anmeldung nicht möglich. Bitte wenden Sie sich an die Administration.";

if (!process.env.DATABASE_URL && !process.env.CI) {
  try {
    process.loadEnvFile(".env");
  } catch {
    // DATABASE_URL must then come from the environment.
  }
}

let server: OAuth2Server;
let prisma: PrismaClient;

// What the mock puts into the next ID token (and userinfo response).
let identity: { sub: string; email?: string; email_verified?: boolean };

test.describe.configure({ mode: "serial" });
// AUTH_URL (playwright.config.ts) names "localhost", so the browser must too.
test.use({ baseURL: `http://localhost:${process.env.E2E_PORT ?? 3123}` });

test.beforeAll(async () => {
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
  server = new OAuth2Server();
  await server.issuer.keys.generate("RS256");
  server.service.on("beforeTokenSigning", (token) => {
    Object.assign(token.payload, identity);
  });
  server.service.on("beforeUserinfo", (response) => {
    Object.assign(response.body as object, identity);
  });
  await server.start(PORT, "127.0.0.1");
  server.issuer.url = `http://127.0.0.1:${PORT}`;
});

test.afterAll(async () => {
  await server?.stop();
  await prisma?.$disconnect();
});

test.beforeEach(() => {
  identity = { sub: "e2e-subject-anna", email: EMPLOYEE.email, email_verified: true };
});

test.afterEach(async () => {
  await prisma.account.deleteMany({ where: { provider: "oidc" } });
  await prisma.user.updateMany({ where: { email: { in: [EMPLOYEE.email] } }, data: { active: true } });
});

async function startSso(page: Page): Promise<void> {
  // Leave the previous page first: its link prefetches are still in flight, and
  // each response through the proxy re-issues the session cookie, which would
  // undo clearCookies and send /login straight on to the dashboard.
  await page.goto("about:blank");
  await page.context().clearCookies();
  await page.goto("/login");
  await page.waitForLoadState("networkidle"); // let the form hydrate before submitting it
  await page.getByRole("button", { name: "Mit SSO anmelden" }).click();
}

async function expectSignedIn(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/(dashboard|konto)/);
  await expect(page.getByRole("button", { name: /Einstempeln|Ausstempeln|Pause beenden/ })).toBeVisible();
}

async function expectRefused(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/login\?error=sso/);
  await expect(page.getByText(GENERIC_ERROR)).toBeVisible();
}

const accountsOf = (email: string) => prisma.account.findMany({ where: { user: { email }, provider: "oidc" } });

test("first login links the employee by e-mail", async ({ page }) => {
  expect(await accountsOf(EMPLOYEE.email)).toHaveLength(0);
  await startSso(page);
  await expectSignedIn(page);
  const accounts = await accountsOf(EMPLOYEE.email);
  expect(accounts).toHaveLength(1);
  expect(accounts[0]!.subject).toBe("e2e-subject-anna");
});

test("a second login works by subject, even when the IdP sends another e-mail", async ({ page }) => {
  await startSso(page);
  await expectSignedIn(page);

  identity = { sub: "e2e-subject-anna", email: "someone.else@example.com", email_verified: true };
  await startSso(page);
  await expectSignedIn(page);
  expect(await accountsOf(EMPLOYEE.email)).toHaveLength(1);
});

test("an unknown subject with an unknown e-mail is refused", async ({ page }) => {
  identity = { sub: "e2e-stranger", email: "nobody@example.com", email_verified: true };
  await startSso(page);
  await expectRefused(page);
});

test("an unverified e-mail is not used to link", async ({ page }) => {
  identity = { sub: "e2e-subject-anna", email: EMPLOYEE.email, email_verified: false };
  await startSso(page);
  await expectRefused(page);
  expect(await accountsOf(EMPLOYEE.email)).toHaveLength(0);
});

test("an inactive user is refused with the generic message", async ({ page }) => {
  await startSso(page);
  await expectSignedIn(page);

  await prisma.user.update({ where: { email: EMPLOYEE.email }, data: { active: false } });
  await startSso(page);
  await expectRefused(page);

  // Also for a first login (no account yet).
  await prisma.account.deleteMany({ where: { provider: "oidc" } });
  await startSso(page);
  await expectRefused(page);
  expect(await accountsOf(EMPLOYEE.email)).toHaveLength(0);
});

test("an administrator is never linked by e-mail", async ({ page }) => {
  const adminEmail = process.env.SEED_ADMIN_EMAIL ?? "admin@firma.de";
  identity = { sub: "e2e-subject-admin", email: adminEmail, email_verified: true };
  await startSso(page);
  await expectRefused(page);
  expect(await prisma.account.count({ where: { provider: "oidc" } })).toBe(0);
});

test("a provider error while signed in shows the failed link on Mein Konto", async ({ page }) => {
  // A failed "Verknüpfen" (e.g. the provider rejects the client secret) comes
  // back to /login with an error. Signed in, that must not end silently on the
  // dashboard.
  await startSso(page);
  await expectSignedIn(page);
  await page.goto("/login?error=OAuthCallbackError");
  await expect(page).toHaveURL(/\/konto\?linked=0$/);
  await expect(page.getByText("Die Verknüpfung war nicht möglich.")).toBeVisible();
});
