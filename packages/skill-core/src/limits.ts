/**
 * Size/quantity limits applied to every skill import, regardless of source.
 * They can be overridden through configuration (see each app's config module).
 */
export interface SkillLimits {
  maxFiles: number;
  maxFileSizeBytes: number;
  maxTotalBytes: number;
}

export const DEFAULT_SKILL_LIMITS: SkillLimits = {
  maxFiles: 200,
  maxFileSizeBytes: 512 * 1024, // 512 KiB per file
  maxTotalBytes: 5 * 1024 * 1024, // 5 MiB per skill
};

export function resolveLimits(partial?: Partial<SkillLimits>): SkillLimits {
  return {
    maxFiles: partial?.maxFiles ?? DEFAULT_SKILL_LIMITS.maxFiles,
    maxFileSizeBytes: partial?.maxFileSizeBytes ?? DEFAULT_SKILL_LIMITS.maxFileSizeBytes,
    maxTotalBytes: partial?.maxTotalBytes ?? DEFAULT_SKILL_LIMITS.maxTotalBytes,
  };
}
