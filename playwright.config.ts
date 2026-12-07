import { defineConfig, devices } from "@playwright/test";
import { CRON_SECRET, SMTP_PORT } from "./e2e/helpers";

// End-to-end tests against a running production build and a real, seeded
// PostgreSQL (#27). They change data, so run them against a fresh database:
//   npx prisma migrate deploy && SEED_DEMO=true npm run db:seed
//   npm run build && npm run test:e2e
// See README → Testing.

const PORT = Number(process.env.E2E_PORT ?? 3123);
const baseURL = `http://127.0.0.1:${PORT}`;
// The mail sink of e2e/13-mail.spec.ts listens on SMTP_PORT; the app is started
// with mail switched on and pointed at it. Every other spec runs with mail on too.

// The SSO spec (14-sso) starts oauth2-mock-server itself, on this fixed port;
// the app only needs to know where to find it. The provider is registered at
// app start-up, so these variables go to the webServer here. Nothing else
// notices: password sign-in is unchanged and the login page just gains a button.
const SSO_MOCK_PORT = Number(process.env.E2E_SSO_PORT ?? 9100);

export default defineConfig({
  testDir: "e2e",
  // One shared database: run files one after another, in name order.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL,
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "setup", testMatch: /.*\.setup\.ts/ },
    { name: "chromium", use: { ...devices["Desktop Chrome"] }, dependencies: ["setup"] },
  ],
  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `${baseURL}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      // OIDC redirect URIs and mail links are built from AUTH_URL; a local .env
      // points it at port 3000, but the browser must come back to this server.
      // `next start` answers the SSO callback with a redirect to "localhost", so
      // the SSO spec drives the app under that name and AUTH_URL matches it.
      AUTH_URL: `http://localhost:${PORT}`,
      SMTP_URL: `smtp://127.0.0.1:${SMTP_PORT}`,
      CRON_SECRET,
      MAIL_FROM: "Zeiterfassung <no-reply@zeiterfassung.test>",
      AUTH_OIDC_ID: "e2e-client",
      AUTH_OIDC_SECRET: "e2e-secret",
      AUTH_OIDC_ISSUER: `http://127.0.0.1:${SSO_MOCK_PORT}`,
      AUTH_OIDC_NAME: "SSO",
    },
  },
});
