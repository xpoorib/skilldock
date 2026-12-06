/**
 * Path safety helpers.
 *
 * Every file path that enters the system from an untrusted source (GitHub
 * trees, zip archives, tool arguments) must pass `validateRelativePath`.
 * The function rejects absolute paths, `..` traversal, drive letters, UNC
 * paths, NUL/control characters and Windows-style separators.
 */
import { pathTraversal } from "./errors.js";

export const MAX_SKILL_PATH_LENGTH = 512;

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

export function validateRelativePath(raw: string, label = "path"): string {
  if (typeof raw !== "string" || raw.length === 0) {
    throw pathTraversal(`${label} must be a non-empty string`, { value: raw });
  }
  if (raw.length > MAX_SKILL_PATH_LENGTH) {
    throw pathTraversal(`${label} exceeds maximum length of ${MAX_SKILL_PATH_LENGTH}`, {
      length: raw.length,
    });
  }
  if (CONTROL_CHAR_RE.test(raw)) {
    throw pathTraversal(`${label} contains control characters`, {});
  }
  if (raw.includes("\\")) {
    throw pathTraversal(`${label} contains backslash separators`, { value: raw });
  }
  if (raw.startsWith("/") || raw.startsWith("./") || raw === ".") {
    throw pathTraversal(`${label} must be a relative path`, { value: raw });
  }
  if (/^[a-zA-Z]:/.test(raw)) {
    throw pathTraversal(`${label} looks like a Windows drive path`, { value: raw });
  }
  if (raw.startsWith("//") || raw.startsWith("\\\\")) {
    throw pathTraversal(`${label} looks like a UNC path`, { value: raw });
  }
  const segments = raw.split("/");
  for (const segment of segments) {
    if (segment.length === 0) {
      throw pathTraversal(`${label} contains an empty path segment (double slash)`, { value: raw });
    }
    if (segment === "." || segment === "..") {
      throw pathTraversal(`${label} contains "." or ".." segments`, { value: raw });
    }
  }
  return segments.join("/");
}

/**
 * Ensures `candidate` (already validated as relative) is located inside
 * `baseRelative`. Used when serving individual skill resources so a resource
 * path can never escape the skill root.
 */
export function assertPathInside(baseRelative: string, candidate: string): string {
  const base = validateRelativePath(baseRelative, "base path");
  const inside = validateRelativePath(candidate, "resource path");
  if (inside !== base && !inside.startsWith(`${base}/`)) {
    throw pathTraversal(`resource path "${candidate}" is outside "${base}"`, {
      base,
      candidate,
    });
  }
  return inside;
}

/** True when candidate (already normalized) is inside base. Non-throwing. */
export function isPathInside(baseRelative: string, candidate: string): boolean {
  try {
    assertPathInside(baseRelative, candidate);
    return true;
  } catch {
    return false;
  }
}
