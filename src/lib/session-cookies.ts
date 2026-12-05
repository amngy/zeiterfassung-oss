import type { cookies } from "next/headers";

type CookieStore = Awaited<ReturnType<typeof cookies>>;

/**
 * Delete every Auth.js session cookie on this response, including chunked
 * ".0"/".1" parts. Over HTTPS Auth.js names them "__Secure-…", and browsers
 * ignore a deletion of such a cookie unless it also carries Secure — a plain
 * `cookies().delete(name)` would leave the session in place in production.
 */
export function clearSessionCookies(store: CookieStore): void {
  for (const { name } of store.getAll()) {
    if (!name.includes("authjs.session-token")) continue;
    store.delete({
      name,
      path: "/",
      secure: name.startsWith("__Secure-") || name.startsWith("__Host-"),
    });
  }
}

/**
 * Marker set at sign-in when "Angemeldet bleiben" was left unchecked. It is a
 * session cookie itself, so it disappears with the browser session.
 */
export const SESSION_ONLY_COOKIE = "zt_session_only";

/**
 * One Set-Cookie header value with its lifetime removed, if it sets an Auth.js
 * session cookie. Auth.js re-issues that cookie with a 30-day expiry on every
 * request through the proxy; without Expires/Max-Age the browser keeps it only
 * until it closes. A deletion (empty value) is left alone.
 */
export function withoutLifetime(setCookie: string): string {
  const [pair = "", ...attributes] = setCookie.split(";");
  const eq = pair.indexOf("=");
  const name = eq < 0 ? pair : pair.slice(0, eq);
  if (!name.includes("authjs.session-token") || eq < 0 || pair.slice(eq + 1).trim() === "") return setCookie;
  return [pair, ...attributes.filter((a) => !/^\s*(expires|max-age)\s*=/i.test(a))].join(";");
}
