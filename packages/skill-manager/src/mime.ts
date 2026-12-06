/**
 * Small re-exports so the manager code does not depend on two packages for
 * path safety and MIME classification.
 */
import { assertPathInside as assertInside, validateRelativePath } from "@skilldock/security";
import { guessMimeType } from "@skilldock/skill-core";

/**
 * Validates a resource path relative to a skill root. The root itself is the
 * empty base directory, so only the candidate path needs validating; the
 * containment check (inside "") is trivially satisfied.
 */
export function assertPathInside(resourcePath: string): string {
  return validateRelativePath(resourcePath, "resource path");
}

/** Validates that `candidate` stays inside `base` (both skill-root relative). */
export function assertInsideBase(base: string, candidate: string): string {
  if (base === "") {
    return validateRelativePath(candidate, "resource path");
  }
  return assertInside(base, candidate);
}

export function guessMimeTypeSafe(path: string): string {
  return guessMimeType(path);
}
