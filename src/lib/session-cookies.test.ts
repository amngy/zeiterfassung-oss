import { describe, expect, it } from "vitest";
import { clearSessionCookies, withoutLifetime } from "./session-cookies";

function fakeStore(names: string[]) {
  const deleted: Array<{ name: string; path?: string; secure?: boolean }> = [];
  const store = {
    getAll: () => names.map((name) => ({ name, value: "x" })),
    delete: (opts: { name: string; path?: string; secure?: boolean }) => {
      deleted.push(opts);
    },
  };
  return { store: store as unknown as Parameters<typeof clearSessionCookies>[0], deleted };
}

describe("clearSessionCookies", () => {
  it("deletes plain, __Secure- and chunked session cookies, nothing else", () => {
    const { store, deleted } = fakeStore([
      "authjs.session-token",
      "__Secure-authjs.session-token.0",
      "__Secure-authjs.session-token.1",
      "__Host-authjs.csrf-token",
      "zt_terminal",
    ]);
    clearSessionCookies(store);
    expect(deleted).toEqual([
      { name: "authjs.session-token", path: "/", secure: false },
      { name: "__Secure-authjs.session-token.0", path: "/", secure: true },
      { name: "__Secure-authjs.session-token.1", path: "/", secure: true },
    ]);
  });
});

describe("withoutLifetime", () => {
  it("strips Expires and Max-Age from a session cookie", () => {
    expect(
      withoutLifetime(
        "__Secure-authjs.session-token=abc.def; Path=/; Expires=Mon, 04 Jan 2027 10:00:00 GMT; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax",
      ),
    ).toBe("__Secure-authjs.session-token=abc.def; Path=/; HttpOnly; Secure; SameSite=Lax");
  });

  it("leaves deletions and other cookies alone", () => {
    const deletion = "authjs.session-token=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT";
    const other = "authjs.csrf-token=x; Path=/; Max-Age=60";
    expect(withoutLifetime(deletion)).toBe(deletion);
    expect(withoutLifetime(other)).toBe(other);
  });
});
