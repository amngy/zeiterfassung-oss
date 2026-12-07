import type { Role } from "@/generated/prisma/client";
import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface User {
    role: Role;
    sessionVersion?: number;
    /** Single sign-on only: epoch seconds at which the session ends (#25). */
    ssoExp?: number;
  }
  interface Session {
    user: {
      id: string;
      role: Role;
      /** User.sessionVersion when the token was issued. */
      sessionVersion: number;
    } & DefaultSession["user"];
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id: string;
    role: Role;
    sv?: number;
    ssoExp?: number;
  }
}
