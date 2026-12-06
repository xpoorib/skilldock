/**
 * SKILL.md frontmatter parsing and validation (Agent Skills compatible).
 *
 * The Agent Skills standard requires a SKILL.md with YAML frontmatter
 * containing `name` and `description`. Additional standard fields such as
 * `license`, `metadata` and version information are preserved. Unknown
 * fields are kept but reported as warnings so forward-compatible skills
 * keep working.
 */
import matter from "gray-matter";
import { z } from "zod";
import { SkillDockError, validationFailed } from "@skilldock/security";

export const SKILL_MD = "SKILL.md";

export const skillNameSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9-]*$/, "must be lowercase letters, digits and hyphens");

export const skillFrontmatterSchema = z.object({
  name: skillNameSchema,
  description: z.string().min(1, "description is required").max(1024),
  license: z.string().max(256).optional(),
  version: z
    .string()
    .max(32)
    .regex(/^[\w.+-]+$/, "version must contain letters, digits, dots, hyphens or plus")
    .optional(),
  metadata: z.record(z.unknown()).optional(),
});

export type SkillFrontmatter = z.infer<typeof skillFrontmatterSchema>;

export interface ParsedSkillMd {
  frontmatter: SkillFrontmatter;
  body: string;
  /** Keys present in the frontmatter but outside the known schema. */
  unknownKeys: string[];
}

export interface ParseSkillMdIssue {
  field: string;
  message: string;
}

function flattenZodIssues(error: z.ZodError): ParseSkillMdIssue[] {
  return error.issues.map((issue) => ({
    field: issue.path.join(".") || "(root)",
    message: issue.message,
  }));
}

/**
 * Parses and validates SKILL.md content.
 * Throws INVALID_INPUT for structurally broken documents and returns field
 * level issues via `issues` when validation of the metadata fails.
 */
export function parseSkillMd(
  content: string,
): { result?: ParsedSkillMd; issues?: ParseSkillMdIssue[] } {
  let parsed: { data: Record<string, unknown> | null; content: string };
  try {
    parsed = matter(content) as unknown as {
      data: Record<string, unknown> | null;
      content: string;
    };
  } catch (error) {
    throw new SkillDockError(
      "INVALID_INPUT",
      "SKILL.md could not be parsed: frontmatter is not valid YAML",
      { cause: error },
    );
  }
  const data = parsed.data;
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new SkillDockError("INVALID_INPUT", "SKILL.md must start with YAML frontmatter");
  }
  const knownKeys = ["name", "description", "license", "version", "metadata"];
  const unknownKeys = Object.keys(data).filter((k) => !knownKeys.includes(k));
  const check = skillFrontmatterSchema.safeParse(data);
  if (!check.success) {
    return { issues: flattenZodIssues(check.error) };
  }
  return {
    result: { frontmatter: check.data, body: parsed.content, unknownKeys },
  };
}

/** Convenience wrapper returning just the validated metadata or a typed error. */
export function requireSkillFrontmatter(content: string): ParsedSkillMd {
  const { result, issues } = parseSkillMd(content);
  if (!result) {
    const detail = (issues ?? [])
      .map((i) => `${i.field}: ${i.message}`)
      .join("; ");
    throw validationFailed(
      `SKILL.md frontmatter is invalid${detail ? ` (${detail})` : ""}`,
      issues,
    );
  }
  return result;
}
