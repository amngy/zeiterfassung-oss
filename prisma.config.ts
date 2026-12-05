import "./prisma/load-env";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    // Read directly instead of with Prisma's env() helper, which throws when
    // the variable is missing: `prisma generate` (run by `npm install`) needs
    // no database and must work without one configured.
    url: process.env.DATABASE_URL ?? "",
  },
});
