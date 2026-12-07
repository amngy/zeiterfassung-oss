import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const runCron = vi.hoisted(() => vi.fn());
vi.mock("@/lib/notify/cron", () => ({ runCron }));

import { DELETE, GET, PATCH, POST, PUT } from "./route";

const SECRET = "s".repeat(40);
const call = (method: string, auth?: string) =>
  new Request("http://app.test/api/cron/notifications", { method, headers: auth ? { authorization: auth } : {} });

describe("POST /api/cron/notifications", () => {
  const original = process.env.CRON_SECRET;
  beforeEach(() => {
    runCron.mockReset();
    runCron.mockResolvedValue({ retried: 0 });
  });
  afterEach(() => {
    if (original === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = original;
  });

  it("does not exist (404) without a secret, or with one that is too short, whatever is sent", async () => {
    delete process.env.CRON_SECRET;
    for (const handler of [POST, GET, PUT, PATCH, DELETE]) {
      const res = await handler(call("POST", `Bearer ${SECRET}`));
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
    process.env.CRON_SECRET = "short";
    expect((await POST(call("POST", "Bearer short"))).status).toBe(404);
    expect(runCron).not.toHaveBeenCalled();
  });

  it("refuses a missing or wrong bearer secret (401) and runs nothing", async () => {
    process.env.CRON_SECRET = SECRET;
    expect((await POST(call("POST"))).status).toBe(401);
    expect((await POST(call("POST", `Bearer ${SECRET}x`))).status).toBe(401);
    expect((await POST(call("POST", SECRET))).status).toBe(401);
    expect(runCron).not.toHaveBeenCalled();
  });

  it("runs with the right secret and is never cached", async () => {
    process.env.CRON_SECRET = SECRET;
    const res = await POST(call("POST", `Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(runCron).toHaveBeenCalledTimes(1);
  });

  it("answers 500 without details when the run fails", async () => {
    process.env.CRON_SECRET = SECRET;
    runCron.mockRejectedValue(new Error("boom with a name"));
    const res = await POST(call("POST", `Bearer ${SECRET}`));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("boom");
  });

  it("only POST is allowed", async () => {
    process.env.CRON_SECRET = SECRET;
    expect((await GET(call("GET", `Bearer ${SECRET}`))).status).toBe(405);
    expect(runCron).not.toHaveBeenCalled();
  });
});
