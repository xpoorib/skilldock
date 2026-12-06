/**
 * Skill update: re-imports from the recorded source and, when the content
 * fingerprint changed, stores the new version and re-points the user's
 * installation. Source attribution (commit SHA) is refreshed either way.
 */
import { type BlobStore, type SkillDockPrisma } from "@skilldock/database";
import { type SkillLimits } from "@skilldock/skill-core";
import { bundleFingerprint, notFound } from "@skilldock/security";
import { writeAudit } from "./audit.js";
import { requireUserSkill } from "./queries.js";
import { runInstallPipeline, type InstallPipelineDeps } from "./pipeline.js";
import { SkillInstaller } from "./installer.js";
import { sourceDescriptorFromRow, type InstallOutcome } from "./types.js";

export interface UpdateDeps extends InstallPipelineDeps {
  prisma: SkillDockPrisma;
  blob: BlobStore;
  github: SkillInstaller["deps"]["github"];
  limits: SkillLimits;
}

export type UpdateOutcome =
  | { status: "up_to_date"; name: string; commitSha: string | null; message: string }
  | InstallOutcome;

export async function updateSkill(
  deps: UpdateDeps,
  userId: string,
  name: string,
): Promise<UpdateOutcome> {
  const userSkill = await requireUserSkill(deps.prisma, userId, name);
  const sourceRow = await deps.prisma.skillSource.findUnique({
    where: { skillId: userSkill.skillId },
  });
  if (!sourceRow) {
    throw notFound("The skill has no recorded source and cannot be updated");
  }
  const source = sourceDescriptorFromRow({
    type: sourceRow.type,
    repoOwner: sourceRow.repoOwner,
    repoName: sourceRow.repoName,
    repoUrl: sourceRow.repoUrl,
    ref: sourceRow.ref,
    subpath: sourceRow.subpath,
    registryName: sourceRow.registryName,
    commitSha: sourceRow.commitSha,
  });
  const installer = new SkillInstaller(deps);
  const bundle = await installer.importFromStoredSource(source, sourceRow.registryName);
  const fingerprint = bundleFingerprint(bundle.files);
  if (fingerprint === userSkill.version.fingerprint) {
    await writeAudit(deps.prisma, {
      userId,
      action: "skill.update_noop",
      resource: `skill:${userSkill.skill.name}`,
      detail: { fingerprint },
    });
    return {
      status: "up_to_date",
      name: userSkill.skill.name,
      commitSha: sourceRow.commitSha,
      message: `"${userSkill.skill.name}" is already at the latest available version`,
    };
  }
  const sourceUrl =
    source.type === "github" && source.repoOwner && source.repoName
      ? `https://github.com/${source.repoOwner}/${source.repoName}${source.subpath ? `/tree/${source.ref ?? "HEAD"}/${source.subpath}` : ""}`
      : source.type === "registry" && sourceRow.registryName
        ? `registry://${sourceRow.registryName}`
        : null;
  const outcome = await runInstallPipeline(deps, {
    userId,
    bundle,
    source,
    sourceUrl,
  });
  return outcome;
}
