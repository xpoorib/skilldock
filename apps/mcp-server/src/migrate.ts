/**
 * Migration runner: applies the Prisma migration SQL files in order,
 * idempotently, using the `pg` driver that is already part of the runtime
 * image. This exists because the Prisma CLI's `migrate deploy` requires the
 * separate schema-engine binary, which is not shipped in the production
 * image. The migration files themselves are generated/validated with
 * `prisma migrate diff` in CI, so this runner and the CLI stay in sync.
 *
 * Usage: node apps/mcp-server/dist/migrate.js
 * Env:   DATABASE_URL (required)
 */
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const LEDGER_TABLE = "skilldock_migrations";

function migrationsDir(): string {
  if (process.env.SKILLDOCK_MIGRATIONS_DIR) {
    return process.env.SKILLDOCK_MIGRATIONS_DIR;
  }
  // apps/mcp-server/dist/migrate.js → ../../../packages/database/prisma/migrations
  return resolve(
    dirname(fileURLToPath(import.meta.url)),
    "../../../packages/database/prisma/migrations",
  );
}

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("DATABASE_URL is not set");
    process.exit(1);
  }
  const dir = migrationsDir();
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query(
      `CREATE TABLE IF NOT EXISTS "${LEDGER_TABLE}" (
         name TEXT PRIMARY KEY,
         checksum TEXT NOT NULL,
         applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
    );
    const entries = (await readdir(dir, { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
    if (entries.length === 0) {
      console.error(`No migrations found in ${dir}`);
      process.exit(1);
    }
    for (const name of entries) {
      const applied = await client.query(
        `SELECT checksum FROM "${LEDGER_TABLE}" WHERE name = $1`,
        [name],
      );
      if (applied.rowCount && applied.rowCount > 0) {
        continue;
      }
      const sql = await readFile(join(dir, name, "migration.sql"), "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      // Each migration is atomic; a failure aborts startup so operators see
      // the real error instead of a broken server.
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(
          `INSERT INTO "${LEDGER_TABLE}" (name, checksum) VALUES ($1, $2)`,
          [name, checksum],
        );
        await client.query("COMMIT");
        console.log(`applied ${name}`);
      } catch (error) {
        await client.query("ROLLBACK");
        console.error(`migration ${name} failed:`, error instanceof Error ? error.message : error);
        process.exit(1);
      }
    }
    console.log("migrations up to date");
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
