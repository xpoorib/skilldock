/**
 * Environment configuration for the SkillDock REST management API.
 */
import { z } from "zod";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(8081),
  HOST: z.string().default("0.0.0.0"),
  /** Public base URL of the deployment (used as the OAuth issuer). */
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
  /** Maximum zip upload size (bytes). */
  SKILL_UPLOAD_MAX_BYTES: z.coerce.number().int().min(1024).default(10 * 1024 * 1024),
  REGISTRY_INDEX_PATH: z.string().optional(),
  CORS_ORIGINS: z.string().default("*"),
  RATE_LIMIT_API_PER_MINUTE: z.coerce.number().int().min(10).default(300),
  RATE_LIMIT_AUTH_PER_MINUTE: z.coerce.number().int().min(5).default(30),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).default(15 * 60),
  REFRESH_TOKEN_TTL_SECONDS: z.coerce.number().int().min(600).default(30 * 24 * 60 * 60),
});

export type ApiConfig = z.infer<typeof schema>;

export function loadApiConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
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

export function registryIndexPath(config: ApiConfig): string {
  return (
    config.REGISTRY_INDEX_PATH ??
    join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "registry", "index.json")
  );
}
