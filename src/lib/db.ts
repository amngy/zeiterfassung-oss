import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

// Reuse a single PrismaClient across hot-reloads in development to avoid
// exhausting database connections.
const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

function createClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  // Prisma's `?schema=` URL parameter is not known to the pg driver; pass it
  // on so a non-default schema keeps working.
  let schema: string | undefined;
  try {
    schema = new URL(connectionString ?? "").searchParams.get("schema") ?? undefined;
  } catch {
    // No or unparsable URL: the first query reports it.
  }
  const adapter = new PrismaPg(
    {
      connectionString,
      // The pg driver waits for a connection without limit by default; give up
      // after 5 s as before, so an unreachable database fails the health check
      // instead of hanging it.
      connectionTimeoutMillis: 5_000,
    },
    { schema },
  );
  return new PrismaClient({
    adapter,
    log:
      process.env.NODE_ENV === "development"
        ? ["warn", "error"]
        : ["error"],
  });
}

export const prisma = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
