/**
 * The install pipeline — a single choke point through which every skill
 * (registry, GitHub, zip upload) enters SkillDock:
 *
 *  1. resolve            — done by the caller (importer / zip loader)
 *  2. validate metadata  — SKILL.md frontmatter + structure + limits
 *  3. validate paths     — every relative path passes traversal checks
 *  4. scan content       — prompt-injection / secret heuristics
 *  5. hash content       — per-file sha256 + bundle fingerprint
 *  6. store files        — content-addressed blobs in object storage
 *  7. persist metadata   — Skill / SkillVersion / SkillFile / UserSkill rows
 *  8. audit              — security event log entry
 *  9. confirm            — structured InstallOutcome
 */
import {
  blobKeyFor,
  type BlobStore,
  type SkillDockPrisma,
} from "@skilldock/database";
import {
  isTextFile,
  validateBundle,
  type SkillBundle,
  type SkillLimits,
  type ValidationIssue,
} from "@skilldock/skill-core";
import {
  SkillDockError,
  bundleFingerprint,
  conflict,
  scanBundle,
  securityScanBlocked,
  sha256Hex,
  validationFailed,
  type ScanFinding,
} from "@skilldock/security";
import { writeAudit } from "./audit.js";
import { sourceDescriptorFromRow, type InstallOutcome, type InstallSecurityReport, type SkillSummary, type SourceDescriptor } from "./types.js";

export interface RegistryEntryView {
  name: string;
  source: { type: "github"; repo: string; ref: string; path: string };
}

export interface InstallPipelineDeps {
  prisma: SkillDockPrisma;
  blob: BlobStore;
  scanMode: "warn" | "strict";
  limits: SkillLimits;
  /** Registry lookup injected by the facade (avoids a hard catalog dependency). */
  catalogLookup: (name: string) => RegistryEntryView | undefined;
}

export interface PipelineInput {
  userId: string;
  bundle: SkillBundle;
  source: SourceDescriptor;
  /** Human-facing origin of this import, shown in confirmations and audit logs. */
  sourceUrl: string | null;
}

/**
 * Identity of a source. Two installs of the same skill name from *different*
 * sources conflict: the catalog name is the namespace, so overwriting a
 * skill with content from an unrelated origin is refused.
 */
export function sourceIdentityKey(source: SourceDescriptor): string {
  switch (source.type) {
    case "github":
      return `github:${source.repoOwner}/${source.repoName}:${source.subpath ?? ""}`;
    case "registry":
      return `registry:${source.registryName ?? ""}`;
    case "upload":
      return "upload";
  }
}

export function buildSecurityReport(findings: readonly ScanFinding[], mode: "warn" | "strict"): InstallSecurityReport {
  const counts = { high: 0, medium: 0, low: 0 };
  for (const finding of findings) {
    counts[finding.severity]++;
  }
  return {
    mode,
    blocked: mode === "strict" && counts.high > 0,
    findingCount: findings.length,
    high: counts.high,
    medium: counts.medium,
    low: counts.low,
    topFindings: findings.slice(0, 10).map((f) => ({
      ruleId: f.ruleId,
      severity: f.severity,
      path: f.path,
      line: f.line,
      message: f.message,
    })),
  };
}

function formatValidationErrors(errors: readonly ValidationIssue[]): string {
  return errors.map((e) => `${e.path ? `${e.path}: ` : ""}${e.message}`).join("; ");
}

export async function runInstallPipeline(
  deps: InstallPipelineDeps,
  input: PipelineInput,
): Promise<InstallOutcome> {
  const { prisma, blob, limits, scanMode } = deps;
  const { bundle, userId } = input;

  // 2 + 3. Validate metadata, structure, limits and every file path.
  const validation = validateBundle(bundle, { limits });
  if (!validation.ok) {
    throw validationFailed(
      `Skill validation failed: ${formatValidationErrors(validation.errors)}`,
      validation.errors,
    );
  }
  const metadata = validation.metadata;
  if (!metadata) {
    throw validationFailed("Skill validation failed: no SKILL.md metadata");
  }

  // 4. Content scan. In strict mode high-severity findings block installation.
  const textByPath = new Map<string, boolean>(
    bundle.files.map((f) => [f.path, isTextFile(f.path, f.content)]),
  );
  const scan = scanBundle(bundle, { mode: scanMode }, (path) => textByPath.get(path) ?? false);
  const security = buildSecurityReport(scan.findings, scanMode);
  if (scan.blocked) {
    throw securityScanBlocked(
      `Installation blocked by security policy: ${security.high} high-severity finding(s) ` +
        `(e.g. ${scan.findings[0]?.message ?? "suspicious content"} at ${scan.findings[0]?.path ?? "?"}:${scan.findings[0]?.line ?? 0}). ` +
        "Review the skill contents and install via a trusted source, or set SKILL_SECURITY_MODE=warn to allow with a warning",
      security,
    );
  }

  // 5. Content hashes.
  const fingerprint = bundleFingerprint(bundle.files);
  const fileHashes = bundle.files.map((f) => ({
    path: f.path,
    content: f.content,
    sha256: sha256Hex(f.content),
  }));

  const skillName = metadata.name;
  const now = new Date();

  // 6 + 7. Store blobs and persist metadata.
  const outcome = await prisma.$transaction(async (tx) => {
    // Global catalog row (namespace = skill name).
    let skill = await tx.skill.findUnique({ where: { name: skillName } });
    if (skill) {
      const existingSource = await tx.skillSource.findUnique({
        where: { skillId: skill.id },
      });
      const existingIdentity = existingSource
        ? sourceIdentityKey(
            sourceDescriptorFromRow({
              type: existingSource.type,
              repoOwner: existingSource.repoOwner,
              repoName: existingSource.repoName,
              subpath: existingSource.subpath,
              registryName: existingSource.registryName,
            }),
          )
        : null;
      const incomingIdentity = sourceIdentityKey(input.source);
      if (existingIdentity !== null && existingIdentity !== incomingIdentity) {
        throw conflict(
          `Skill name "${skillName}" is already registered from a different source (${existingIdentity}). ` +
            "Uninstall it first, or change the skill's name in its SKILL.md",
          { existing: existingIdentity, incoming: incomingIdentity },
        );
      }
      skill = await tx.skill.update({
        where: { id: skill.id },
        data: { description: metadata.description, license: metadata.license ?? null, sourceType: input.source.type },
      });
    } else {
      skill = await tx.skill.create({
        data: {
          name: skillName,
          description: metadata.description,
          license: metadata.license ?? null,
          sourceType: input.source.type,
        },
      });
    }

    // Source attribution.
    const sourceData = {
      type: input.source.type,
      repoOwner: input.source.repoOwner ?? null,
      repoName: input.source.repoName ?? null,
      repoUrl: input.source.repoUrl ?? null,
      ref: input.source.ref ?? null,
      subpath: input.source.subpath ?? null,
      registryName: input.source.registryName ?? null,
      commitSha: input.source.commitSha ?? null,
    };
    const source = await tx.skillSource.upsert({
      where: { skillId: skill.id },
      create: { skillId: skill.id, ...sourceData },
      update: sourceData,
    });

    // Version (deduplicated by fingerprint).
    let version = await tx.skillVersion.findUnique({
      where: { skillId_fingerprint: { skillId: skill.id, fingerprint } },
    });
    if (!version) {
      // Store file contents first (content-addressed, idempotent), then rows.
      for (const file of fileHashes) {
        await blob.put(blobKeyFor(file.sha256), file.content);
      }
      version = await tx.skillVersion.create({
        data: {
          skillId: skill.id,
          version: metadata.version ?? null,
          commitSha: input.source.commitSha ?? null,
          treeSha: null,
          fingerprint,
          fileCount: bundle.files.length,
          totalBytes: bundle.files.reduce((sum, f) => sum + f.content.byteLength, 0),
        },
      });
      await tx.skillFile.createMany({
        data: bundle.files.map((f) => {
          const sha = fileHashes.find((h) => h.path === f.path)?.sha256 ?? "";
          return {
            versionId: version!.id,
            path: f.path,
            size: f.content.byteLength,
            sha256: sha,
            storageKey: blobKeyFor(sha),
            isText: textByPath.get(f.path) ?? false,
          };
        }),
      });
    }

    // Per-user installation.
    const existing = await tx.userSkill.findUnique({
      where: { userId_skillId: { userId, skillId: skill.id } },
    });
    let status: InstallOutcome["status"];
    if (!existing) {
      await tx.userSkill.create({
        data: {
          userId,
          skillId: skill.id,
          versionId: version.id,
          installedVia: input.source.type,
        },
      });
      status = "installed";
    } else if (existing.versionId === version.id) {
      status = "already_installed";
    } else {
      await tx.userSkill.update({
        where: { id: existing.id },
        data: { versionId: version.id, installedVia: input.source.type, updatedAt: now },
      });
      status = "updated";
    }

    const userSkill = await tx.userSkill.findUniqueOrThrow({
      where: { userId_skillId: { userId, skillId: skill.id } },
    });

    const summary: SkillSummary = {
      name: skill.name,
      description: skill.description,
      version: version.version ?? null,
      license: skill.license,
      commitSha: version.commitSha,
      installedAt: userSkill.installedAt.toISOString(),
      updatedAt: userSkill.updatedAt.toISOString(),
      lastActivatedAt: userSkill.lastActivatedAt?.toISOString() ?? null,
      installedVia: userSkill.installedVia,
      source: {
        type: source.type,
        repoUrl: source.repoUrl,
        ref: source.ref,
        subpath: source.subpath,
        registryName: source.registryName,
      },
    };

    return {
      status,
      skill: summary,
      files: version.fileCount,
      bytes: version.totalBytes,
      fingerprint,
      security,
      validationWarnings: validation.warnings,
      sourceUrl: input.sourceUrl,
    } satisfies InstallOutcome;
  });

  // 8. Audit (outside the transaction; best-effort).
  await writeAudit(prisma, {
    userId,
    action: `skill.${outcome.status}`,
    resource: `skill:${outcome.skill.name}`,
    detail: {
      source: input.source,
      sourceUrl: input.sourceUrl,
      fingerprint,
      files: outcome.files,
      bytes: outcome.bytes,
      securityFindings: outcome.security.findingCount,
    },
  });

  return outcome;
}

export { SkillDockError };
