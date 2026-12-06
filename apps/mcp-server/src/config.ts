/**
 * Environment configuration for the MCP server. Everything is explicit:
 * the app refuses to boot with an incomplete configuration rather than
 * falling back to insecure defaults.
 */
import { z } from "zod";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  HOST: z.string().default("0.0.0.0"),
  /** Public base URL, e.g. https://skilldock.example.com (no trailing slash). */
  PUBLIC_URL: z.string().url(),
  DATABASE_URL: z.string().min(1),
  AUTH_JWT_SECRET: z.string().min(32),
  STORAGE_BACKEND: z.enum(["filesystem", "s3"]).default("filesystem"),
  STORAGE_ROOT: z.string().optional(),
  S3_BUCKET: z.string().optional(),
  S3_PREFIX: z.string().optional(),
  AWS_REGION: z.string().optional(),
  AWS_ENDPOINT_URL_S3: z.string().optional(),
  GITHUB_TOKEN: z.string().optional(),
  SKILL_SECURITY_MODE: z.enum(["warn", "strict"]).default("strict"),
  SKILL_MAX_FILES: z.coerce.number().int().min(1).default(200),
  SKILL_MAX_FILE_BYTES: z.coerce.number().int().min(1024).default(512 * 1024),
  SKILL_MAX_TOTAL_BYTES: z.coerce.number().int().min(1024).default(5 * 1024 * 1024),
  REGISTRY_INDEX_PATH: z.string().optional(),
  MCP_STATELESS: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  /** Serve JSON instead of SSE responses from the MCP endpoint. */
  MCP_JSON_RESPONSE: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  RATE_LIMIT_MCP_PER_MINUTE: z.coerce.number().int().min(10).default(600),
  RATE_LIMIT_AUTH_PER_MINUTE: z.coerce.number().int().min(5).default(60),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).default(15 * 60),
  REFRESH_TOKEN_TTL_SECONDS: z.coerce.number().int().min(600).default(30 * 24 * 60 * 60),
});

export type AppConfig = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${detail}`);
  }
  const config = parsed.data;
  if (config.PUBLIC_URL.endsWith("/")) {
    config.PUBLIC_URL = config.PUBLIC_URL.replace(/\/+$/, "");
  }
  if (config.STORAGE_BACKEND === "filesystem" && !config.STORAGE_ROOT) {
    config.STORAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "data", "blobs");
  }
  if (config.STORAGE_BACKEND === "s3" && !config.S3_BUCKET) {
    throw new Error("STORAGE_BACKEND=s3 requires S3_BUCKET");
  }
  return config;
}

export function defaultRegistryPath(): string {
  // registry/index.json shipped with the repository / container image.
  return join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "registry", "index.json");
}

export function registryIndexPath(config: AppConfig): string {
  return config.REGISTRY_INDEX_PATH ?? defaultRegistryPath();
}
