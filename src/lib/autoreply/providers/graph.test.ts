import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearGraphTokenCache } from "@/lib/graph/token";
import type { GraphTransport } from "@/lib/mail/config";
import { AutoReplyError, type ScheduledReply } from "../types";
import { applyBody, clearBody, createGraphProvider, FORWARD_RULE_NAME, parseCurrent, readUrl, ruleBody, ruleUrl, rulesUrl, settingsUrl } from "./graph";

const transport: GraphTransport = {
  kind: "graph",
  tenantId: "11111111-2222-3333-4444-555555555555",
  clientId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
  credential: { type: "secret", secret: "s3cret" },
};

const reply: ScheduledReply = {
  startUtc: new Date("2026-12-20T23:00:00Z"),
  endUtc: new Date("2026-12-27T23:00:00Z"),
  subject: "ignored by Graph",
  internalHtml: "<p>Intern</p>",
  externalHtml: "<p>Extern</p>",
  plainText: "Extern",
  externalAudience: "contactsOnly",
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const empty = (status: number) => new Response(null, { status });

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

/** A fetch that answers the token request and then the given responses in order. */
function mockFetch(...responses: (Response | Error)[]) {
  const calls: Call[] = [];
  const queue = [...responses];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.includes("login.microsoftonline.com")) return json({ access_token: "tok", expires_in: 3600 });
    calls.push({
      url: u,
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    const next = queue.shift();
    if (!next) throw new Error("unexpected call");
    if (next instanceof Error) throw next;
    return next;
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

beforeEach(() => clearGraphTokenCache());

describe("urls", () => {
  it("encode the mailbox", () => {
    expect(readUrl("anna@firma.de")).toBe("https://graph.microsoft.com/v1.0/users/anna%40firma.de/mailboxSettings/automaticRepliesSetting");
    expect(settingsUrl("a/../b")).toBe("https://graph.microsoft.com/v1.0/users/a%2F..%2Fb/mailboxSettings");
    expect(rulesUrl("1234")).toBe("https://graph.microsoft.com/v1.0/users/1234/mailFolders/inbox/messageRules");
    expect(ruleUrl("1234", "r/1")).toBe("https://graph.microsoft.com/v1.0/users/1234/mailFolders/inbox/messageRules/r%2F1");
  });
});

describe("bodies", () => {
  it("apply schedules the reply in UTC", () => {
    expect(applyBody(reply)).toEqual({
      automaticRepliesSetting: {
        status: "scheduled",
        scheduledStartDateTime: { dateTime: "2026-12-20T23:00:00.0000000", timeZone: "UTC" },
        scheduledEndDateTime: { dateTime: "2026-12-27T23:00:00.0000000", timeZone: "UTC" },
        internalReplyMessage: "<p>Intern</p>",
        externalReplyMessage: "<p>Extern</p>",
        externalAudience: "contactsOnly",
      },
    });
  });

  it("clear disables", () => {
    expect(clearBody()).toEqual({ automaticRepliesSetting: { status: "disabled" } });
  });

  it("the rule redirects every message, with loop exceptions", () => {
    expect(ruleBody(["karl@firma.de"])).toEqual({
      displayName: FORWARD_RULE_NAME,
      sequence: 1,
      isEnabled: true,
      actions: { redirectTo: [{ emailAddress: { address: "karl@firma.de" } }] },
      exceptions: { isAutomaticForward: true, isAutomaticReply: true },
    });
    expect(FORWARD_RULE_NAME).toBe("Zeiterfassung: Weiterleitung während Abwesenheit");
    expect(ruleBody(["a@x.de"])).not.toHaveProperty("conditions");
  });
});

describe("parseCurrent", () => {
  it("reads a scheduled reply", () => {
    const c = parseCurrent({
      status: "scheduled",
      externalAudience: "all",
      internalReplyMessage: "<p>i</p>",
      externalReplyMessage: "<p>e</p>",
      scheduledStartDateTime: { dateTime: "2026-12-20T23:00:00.0000000", timeZone: "UTC" },
      scheduledEndDateTime: { dateTime: "2026-12-27T23:00:00.0000000", timeZone: "UTC" },
    });
    expect(c.status).toBe("scheduled");
    expect(c.startUtc?.toISOString()).toBe("2026-12-20T23:00:00.000Z");
    expect(c.endUtc?.toISOString()).toBe("2026-12-27T23:00:00.000Z");
    expect(c.externalAudience).toBe("all");
  });
  it("a window in another time zone is not guessed at", () => {
    const c = parseCurrent({ status: "scheduled", scheduledStartDateTime: { dateTime: "2026-12-21T00:00:00", timeZone: "W. Europe Standard Time" } });
    expect(c.startUtc).toBeUndefined();
  });
  it("an unknown status reads as disabled", () => {
    expect(parseCurrent({ status: "weird" }).status).toBe("disabled");
    expect(parseCurrent({}).status).toBe("disabled");
    expect(parseCurrent({ status: "alwaysEnabled" }).status).toBe("alwaysEnabled");
  });
});

describe("provider", () => {
  it("reads", async () => {
    const { fn, calls } = mockFetch(json({ status: "disabled" }));
    const p = createGraphProvider(transport, fn);
    expect(p.kind).toBe("graph");
    expect(p.supportsForwarding).toBe(true);
    expect(await p.read("anna@firma.de")).toEqual(expect.objectContaining({ status: "disabled" }));
    expect(calls[0]).toMatchObject({ method: "GET", url: readUrl("anna@firma.de") });
    expect(calls[0]!.headers.Authorization).toBe("Bearer tok");
  });

  it("applies with a PATCH to mailboxSettings", async () => {
    const { fn, calls } = mockFetch(json({}));
    await createGraphProvider(transport, fn).apply("anna@firma.de", reply);
    expect(calls[0]).toMatchObject({ method: "PATCH", url: settingsUrl("anna@firma.de"), body: applyBody(reply) });
    expect(calls[0]!.headers["Content-Type"]).toBe("application/json");
  });

  it("clears with status disabled", async () => {
    const { fn, calls } = mockFetch(json({}));
    await createGraphProvider(transport, fn).clear("anna@firma.de");
    expect(calls[0]).toMatchObject({ method: "PATCH", body: { automaticRepliesSetting: { status: "disabled" } } });
  });

  it("creates the rule and returns its id", async () => {
    const { fn, calls } = mockFetch(json({ id: "AQMkADA", displayName: FORWARD_RULE_NAME }, 201));
    const r = await createGraphProvider(transport, fn).addForward!("anna@firma.de", ["karl@firma.de"]);
    expect(r).toEqual({ ruleId: "AQMkADA" });
    expect(calls[0]).toMatchObject({ method: "POST", url: rulesUrl("anna@firma.de"), body: ruleBody(["karl@firma.de"]) });
  });

  it("a created rule without an id is an error", async () => {
    const { fn } = mockFetch(json({}, 201));
    await expect(createGraphProvider(transport, fn).addForward!("a@b.de", ["c@b.de"])).rejects.toMatchObject({ stage: "forward", code: "no_rule_id" });
  });

  it("deletes the rule; 404 counts as done", async () => {
    const ok = mockFetch(empty(204));
    await createGraphProvider(transport, ok.fn).removeForward!("anna@firma.de", "AQMkADA");
    expect(ok.calls[0]).toMatchObject({ method: "DELETE", url: ruleUrl("anna@firma.de", "AQMkADA") });
    const gone = mockFetch(json({ error: { code: "ErrorItemNotFound" } }, 404));
    await expect(createGraphProvider(transport, gone.fn).removeForward!("anna@firma.de", "x")).resolves.toBeUndefined();
  });

  it("deleting a rule fails on other errors", async () => {
    const { fn } = mockFetch(json({ error: { code: "ErrorAccessDenied", message: "secret@firma.de" } }, 403));
    await expect(createGraphProvider(transport, fn).removeForward!("a@b.de", "x")).rejects.toMatchObject({ stage: "unforward", status: 403, code: "ErrorAccessDenied" });
  });

  it("test is a read and writes nothing", async () => {
    const { fn, calls } = mockFetch(json({ status: "disabled" }));
    await createGraphProvider(transport, fn).test("anna@firma.de");
    expect(calls.map((c) => c.method)).toEqual(["GET"]);
  });

  it("an error keeps the code, never the message", async () => {
    const { fn } = mockFetch(json({ error: { code: "ErrorInvalidUser", message: "The user anna@firma.de was not found" } }, 404));
    const e = await createGraphProvider(transport, fn).read("anna@firma.de").catch((x) => x);
    expect(e).toBeInstanceOf(AutoReplyError);
    expect(e).toMatchObject({ stage: "read", status: 404, code: "ErrorInvalidUser" });
    expect(String(e.message)).not.toContain("anna");
  });

  it("a token failure is a token stage error", async () => {
    const fn = vi.fn(async () => json({ error: "invalid_client", error_codes: [7000215] }, 401)) as unknown as typeof fetch;
    await expect(createGraphProvider(transport, fn).read("a@b.de")).rejects.toMatchObject({ stage: "token", status: 401, code: "AADSTS7000215" });
  });

  it("a network failure has no status", async () => {
    const { fn } = mockFetch(Object.assign(new Error("boom"), { cause: { code: "ECONNREFUSED" } }));
    await expect(createGraphProvider(transport, fn).read("a@b.de")).rejects.toMatchObject({ stage: "read", status: null, code: "ECONNREFUSED" });
  });

  it("never follows a redirect and has a timeout", async () => {
    const { fn } = mockFetch(json({ status: "disabled" }));
    const spy = vi.fn(fn);
    await createGraphProvider(transport, spy as unknown as typeof fetch).read("a@b.de");
    const init = spy.mock.calls.find((c) => String(c[0]).includes("graph.microsoft.com"))![1]!;
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("retries once with a fresh token after a 401", async () => {
    const { fn, calls } = mockFetch(json({ error: { code: "InvalidAuthenticationToken" } }, 401), json({ status: "disabled" }));
    const c = await createGraphProvider(transport, fn).read("a@b.de");
    expect(c.status).toBe("disabled");
    expect(calls).toHaveLength(2);
  });
});
