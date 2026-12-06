/**
 * Target resolution: turns a parsed GitHub URL into a concrete
 * (owner, repo, ref, commit sha, subpath) tuple using the API.
 */
import { resolveRefAndPath, type ParsedGitHubUrl } from "@skilldock/security";
import { invalidInput } from "@skilldock/security";
import type { GitHubApiClient } from "./client.js";

export const MAX_REF_SEGMENTS = 3;
export const MAX_SUBPATH_SEGMENTS = 16;
const MAX_TOTAL_URL_SEGMENTS = 24;

export interface ResolvedTarget {
  owner: string;
  repo: string;
  /** Branch, tag or commit SHA requested by the user. */
  ref: string;
  /** Concrete commit SHA the ref resolved to at import time. */
  commitSha: string;
  treeSha: string;
  /** Directory inside the repository that must contain the skill. */
  subpath: string;
  repoUrl: string;
  defaultBranch: string;
}

export function validateResolvedSegments(ref: string, subpath: string): void {
  const refSegments = ref.split("/").filter(Boolean);
  const subSegments = subpath.split("/").filter(Boolean);
  if (refSegments.length > MAX_REF_SEGMENTS) {
    throw invalidInput(`Ref "${ref}" resolves to too many path segments`);
  }
  if (subSegments.length > MAX_SUBPATH_SEGMENTS) {
    throw invalidInput("The requested subdirectory is nested too deeply");
  }
  if (refSegments.length + subSegments.length > MAX_TOTAL_URL_SEGMENTS) {
    throw invalidInput("The GitHub URL path is too long");
  }
}

/**
 * Resolves a parsed GitHub URL against the live repository.
 *
 * - repository root URLs use the repo's default branch
 * - /tree/{ref}/{path} URLs disambiguate multi-segment refs by probing the
 *   API (e.g. branch "feature/skills" inside "tree/feature/skills/my-skill")
 */
export async function resolveTarget(
  client: GitHubApiClient,
  parsed: ParsedGitHubUrl,
): Promise<ResolvedTarget> {
  const repo = await client.getRepo(parsed.owner, parsed.repo);
  if (repo.archived) {
    // Archived repos are still readable; only flag it in the result.
  }
  if (parsed.kind === "repo") {
    const commit = await client.getCommit(parsed.owner, parsed.repo, repo.defaultBranch);
    return {
      owner: parsed.owner,
      repo: parsed.repo,
      ref: repo.defaultBranch,
      commitSha: commit.sha,
      treeSha: commit.treeSha,
      subpath: "",
      repoUrl: `https://github.com/${parsed.owner}/${parsed.repo}`,
      defaultBranch: repo.defaultBranch,
    };
  }
  const refSegments = parsed.refSegments ?? [];
  const pathSegments = parsed.pathSegments ?? [];
  const probe = async (ref: string): Promise<boolean> => {
    const commit = await client.tryGetCommit(parsed.owner, parsed.repo, ref);
    return commit !== null;
  };
  const { ref, subpath } = await resolveRefAndPath(refSegments, pathSegments, probe);
  validateResolvedSegments(ref, subpath);
  // A blob URL points at SKILL.md; the skill directory is its parent.
  const dirSubpath = subpath.replace(/\/SKILL\.md$/, "");
  const commit = await client.getCommit(parsed.owner, parsed.repo, ref);
  return {
    owner: parsed.owner,
    repo: parsed.repo,
    ref,
    commitSha: commit.sha,
    treeSha: commit.treeSha,
    subpath: dirSubpath,
    repoUrl: `https://github.com/${parsed.owner}/${parsed.repo}`,
    defaultBranch: repo.defaultBranch,
  };
}
