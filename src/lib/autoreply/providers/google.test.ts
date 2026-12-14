import { createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { ScheduledReply } from "../types";
import { clearVacationBody, createGoogleProvider, parseVacation, signAssertion, tokenForm, vacationBody } from "./google";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const creds = { clientEmail: "app@proj.iam.gserviceaccount.com", privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };

const reply: ScheduledReply = {
  startUtc: new Date("2026-12-20T23:00:00Z"),
  endUtc: new Date("2026-12-27T23:00:00Z"),
  subject: "Abwesenheitsnotiz",
  internalHtml: "<p>i</p>",
  externalHtml: "<p>e</p>",
  plainText: "Ich bin weg.",
  externalAudience: "all",
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function decodePart(part: string) {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

describe("signAssertion", () => {
  it("is an RS256 JWT for the employee, signed with the service account key", () => {
    const jwt = signAssertion(creds, "anna@firma.de", new Date("2026-12-14T10:00:00Z"));
    const [h, c, s] = jwt.split(".") as [string, string, string];
    expect(decodePart(h)).toEqual({ alg: "RS256", typ: "JWT" });
    const claims = decodePart(c);
    expect(claims).toMatchObject({
      iss: "app@proj.iam.gserviceaccount.com",
      sub: "anna@firma.de",
      scope: "https://www.googleapis.com/auth/gmail.settings.basic",
      aud: "https://oauth2.googleapis.com/token",
    });
    expect(claims.exp - claims.iat).toBeLessThanOrEqual(3600);
    expect(createVerify("RSA-SHA256").update(`${h}.${c}`).verify(publicKey, Buffer.from(s, "base64url"))).toBe(true);
  });

  it("the token form carries the jwt-bearer grant", () => {
    const f = tokenForm("abc");
    expect(f.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    expect(f.get("assertion")).toBe("abc");
  });
});

describe("bodies", () => {
  it("scheduled reply to everybody", () => {
    expect(vacationBody(reply)).toEqual({
      enableAutoReply: true,
      responseSubject: "Abwesenheitsnotiz",
      responseBodyPlainText: "Ich bin weg.",
      restrictToDomain: false,
      restrictToContacts: false,
      startTime: String(Date.UTC(2026, 11, 20, 23)),
      endTime: String(Date.UTC(2026, 11, 27, 23)),
    });
  });
  it("audience none restricts to the domain, contactsOnly to contacts", () => {
    expect(vacationBody({ ...reply, externalAudience: "none" })).toMatchObject({ restrictToDomain: true, restrictToContacts: false });
    expect(vacationBody({ ...reply, externalAudience: "contactsOnly" })).toMatchObject({ restrictToDomain: false, restrictToContacts: true });
  });
  it("clear only switches off", () => {
    expect(clearVacationBody()).toEqual({ enableAutoReply: false });
  });
});

describe("parseVacation", () => {
  it("disabled", () => {
    expect(parseVacation({ enableAutoReply: false }).status).toBe("disabled");
    expect(parseVacation({}).status).toBe("disabled");
  });
  it("scheduled with a window", () => {
    const c = parseVacation({ enableAutoReply: true, startTime: "1766271600000", endTime: "1766876400000", responseBodyPlainText: "x", restrictToContacts: true });
    expect(c).toMatchObject({ status: "scheduled", plainText: "x", externalAudience: "contactsOnly" });
    expect(c.startUtc?.getTime()).toBe(1766271600000);
  });
  it("enabled without a window is always on", () => {
    expect(parseVacation({ enableAutoReply: true }).status).toBe("alwaysEnabled");
  });
});

describe("provider", () => {
  function setup(...api: Response[]) {
    const calls: { url: string; method: string; body: unknown; auth?: string }[] = [];
    let tokens = 0;
    const queue = [...api];
    const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u === "https://oauth2.googleapis.com/token") {
        tokens++;
        return json({ access_token: `tok${tokens}`, expires_in: 3600 });
      }
      calls.push({
        url: u,
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
        auth: (init?.headers as Record<string, string>)?.Authorization,
      });
      return queue.shift() ?? json({});
    }) as unknown as typeof fetch;
    return { fn, calls, tokenCount: () => tokens };
  }

  it("does not support forwarding", () => {
    const p = createGoogleProvider(creds, setup().fn);
    expect(p.kind).toBe("google");
    expect(p.supportsForwarding).toBe(false);
    expect(p.addForward).toBeUndefined();
    expect(p.removeForward).toBeUndefined();
  });

  it("reads, applies and clears through settings/vacation", async () => {
    const { fn, calls } = setup(json({ enableAutoReply: false }), json({}), json({}));
    const p = createGoogleProvider(creds, fn);
    expect((await p.read("anna@firma.de")).status).toBe("disabled");
    await p.apply("anna@firma.de", reply);
    await p.clear("anna@firma.de");
    expect(calls.map((c) => [c.method, c.url])).toEqual([
      ["GET", "https://gmail.googleapis.com/gmail/v1/users/me/settings/vacation"],
      ["PUT", "https://gmail.googleapis.com/gmail/v1/users/me/settings/vacation"],
      ["PUT", "https://gmail.googleapis.com/gmail/v1/users/me/settings/vacation"],
    ]);
    expect(calls[1]!.body).toEqual(vacationBody(reply));
    expect(calls[2]!.body).toEqual({ enableAutoReply: false });
    expect(calls[0]!.auth).toBe("Bearer tok1");
  });

  it("caches the token per employee", async () => {
    const { fn, tokenCount } = setup();
    const p = createGoogleProvider(creds, fn);
    await p.read("anna@firma.de");
    await p.read("anna@firma.de");
    expect(tokenCount()).toBe(1);
    await p.read("bernd@firma.de");
    expect(tokenCount()).toBe(2);
  });

  it("an error keeps status and code, not the message", async () => {
    const { fn } = setup(json({ error: { code: 403, status: "PERMISSION_DENIED", message: "anna@firma.de has no access" } }, 403));
    const e = await createGoogleProvider(creds, fn).read("anna@firma.de").catch((x) => x);
    expect(e).toMatchObject({ stage: "read", status: 403, code: "PERMISSION_DENIED" });
    expect(String(e.message)).not.toContain("anna");
  });

  it("a refused token is a token error", async () => {
    const fn = vi.fn(async () => json({ error: "unauthorized_client", error_description: "mail me@x.de" }, 401)) as unknown as typeof fetch;
    await expect(createGoogleProvider(creds, fn).read("anna@firma.de")).rejects.toMatchObject({ stage: "token", status: 401, code: "unauthorized_client" });
  });

  it("a key that cannot sign is a token error without a status", async () => {
    const p = createGoogleProvider({ clientEmail: "a@b.de", privateKey: "not a key" }, setup().fn);
    await expect(p.read("anna@firma.de")).rejects.toMatchObject({ stage: "token", status: null, code: "invalid_key" });
  });

  it("never follows a redirect", async () => {
    const { fn } = setup();
    const spy = vi.fn(fn);
    await createGoogleProvider(creds, spy as unknown as typeof fetch).read("a@b.de");
    for (const c of spy.mock.calls) expect(c[1]!.redirect).toBe("error");
  });
});
