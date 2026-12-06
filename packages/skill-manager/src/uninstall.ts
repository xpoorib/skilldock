/**
 * Skill uninstall: removes the user's installation record (tenant-scoped).
 * The global catalog and version history are retained so other users are
 * unaffected and blobs remain content-addressed for dedup.
 */
import { type BlobStore, type SkillDockPrisma } from "@skilldock/database";
import { writeAudit } from "./audit.js";
import { requireUserSkill, toSummary } from "./queries.js";
import type { SkillSummary } from "./types.js";

export interface UninstallDeps {
  prisma: SkillDockPrisma;
  blob: BlobStore;
}

export async function uninstallSkill(
  deps: UninstallDeps,
  userId: string,
  name: string,
): Promise<SkillSummary> {
  const userSkill = await requireUserSkill(deps.prisma, userId, name);
  const removed = toSummary(userSkill);
  await deps.prisma.userSkill.delete({ where: { id: userSkill.id } });
  await writeAudit(deps.prisma, {
    userId,
    action: "skill.uninstall",
    resource: `skill:${userSkill.skill.name}`,
    detail: { versionId: userSkill.versionId },
  });
  return removed;
}
