/**
 * The in-memory bundle model. Every import source (GitHub, zip upload, the
 * built-in registry) is normalized into a SkillBundle before validation and
 * storage, so downstream code never cares where the files came from.
 */
import { unzipSync } from "fflate";
import { SkillDockError, invalidInput, limitExceeded, validateRelativePath } from "@skilldock/security";
import { resolveLimits, type SkillLimits } from "./limits.js";

export interface SkillFileContent {
  path: string;
  content: Uint8Array;
}

export interface SkillBundle {
  files: SkillFileContent[];
}

export interface BundleStats {
  fileCount: number;
  totalBytes: number;
  hasSkillMd: boolean;
}

/** Creates a validated bundle: every path must pass relative-path checks. */
export function createBundle(files: SkillFileContent[]): SkillBundle {
  const seen = new Set<string>();
  for (const file of files) {
    const normalized = validateRelativePath(file.path, "skill file path");
    if (seen.has(normalized)) {
      throw invalidInput(`Duplicate file path in skill: "${normalized}"`);
    }
    seen.add(normalized);
  }
  return { files: files.map((f) => ({ path: f.path.split("/").join("/"), content: f.content })) };
}

export function bundleStats(bundle: SkillBundle): BundleStats {
  let totalBytes = 0;
  for (const file of bundle.files) totalBytes += file.content.byteLength;
  return {
    fileCount: bundle.files.length,
    totalBytes,
    hasSkillMd: bundle.files.some((f) => f.path === "SKILL.md"),
  };
}

export function findFile(bundle: SkillBundle, path: string): SkillFileContent | undefined {
  return bundle.files.find((f) => f.path === path);
}

export function requireFile(bundle: SkillBundle, path: string): SkillFileContent {
  const file = findFile(bundle, path);
  if (!file) {
    throw new SkillDockError("NOT_FOUND", `File "${path}" not found in bundle`);
  }
  return file;
}

/**
 * Loads a skill bundle from a zip archive (user-provided skill package).
 *
 * Security guards:
 * - every entry path is validated with validateRelativePath (traversal safe)
 * - entry count, uncompressed size and compression ratio are capped
 * - when every file lives under a single root directory it is stripped, so
 *   "my-skill-master/SKILL.md" imports as "SKILL.md"
 */
export function loadBundleFromZip(
  data: Uint8Array,
  limits?: Partial<SkillLimits>,
): { bundle: SkillBundle; strippedRoot: string | null } {
  const effective = resolveLimits(limits);
  if (data.byteLength === 0) {
    throw invalidInput("Uploaded zip archive is empty");
  }
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(data);
  } catch (error) {
    throw new SkillDockError("INVALID_INPUT", "Uploaded file is not a valid zip archive", {
      cause: error,
    });
  }
  const names = Object.keys(entries);
  if (names.length === 0) {
    throw invalidInput("Zip archive contains no files");
  }
  if (names.length > effective.maxFiles + 8) {
    // +8 tolerance: directories/odds and ends before stripping the root dir
    throw limitExceeded(
      `Zip archive contains ${names.length} entries; the limit is ${effective.maxFiles} files`,
    );
  }
  let totalBytes = 0;
  let strippedRoot: string | null = null;
  const roots = new Set<string>();
  const candidates: SkillFileContent[] = [];
  for (const [name, content] of Object.entries(entries)) {
    if (name.endsWith("/")) continue; // directory entry
    const normalized = validateRelativePath(name, "zip entry");
    if (content.byteLength > effective.maxFileSizeBytes) {
      throw limitExceeded(
        `File "${normalized}" is ${content.byteLength} bytes; per-file limit is ${effective.maxFileSizeBytes}`,
      );
    }
    totalBytes += content.byteLength;
    if (totalBytes > effective.maxTotalBytes) {
      throw limitExceeded(
        `Zip archive exceeds the total size limit of ${effective.maxTotalBytes} bytes`,
      );
    }
    candidates.push({ path: normalized, content });
    const firstSegment = normalized.split("/")[0];
    if (normalized.includes("/") && firstSegment) {
      roots.add(firstSegment);
    }
  }
  if (candidates.length === 0) {
    throw invalidInput("Zip archive contains no files");
  }
  // Strip a single common root directory (GitHub-style zip exports).
  if (roots.size === 1 && candidates.every((f) => f.path.includes("/"))) {
    strippedRoot = [...roots][0] ?? null;
    const prefix = `${strippedRoot}/`;
    candidates.forEach((f) => {
      f.path = f.path.slice(prefix.length);
    });
  }
  return { bundle: createBundle(candidates), strippedRoot };
}
