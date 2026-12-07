// Prisma 7 no longer reads .env by itself. Local development keeps
// DATABASE_URL and the seed settings there; in production the platform sets
// them, and variables that are already set win over the file.
//
// Imported for its side effect, first, by prisma.config.ts (the Prisma CLI)
// and by the scripts in this folder. Next.js loads .env on its own.
import { existsSync } from "node:fs";

if (existsSync(".env")) process.loadEnvFile(".env");
