/**
 * Prisma client factory.
 *
 * Prisma 7 is driver-adapter based: the connection to PostgreSQL is opened
 * through @prisma/adapter-pg and the query compiler runs as bundled WASM, so
 * no engine binary download is required to *use* the client.
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";

export type SkillDockPrisma = PrismaClient;

export interface PrismaClientOptions {
  /** postgres:// connection string. Defaults to DATABASE_URL. */
  connectionString?: string;
  /** Explicit max pool size (defaults to Prisma/pg defaults). */
  maxConnections?: number;
}

export function createPrismaClient(options: PrismaClientOptions = {}): SkillDockPrisma {
  const connectionString =
    options.connectionString ?? process.env.DATABASE_URL ?? undefined;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is not set: provide a PostgreSQL connection string via the environment",
    );
  }
  const adapter = new PrismaPg({
    connectionString,
    max: options.maxConnections,
  });
  return new PrismaClient({ adapter });
}

/** Returns a client suitable for health checks (SELECT 1). */
export async function pingDatabase(prisma: SkillDockPrisma): Promise<boolean> {
  const result = await prisma.$queryRaw`SELECT 1`;
  return Array.isArray(result) && result.length === 1;
}
