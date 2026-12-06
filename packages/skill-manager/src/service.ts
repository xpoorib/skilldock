/**
 * SkillManager — the facade that apps consume. It wires the registry
 * catalog, the GitHub importer, blob storage, the install pipeline and the
 * query/activation services behind one object with one identity parameter
 * (userId, always derived from a verified token by the calling app).
 */
import type { BlobStore, SkillDockPrisma } from "@skilldock/database";
import { GitHubApiClient, type ImportLimits } from "@skilldock/github-importer";
import { RegistryCatalog } from "./catalog.js";
import { SkillInstaller } from "./installer.js";
import { activateSkill } from "./activate.js";
import { listInstalledSkills, getSkillDetails, getSkillResource } from "./queries.js";
import { uninstallSkill } from "./uninstall.js";
import { updateSkill } from "./update.js";
import type { SkillLimits } from "@skilldock/skill-core";
import type {
  ActivationResult,
  InstallOutcome,
  SkillDetails,
  SkillResource,
  SkillSummary,
} from "./types.js";
import type { UpdateOutcome } from "./update.js";

export interface SkillManagerOptions {
  prisma: SkillDockPrisma;
  blob: BlobStore;
  catalog: RegistryCatalog;
  github?: GitHubApiClient;
  scanMode?: "warn" | "strict";
  limits: SkillLimits & ImportLimits;
}

export class SkillManager {
  readonly prisma: SkillDockPrisma;
  readonly blob: BlobStore;
  readonly catalog: RegistryCatalog;
  readonly github: GitHubApiClient;
  readonly scanMode: "warn" | "strict";
  readonly limits: SkillLimits & ImportLimits;
  private readonly installer: SkillInstaller;

  constructor(options: SkillManagerOptions) {
    this.prisma = options.prisma;
    this.blob = options.blob;
    this.catalog = options.catalog;
    this.github =
      options.github ??
      (() => {
        const token = process.env.GITHUB_TOKEN;
        return new GitHubApiClient(token !== undefined ? { token } : {});
      })();
    this.scanMode = options.scanMode ?? "strict";
    this.limits = options.limits;
    this.installer = new SkillInstaller({
      prisma: this.prisma,
      blob: this.blob,
      scanMode: this.scanMode,
      limits: this.limits,
      github: this.github,
      catalogLookup: (name) => this.catalog.get(name),
    });
  }

  listRegistry(): ReturnType<RegistryCatalog["list"]> {
    return this.catalog.list();
  }

  searchRegistry(query: string, limit?: number): ReturnType<RegistryCatalog["search"]> {
    return this.catalog.search(query, limit);
  }

  installFromRegistry(userId: string, skillName: string): Promise<InstallOutcome> {
    return this.installer.installFromRegistry(userId, skillName);
  }

  installFromGitHub(userId: string, githubUrl: string): Promise<InstallOutcome> {
    return this.installer.installFromGitHub(userId, githubUrl);
  }

  installFromZip(userId: string, zipData: Uint8Array, originNote?: string): Promise<InstallOutcome> {
    return this.installer.installFromZip(userId, zipData, originNote);
  }

  activate(userId: string, skillName: string): Promise<ActivationResult> {
    return activateSkill({ prisma: this.prisma, blob: this.blob }, userId, skillName);
  }

  listInstalled(userId: string): Promise<SkillSummary[]> {
    return listInstalledSkills({ prisma: this.prisma, blob: this.blob }, userId);
  }

  getInfo(userId: string, skillName: string): Promise<SkillDetails> {
    return getSkillDetails({ prisma: this.prisma, blob: this.blob }, userId, skillName);
  }

  getResource(userId: string, skillName: string, resourcePath: string): Promise<SkillResource> {
    return getSkillResource(
      { prisma: this.prisma, blob: this.blob },
      userId,
      skillName,
      resourcePath,
    );
  }

  uninstall(userId: string, skillName: string): Promise<SkillSummary> {
    return uninstallSkill({ prisma: this.prisma, blob: this.blob }, userId, skillName);
  }

  update(userId: string, skillName: string): Promise<UpdateOutcome> {
    return updateSkill(
      {
        prisma: this.prisma,
        blob: this.blob,
        scanMode: this.scanMode,
        limits: this.limits,
        github: this.github,
        catalogLookup: (name) => this.catalog.get(name),
      },
      userId,
      skillName,
    );
  }
}

export { RegistryCatalog };
