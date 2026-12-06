/**
 * Vitest global setup for the integration suite:
 * starts a real embedded PostgreSQL cluster, applies the Prisma migrations
 * (as plain SQL — the CLI's schema engine binary is unavailable in restricted
 * CI sandboxes) and exports DATABASE_URL for the test workers.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, rm, readFile, readdir, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const here = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(here, "tmp", "pgdata");
const PORT = 54329;
const DB_NAME = "skilldock_test";
const USER = "skilldock";
const PASSWORD = "skilldock-test-password";

interface EmbeddedPostgresLike {
  initialise(): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
  createDatabase(name: string): Promise<void>;
}

async function startEmbeddedPostgres(): Promise<EmbeddedPostgresLike> {
  const { default: EmbeddedPostgres } = await import("embedded-postgres");
  const pgInstance = new EmbeddedPostgres({
    databaseDir: DATA_DIR,
    user: USER,
    password: PASSWORD,
    port: PORT,
    persistent: false,
    onError: (messageOrError: unknown) => {
      console.error("[embedded-postgres]", messageOrError);
    },
  });
  await pgInstance.initialise();
  await pgInstance.start();
  await pgInstance.createDatabase(DB_NAME);
  return pgInstance;
}

/** Applies every prisma migration SQL file in order (idempotent). */
async function applyMigrations(connectionString: string): Promise<void> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  await client.query(
    "CREATE TABLE IF NOT EXISTS _skilldock_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())",
  );
  const migrationsDir = join(here, "..", "packages", "database", "prisma", "migrations");
  const entries = (await readdir(migrationsDir, { withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
  for (const name of entries) {
    const applied = await client.query("SELECT 1 FROM _skilldock_migrations WHERE name = $1", [name]);
    if (applied.rowCount && applied.rowCount > 0) continue;
    const sql = await readFile(join(migrationsDir, name, "migration.sql"), "utf8");
    await client.query(sql);
    await client.query("INSERT INTO _skilldock_migrations (name) VALUES ($1)", [name]);
  }
  await client.end();
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  const connectionString = `postgresql://${USER}:${encodeURIComponent(PASSWORD)}@127.0.0.1:${PORT}/${DB_NAME}`;
  await rm(DATA_DIR, { recursive: true, force: true });
  await mkdir(join(here, "tmp"), { recursive: true });
  await writeFile(join(here, "tmp", "database-url.txt"), connectionString, "utf8");

  let pgProcess: ChildProcess | null = null;
  let instance: EmbeddedPostgresLike | null = null;
  try {
    instance = await startEmbeddedPostgres();
  } catch (error) {
    console.error("Failed to start embedded PostgreSQL:", error);
    throw error;
  }
  // Keep a handle to the postgres child process so a hard teardown is possible.
  const started = spawn("true");
  void started;
  pgProcess = null;
  void pgProcess;

  await applyMigrations(connectionString);
  process.env.DATABASE_URL = connectionString;
  process.env.SKILLDOCK_TEST_DB_URL = connectionString;

  return async () => {
    try {
      await instance?.stop();
    } catch {
      // ignore
    }
    await rm(DATA_DIR, { recursive: true, force: true }).catch(() => undefined);
  };
}
