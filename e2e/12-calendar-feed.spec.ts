import { expect, test } from "@playwright/test";
import { STATE } from "./helpers";

// The employee's calendar feed (#26). Relies on 03-absence, which leaves an
// approved vacation for the employee: the feed must show it, as "abwesend".

test("employee subscribes to the calendar, rotates the URL and the old one stops working", async ({
  browser,
  request,
}) => {
  const page = await (await browser.newContext({ storageState: STATE.employee })).newPage();
  await page.goto("/konto");
  await page.getByRole("button", { name: "Kalender-Abo einrichten" }).click();
  const first = page.locator("code", { hasText: "/api/kalender/" });
  await expect(first).toBeVisible();
  // Only the path: the app builds the URL from its public address, the test
  // reaches the server on its own port.
  const firstUrl = (await first.innerText()).trim();
  const firstPath = new URL(firstUrl).pathname;
  expect(firstPath).toMatch(/^\/api\/kalender\/[A-Za-z0-9_-]{43}\.ics$/);

  // `request` carries no cookies: a calendar client sends none either.
  const feed = await request.get(firstPath);
  expect(feed.status()).toBe(200);
  expect(feed.headers()["content-type"]).toContain("text/calendar");
  expect(feed.headers()["cache-control"]).toContain("no-store");
  expect(feed.headers()["x-robots-tag"]).toBe("noindex");
  const body = await feed.text();
  expect(body).toContain("BEGIN:VCALENDAR");
  expect(body).toContain("Anna Becker (abwesend)");
  expect(body).not.toMatch(/Urlaub|Krank|SICK|VACATION/);

  // Unknown token: a bare 404.
  const wrong = await request.get(`/api/kalender/${"A".repeat(43)}.ics`);
  expect(wrong.status()).toBe(404);

  // Rotation: a new URL, and the old one is gone.
  await page.getByRole("button", { name: "Adresse erneuern" }).click();
  const second = page.locator("code", { hasText: "/api/kalender/" });
  await expect(second).not.toHaveText(firstUrl);
  const secondPath = new URL((await second.innerText()).trim()).pathname;
  expect(secondPath).not.toBe(firstPath);
  expect((await request.get(firstPath)).status()).toBe(404);
  expect((await request.get(secondPath)).status()).toBe(200);
});
