// Prisma CLI configuration (Prisma 7 style): the schema lives in
// prisma/schema.prisma and the connection URL comes from DATABASE_URL.
//
// `prisma generate` never opens a connection, so a placeholder is used when
// DATABASE_URL is unset (e.g. typecheck/build in CI without a database).
// `prisma migrate deploy/dev` require a real DATABASE_URL.
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    databaseUrl:
      process.env.DATABASE_URL ??
      "postgresql://placeholder:placeholder@localhost:5432/placeholder",
  },
});
