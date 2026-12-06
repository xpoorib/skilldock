/**
 * Skill bundle download: collects the files under one skill directory from a
 * repository tree, enforces limits, downloads blob contents and returns a
 * SkillBundle with full source attribution.
 *
 * Symlinks (mode 120000) and submodules (mode 160000) are skipped: only
 * regular files downloaded as git blobs are stored.
 *
 * Discovery: when no explicit `skillDir` is provided, the tree is searched
 * for SKILL.md directories. An exact SKILL.md at the target root wins;
 * a single candidate is fetched; multiple candidates produce an error that
 * lists them so the caller can ask the user which one to install.
 */
import { createBundle, type SkillBundle } from "@skilldock/skill-core";
import { invalidInput, limitExceeded } from "@skilldock/security";
import type { GitHubApiClient, TreeEntry } from "./client.js";
import { findSkillDirs } from "./discover.js";
import { resolveTarget } from "./resolve.js";
import type { ParsedGitHubUrl } from "@skilldock/security";
import type { ResolvedTarget } from "./resolve.js";

export interface ImportLimits {
  maxFiles: number;
  maxFileSizeBytes: number;
  maxTotalBytes: number;
  maxDepth: number;
}

export interface SkillSourceAttribution {
  type: "github";
  owner: string;
  repo: string;
  repoUrl: string;
  ref: string;
  commitSha: string;
  treeSha: string;
  subpath: string;
  /** Directory inside the repository the files were fetched from. */
  skillDir: string;
  licenseSpdx: string | null;
}

export interface FetchedSkill {
  bundle: SkillBundle;
  source: SkillSourceAttribution;
}

function isRegularBlob(entry: TreeEntry): boolean {
  // mode 100644 / 100755 are regular files; 120000 symlink, 160000 submodule.
  return entry.type === "blob" && (entry.mode === "100644" || entry.mode === "100755");
}

export interface FetchOptions {
  /** Explicit skill directory. Omit to run SKILL.md discovery. */
  skillDir?: string;
}

export async function fetchSkillBundle(
  client: GitHubApiClient,
  target: ResolvedTarget,
  limits: ImportLimits,
  options: FetchOptions = {},
): Promise<FetchedSkill> {
  const tree = await client.getTree(target.owner, target.repo, target.treeSha);
  if (tree.truncated) {
    throw limitExceeded(
      "The repository tree is too large for GitHub to return completely; " +
        "install the skill from a narrower /tree/ URL that points at the skill directory",
    );
  }

  // Choose the skill directory.
  let skillDir: string;
  if (options.skillDir !== undefined) {
    skillDir = options.skillDir.replace(/^\/+|\/+$/g, "");
    const hasSkillMd = tree.tree.some(
      (entry) => entry.type === "blob" && entry.path === (skillDir === "" ? "SKILL.md" : `${skillDir}/SKILL.md`),
    );
    if (!hasSkillMd) {
      throw invalidInput(
        skillDir === ""
          ? 'No SKILL.md exists at the repository root; use a /tree/{ref}/{path} URL that points at the skill directory'
          : `No SKILL.md exists at "${skillDir}/SKILL.md"; the URL must point at the directory containing it`,
      );
    }
  } else {
    const discovery = findSkillDirs(tree.tree, { subpath: target.subpath });
    if (discovery.exactMatch) {
      skillDir = target.subpath;
    } else if (discovery.skillDirs.length === 1) {
      skillDir = discovery.skillDirs[0] ?? target.subpath;
    } else {
      const list = discovery.skillDirs.slice(0, 12).map((d) => `- ${d}`);
      throw invalidInput(
        `Found ${discovery.skillDirs.length} skills in this repository. Install one directly with a /tree/ URL:\n${list.join("\n")}`,
        { candidates: discovery.skillDirs },
      );
    }
  }

  // Collect the files under the chosen directory.
  const prefix = skillDir === "" ? "" : `${skillDir}/`;
  const relative = tree.tree
    .filter(isRegularBlob)
    .filter((entry) => (prefix === "" ? true : entry.path.startsWith(prefix)))
    .map((entry) => ({
      entry,
      relativePath: prefix === "" ? entry.path : entry.path.slice(prefix.length),
    }));
  if (relative.length === 0) {
    throw limitExceeded(`No files found under "${skillDir || "(repository root)"}"`);
  }
  if (relative.length > limits.maxFiles) {
    throw limitExceeded(
      `The skill contains ${relative.length} files; the limit is ${limits.maxFiles}`,
    );
  }
  // Depth guard: root imports without a specific directory stay shallow.
  if (prefix === "" && skillDir === "") {
    for (const item of relative) {
      const depth = item.relativePath.split("/").length;
      if (depth > limits.maxDepth + 1) {
        throw limitExceeded(
          "Repository layout is too deep; install from a /tree/ URL that points at the skill directory",
        );
      }
    }
  }

  let totalBytes = 0;
  const contents: Array<{ path: string; content: Uint8Array }> = [];
  for (const item of relative) {
    const size = item.entry.size ?? 0;
    if (size > limits.maxFileSizeBytes) {
      throw limitExceeded(
        `File "${item.relativePath}" is ${size} bytes; the per-file limit is ${limits.maxFileSizeBytes}`,
      );
    }
    const content = await client.getBlob(target.owner, target.repo, item.entry.sha);
    if (content.byteLength > limits.maxFileSizeBytes) {
      throw limitExceeded(
        `File "${item.relativePath}" is ${content.byteLength} bytes; the per-file limit is ${limits.maxFileSizeBytes}`,
      );
    }
    totalBytes += content.byteLength;
    if (totalBytes > limits.maxTotalBytes) {
      throw limitExceeded(
        `The skill exceeds the total size limit of ${limits.maxTotalBytes} bytes`,
      );
    }
    contents.push({ path: item.relativePath, content });
  }

  const bundle = createBundle(contents);
  return {
    bundle,
    source: {
      type: "github",
      owner: target.owner,
      repo: target.repo,
      repoUrl: target.repoUrl,
      ref: target.ref,
      commitSha: target.commitSha,
      treeSha: target.treeSha,
      subpath: target.subpath,
      skillDir,
      licenseSpdx: null,
    },
  };
}

/**
 * One-call import: resolves the URL target (ref, commit, subpath) against
 * the live repository, then fetches the bundle. This is the entry point
 * used by the skill manager.
 */
export async function importSkill(
  client: GitHubApiClient,
  parsed: ParsedGitHubUrl,
  limits: ImportLimits,
  options: FetchOptions = {},
): Promise<FetchedSkill> {
  const target = await resolveTarget(client, parsed);
  return fetchSkillBundle(client, target, limits, options);
}
