/**
 * Read-only queries: list installed skills, skill details and file resources.
 * Every query is scoped by the verified userId — tenant isolation by
 * construction.
 */
import { blobKeyFor, type BlobStore, type SkillDockPrisma } from "@skilldock/database";
import { assertPathInside, guessMimeTypeSafe } from "./mime.js";
import { notFound } from "@skilldock/security";
import type { SkillDetails, SkillFileInfo, SkillResource, SkillSummary } from "./types.js";

export interface QueryDeps {
  prisma: SkillDockPrisma;
  blob: BlobStore;
}

/** Loads the user's installation of a named skill or throws NOT_FOUND. */
export async function requireUserSkill(prisma: SkillDockPrisma, userId: string, name: string) {
  const userSkill = await prisma.userSkill.findFirst({
    where: { userId, skill: { name } },
    include: {
      skill: { include: { source: true } },
      version: true,
    },
  });
  if (!userSkill) {
    throw notFound(
      `Skill "${name}" is not installed for this account. Use install_skill first, or list_installed_skills to see what is installed`,
    );
  }
  return userSkill;
}

export function toSummary(
  userSkill: {
    installedAt: Date;
    updatedAt: Date;
    lastActivatedAt: Date | null;
    installedVia: string;
    skill: { name: string; description: string; license: string | null };
    version: { version: string | null; commitSha: string | null };
    skillSource?: {
      type: string;
      repoUrl: string | null;
      ref: string | null;
      subpath: string | null;
      registryName: string | null;
    } | null;
  },
): SkillSummary {
  return {
    name: userSkill.skill.name,
    description: userSkill.skill.description,
    version: userSkill.version.version,
    license: userSkill.skill.license,
    commitSha: userSkill.version.commitSha,
    installedAt: userSkill.installedAt.toISOString(),
    updatedAt: userSkill.updatedAt.toISOString(),
    lastActivatedAt: userSkill.lastActivatedAt?.toISOString() ?? null,
    installedVia: userSkill.installedVia,
    source: {
      type: userSkill.skillSource?.type ?? "unknown",
      repoUrl: userSkill.skillSource?.repoUrl ?? null,
      ref: userSkill.skillSource?.ref ?? null,
      subpath: userSkill.skillSource?.subpath ?? null,
      registryName: userSkill.skillSource?.registryName ?? null,
    },
  };
}

export async function listInstalledSkills(deps: QueryDeps, userId: string): Promise<SkillSummary[]> {
  const rows = await deps.prisma.userSkill.findMany({
    where: { userId },
    include: {
      skill: { include: { source: true } },
      version: true,
    },
    orderBy: { installedAt: "desc" },
  });
  return rows.map((row) => toSummary(row));
}

export async function getSkillDetails(deps: QueryDeps, userId: string, name: string): Promise<SkillDetails> {
  const userSkill = await requireUserSkill(deps.prisma, userId, name);
  const files = await deps.prisma.skillFile.findMany({
    where: { versionId: userSkill.versionId },
    orderBy: { path: "asc" },
  });
  const activationCount = await deps.prisma.skillActivation.count({
    where: { userId, skillId: userSkill.skillId },
  });
  const fileInfos: SkillFileInfo[] = files.map((f) => ({
    path: f.path,
    size: f.size,
    isText: f.isText,
  }));
  return {
    ...toSummary(userSkill),
    fileCount: files.length,
    totalBytes: files.reduce((sum, f) => sum + f.size, 0),
    files: fileInfos,
    activationCount,
    fingerprint: userSkill.version.fingerprint,
  };
}

export async function getSkillResource(
  deps: QueryDeps,
  userId: string,
  name: string,
  resourcePath: string,
): Promise<SkillResource> {
  const userSkill = await requireUserSkill(deps.prisma, userId, name);
  // Path safety: must be a relative path inside the skill root.
  const normalized = assertPathInside(resourcePath);
  const file = await deps.prisma.skillFile.findUnique({
    where: { versionId_path: { versionId: userSkill.versionId, path: normalized } },
  });
  if (!file) {
    throw notFound(
      `File "${normalized}" is not part of installed skill "${name}". Use get_skill_info to list available files`,
    );
  }
  const content = await deps.blob.get(blobKeyFor(file.sha256));
  return {
    path: file.path,
    size: file.size,
    isText: file.isText,
    mimeType: guessMimeTypeSafe(file.path),
    contentBase64: Buffer.from(content).toString("base64"),
  };
}
