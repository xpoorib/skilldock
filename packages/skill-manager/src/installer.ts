/**
 * Skill installer: resolves a skill from its source, imports the bundle and
 * runs the shared install pipeline. Supported sources:
 *  - built-in registry (catalog entry -> GitHub import)
 *  - direct GitHub repository / subdirectory URLs
 *  - user-provided zip packages ("upload")
 */
import type { BlobStore, SkillDockPrisma } from "@skilldock/database";
import {
  GitHubApiClient,
  importSkill,
  type ImportLimits,
} from "@skilldock/github-importer";
import { loadBundleFromZip, type SkillBundle, type SkillLimits } from "@skilldock/skill-core";
import { notFound, parseGitHubUrl } from "@skilldock/security";
import { runInstallPipeline, type InstallPipelineDeps } from "./pipeline.js";
import type { InstallOutcome, SourceDescriptor } from "./types.js";

export interface SkillInstallerDeps extends InstallPipelineDeps {
  github: GitHubApiClient;
}

export interface InstallerLimits extends SkillLimits, ImportLimits {}

export class SkillInstaller {
  private readonly deps: SkillInstallerDeps;

  constructor(deps: SkillInstallerDeps) {
    this.deps = deps;
  }

  async installFromRegistry(userId: string, skillName: string): Promise<InstallOutcome> {
    // The catalog is injected per-app; the facade passes the lookup through.
    const entry = this.deps.catalogLookup(skillName);
    if (!entry) {
      throw notFound(
        `Skill "${skillName}" is not in the SkillDock registry. Use search_skills to discover available skills, or install from GitHub with install_github_skill`,
      );
    }
    const url = `https://github.com/${entry.source.repo}/tree/${entry.source.ref}/${entry.source.path}`.replace(
      /\/$/,
      "",
    );
    const parsed = parseGitHubUrl(url);
    const fetched = await importSkill(this.deps.github, parsed, this.deps.limits as ImportLimits, {
      skillDir: entry.source.path,
    });
    const source: SourceDescriptor = {
      type: "registry",
      registryName: entry.name,
      repoOwner: fetched.source.owner,
      repoName: fetched.source.repo,
      repoUrl: fetched.source.repoUrl,
      ref: fetched.source.ref,
      subpath: fetched.source.skillDir,
      commitSha: fetched.source.commitSha,
    };
    return runInstallPipeline(this.deps, {
      userId,
      bundle: fetched.bundle,
      source,
      sourceUrl: url,
    });
  }

  async installFromGitHub(userId: string, githubUrl: string): Promise<InstallOutcome> {
    const parsed = parseGitHubUrl(githubUrl);
    const fetched = await importSkill(this.deps.github, parsed, this.deps.limits as ImportLimits, {});
    const source: SourceDescriptor = {
      type: "github",
      repoOwner: fetched.source.owner,
      repoName: fetched.source.repo,
      repoUrl: fetched.source.repoUrl,
      ref: fetched.source.ref,
      subpath: fetched.source.skillDir,
      commitSha: fetched.source.commitSha,
    };
    return runInstallPipeline(this.deps, {
      userId,
      bundle: fetched.bundle,
      source,
      sourceUrl: `https://github.com/${fetched.source.owner}/${fetched.source.repo}/tree/${fetched.source.commitSha}${fetched.source.skillDir ? `/${fetched.source.skillDir}` : ""}`,
    });
  }

  async installFromZip(userId: string, zipData: Uint8Array, originNote?: string): Promise<InstallOutcome> {
    const loaded = loadBundleFromZip(zipData, this.deps.limits);
    const source: SourceDescriptor = { type: "upload" };
    return runInstallPipeline(this.deps, {
      userId,
      bundle: loaded.bundle,
      source,
      sourceUrl: originNote ?? "user-provided zip package",
    });
  }

  /** Shared by update: re-import from a stored source descriptor. */
  async importFromStoredSource(
    source: SourceDescriptor,
    registryName: string | null,
  ): Promise<SkillBundle> {
    if (source.type === "registry" && registryName) {
      const entry = this.deps.catalogLookup(registryName);
      if (!entry) {
        throw notFound(
          `The registry no longer contains "${registryName}"; the skill cannot be updated automatically`,
        );
      }
      const parsed = parseGitHubUrl(
        `https://github.com/${entry.source.repo}/tree/${entry.source.ref}/${entry.source.path}`,
      );
      const fetched = await importSkill(this.deps.github, parsed, this.deps.limits as ImportLimits, {
        skillDir: entry.source.path,
      });
      return fetched.bundle;
    }
    if (source.type === "github" && source.repoOwner && source.repoName) {
      const url =
        source.subpath && source.subpath.length > 0
          ? `https://github.com/${source.repoOwner}/${source.repoName}/tree/${source.ref ?? "HEAD"}/${source.subpath}`
          : `https://github.com/${source.repoOwner}/${source.repoName}/tree/${source.ref ?? "HEAD"}`;
      const parsed = parseGitHubUrl(url);
      const fetched = await importSkill(this.deps.github, parsed, this.deps.limits as ImportLimits, {
        skillDir: source.subpath ?? "",
      });
      return fetched.bundle;
    }
    throw notFound(
      "This skill was uploaded manually and has no re-importable source. Reinstall a new zip package to update it",
    );
  }
}
