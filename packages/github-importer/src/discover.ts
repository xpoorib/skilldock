/**
 * SKILL.md discovery inside a repository tree.
 *
 * The Agent Skills standard requires a SKILL.md at the root of each skill
 * directory; repositories may contain one skill at the root, several skills
 * under skills/, or an arbitrary layout. Discovery therefore:
 *  1. if a SKILL.md exists exactly at the requested subpath root, that wins;
 *  2. otherwise every SKILL.md under the subpath (bounded depth) is listed
 *     so tools can ask the user which candidate to install.
 */
import { invalidInput } from "@skilldock/security";
import type { TreeEntry } from "./client.js";

export const SKILL_FILE = "SKILL.md";
export const DEFAULT_DISCOVERY_DEPTH = 3;

export interface DiscoveryOptions {
  subpath: string;
  maxDepth?: number;
}

export interface DiscoveryResult {
  /** Directories (relative to the repo root) that contain a SKILL.md. */
  skillDirs: string[];
  /** True when a SKILL.md sits exactly at the requested subpath root. */
  exactMatch: boolean;
}

function isRegularFile(entry: TreeEntry): boolean {
  return (
    entry.type === "blob" && (entry.mode === "100644" || entry.mode === "100755")
  );
}

export function findSkillDirs(
  entries: readonly TreeEntry[],
  options: DiscoveryOptions,
): DiscoveryResult {
  const subpath = options.subpath.replace(/^\/+|\/+$/g, "");
  const maxDepth = options.maxDepth ?? DEFAULT_DISCOVERY_DEPTH;
  const rootSkillPath = subpath === "" ? SKILL_FILE : `${subpath}/${SKILL_FILE}`;

  // 1. Exact match at the requested root wins.
  const exact = entries.find((e) => isRegularFile(e) && e.path === rootSkillPath);
  if (exact) {
    return { skillDirs: [subpath], exactMatch: true };
  }

  // 2. Search under the subpath (bounded depth).
  const skillDirs: string[] = [];
  for (const entry of entries) {
    if (!isRegularFile(entry)) continue;
    if (entry.path !== SKILL_FILE && !entry.path.endsWith(`/${SKILL_FILE}`)) continue;
    if (subpath !== "" && !entry.path.startsWith(`${subpath}/`)) continue;
    const dir = entry.path.slice(0, -SKILL_FILE.length).replace(/\/$/, "");
    const relativeDir = subpath === "" ? dir : dir.slice(subpath.length + 1);
    const depth = relativeDir === "" ? 0 : relativeDir.split("/").length;
    if (depth > maxDepth) continue;
    skillDirs.push(dir);
  }
  if (skillDirs.length === 0) {
    throw invalidInput(
      subpath === ""
        ? `No SKILL.md found in the repository (searched ${maxDepth} levels deep)`
        : `No SKILL.md found under "${subpath}" (searched ${maxDepth} levels deep). A skill directory must contain a SKILL.md file`,
    );
  }
  skillDirs.sort();
  return { skillDirs, exactMatch: false };
}
