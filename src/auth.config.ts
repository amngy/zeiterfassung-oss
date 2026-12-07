import type { NextAuthConfig } from "next-auth";
import type { Role } from "@/generated/prisma/client";

/**
 * Edge-safe Auth.js configuration shared by the middleware and the full Node
 * config. It must NOT import Prisma, argon2, or any other Node-only module,
 * the middleware runs on the Edge runtime.
 */
export const authConfig = {
  trustHost: true,
  pages: { signIn: "/login" },
  session: {
    strategy: "jwt",
    maxAge: 60 * 60 * 24 * 30, // 30 days (rolling); "remember me" downgrade in actions
    updateAge: 60 * 60 * 24, // refresh once per day
  },
  callbacks: {
    // Route protection, runs in middleware for every matched request.
    authorized({ auth, request }) {
      const { nextUrl } = request;
      const path = nextUrl.pathname;
      const isLoggedIn = !!auth?.user;
      const isAdmin = auth?.user?.role === "ADMIN";

      if (path.startsWith("/login")) {
        if (isLoggedIn) {
          // Signed in already, yet sent back here with an error: that is a
          // failed SSO link from Mein Konto (e.g. the provider rejected the
          // client secret). Show it there instead of silently on the dashboard.
          const target = nextUrl.searchParams.has("error") ? "/konto?linked=0" : "/dashboard";
          return Response.redirect(new URL(target, nextUrl));
        }
        return true;
      }

      // Password reset and invitation: reached from a mail, before (or without)
      // a session. The single-use link is the credential.
      if (path === "/passwort-vergessen" || path.startsWith("/passwort-setzen/")) return true;

      if (!isLoggedIn) return false; // → Auth.js redirects to the sign-in page

      // Admin area is ADMIN-only; employees are bounced to their dashboard.
      if (path.startsWith("/admin") && !isAdmin) {
        return Response.redirect(new URL("/dashboard", nextUrl));
      }

      return true;
    },
    jwt({ token, user, account }) {
      if (user) {
        // An SSO sign-in must have been resolved to an app user by the signIn
        // callback (it stamps `ssoExp`). If it was not, issue no session at
        // all rather than one carrying the IdP's identity.
        const ssoExp = (user as { ssoExp?: number }).ssoExp;
        if (account && account.type !== "credentials" && typeof ssoExp !== "number") return null;
        token.id = user.id as string;
        token.role = (user as { role: Role }).role;
        token.sv = (user as { sessionVersion?: number }).sessionVersion ?? 0;
        // Auth.js has one global maxAge; SSO sessions are shorter. A password
        // sign-in starts a fresh token, so it never carries a stale expiry.
        if (typeof ssoExp === "number") token.ssoExp = ssoExp;
        else delete token.ssoExp;
      }
      // Returning null makes Auth.js clear the session cookie (route handler and
      // proxy alike), so an expired SSO session is simply signed out.
      if (typeof token.ssoExp === "number" && token.ssoExp * 1000 <= Date.now()) return null;
      return token;
    },
    session({ session, token }) {
      if (session.user) {
        // token.id/role are written by the jwt callback above.
        session.user.id = token.id as string;
        session.user.role = token.role as Role;
        // Tokens from before this field existed count as version 0.
        session.user.sessionVersion = (token.sv as number | undefined) ?? 0;
      }
      return session;
    },
  },
  providers: [], // real provider lives in auth.ts (Node runtime only)
} satisfies NextAuthConfig;
