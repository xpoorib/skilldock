/**
 * Minimal structural type for a file bundle, shared between the scanner and
 * packages that define the real bundle model (skill-core). Keeps the
 * dependency graph acyclic: security must not depend on skill-core.
 */
export interface SkillFileLike {
  path: string;
  content: Uint8Array;
}

export interface SkillBundleLike {
  files: readonly SkillFileLike[];
}
