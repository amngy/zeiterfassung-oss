import NextAuth from "next-auth";
import type { NextFetchEvent, NextRequest } from "next/server";
import { authConfig } from "@/auth.config";
import { SESSION_ONLY_COOKIE, withoutLifetime } from "@/lib/session-cookies";

// Next 16 "proxy" convention (formerly middleware). Uses only the Edge-safe
// Auth.js config: verifies the session JWT and runs the `authorized` callback
// for route protection. No Node-only modules (Prisma/argon2) are imported here.
const { auth } = NextAuth(authConfig);
const authProxy = auth as unknown as (request: NextRequest, event: NextFetchEvent) => Promise<Response | undefined>;

export default async function proxy(request: NextRequest, event: NextFetchEvent): Promise<Response | undefined> {
  const response = await authProxy(request, event);
  // Signed in without "Angemeldet bleiben": Auth.js re-issues the session
  // cookie with a 30-day expiry on every request, which would quietly turn
  // the session into a persistent one. Keep it a browser-session cookie.
  if (!response || !request.cookies.has(SESSION_ONLY_COOKIE)) return response;
  const cookies = response.headers.getSetCookie();
  if (cookies.length === 0) return response;
  response.headers.delete("set-cookie");
  for (const cookie of cookies) response.headers.append("set-cookie", withoutLifetime(cookie));
  return response;
}

export const config = {
  // Run on everything except Auth.js routes, the healthcheck, Next internals,
  // static assets, the manifest and icons — browsers fetch those without the
  // session cookie (also on the sign-in page), so they must stay public — and
  // the on-site terminal. The terminal has no user session — every /terminal
  // route checks its own device cookie — and running Auth.js there would
  // re-issue a leftover user session on every 30 s poll. /sitzung-beendet
  // deletes the session cookie, which the proxy would re-issue on the same
  // response.
  matcher: [
    "/((?!api/auth|api/health|_next/static|_next/image|favicon.ico|manifest\\.webmanifest$|icon$|apple-icon$|app-icon/|terminal(?:/|$)|sitzung-beendet$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?)$).*)",
  ],
};
