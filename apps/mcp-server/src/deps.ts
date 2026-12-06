/**
 * Dependency construction shared by the HTTP entrypoint and tests.
 */
import {
  createBlobStore,
  createPrismaClient,
  PrismaAuthStore,
  type BlobStore,
  type SkillDockPrisma,
} from "@skilldock/database";
import { AuthService } from "@skilldock/auth";
import { SkillManager } from "@skilldock/skill-manager";
import type { AppConfig } from "./config.js";
import { registryIndexPath } from "./config.js";
import { RegistryCatalog } from "@skilldock/skill-manager";

export interface AppDeps {
  config: AppConfig;
  prisma: SkillDockPrisma;
  blob: BlobStore;
  auth: AuthService;
  manager: SkillManager;
}

export async function buildDeps(config: AppConfig): Promise<AppDeps> {
  const prisma = createPrismaClient({ connectionString: config.DATABASE_URL });
  const blob = createBlobStore({
    backend: config.STORAGE_BACKEND,
    filesystem: { root: config.STORAGE_ROOT ?? "./data/blobs" },
    s3: {
      bucket: config.S3_BUCKET ?? "",
      ...(config.S3_PREFIX !== undefined ? { prefix: config.S3_PREFIX } : {}),
      ...(config.AWS_REGION !== undefined ? { region: config.AWS_REGION } : {}),
      ...(config.AWS_ENDPOINT_URL_S3 !== undefined
        ? { endpoint: config.AWS_ENDPOINT_URL_S3, forcePathStyle: true }
        : {}),
    },
  });
  const auth = new AuthService({
    store: new PrismaAuthStore(prisma),
    jwtSecret: config.AUTH_JWT_SECRET,
    issuer: config.PUBLIC_URL,
    accessTokenTtlSeconds: config.ACCESS_TOKEN_TTL_SECONDS,
    refreshTokenTtlSeconds: config.REFRESH_TOKEN_TTL_SECONDS,
  });
  await auth.ensureInternalClient();
  const catalog = await RegistryCatalog.loadFromFile(registryIndexPath(config));
  const manager = new SkillManager({
    prisma,
    blob,
    catalog,
    // SkillManager reads GITHUB_TOKEN from the environment for its importer.
    scanMode: config.SKILL_SECURITY_MODE,
    limits: {
      maxFiles: config.SKILL_MAX_FILES,
      maxFileSizeBytes: config.SKILL_MAX_FILE_BYTES,
      maxTotalBytes: config.SKILL_MAX_TOTAL_BYTES,
      maxDepth: 3,
    },
  });
  return { config, prisma, blob, auth, manager };
}
