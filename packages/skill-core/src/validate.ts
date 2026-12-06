/**
 * Bundle validation: metadata, structure and limits.
 *
 * Hard errors (ok=false) prevent installation:
 *  - missing/invalid SKILL.md or frontmatter
 *  - unsafe or duplicate file paths
 *  - limit violations
 * Soft warnings are recorded and surfaced to users (unexpected top-level
 * entries, unknown frontmatter keys).
 */
import { SkillDockError, validateRelativePath } from "@skilldock/security";
import { SKILL_MD, parseSkillMd, type ParseSkillMdIssue, type SkillFrontmatter } from "./frontmatter.js";
import { resolveLimits, type SkillLimits } from "./limits.js";
import { bundleStats, type BundleStats, type SkillBundle } from "./bundle.js";
import { isTextFileByPath } from "./text.js";

export type ValidationIssueCode =
  | "MISSING_SKILL_MD"
  | "INVALID_FRONTMATTER"
  | "UNSAFE_PATH"
  | "DUPLICATE_PATH"
  | "LIMIT_EXCEEDED"
  | "UNEXPECTED_ENTRY"
  | "UNKNOWN_FRONTMATTER_KEY";

export interface ValidationIssue {
  code: ValidationIssueCode;
  path?: string;
  message: string;
}

export interface BundleValidation {
  ok: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  metadata: SkillFrontmatter | null;
  stats: BundleStats;
}

// Top-level directories allowed by the Agent Skills convention.
const ALLOWED_TOP_DIRS = new Set(["references", "scripts", "assets"]);

const ALLOWED_ROOT_FILE_EXTENSIONS = new Set([
  "md", "txt", "json", "yaml", "yml", "csv", "tsv", "toml", "ini", "cfg", "conf",
]);

function classifyStructureIssue(path: string): ValidationIssue | null {
  if (path === SKILL_MD) return null;
  const [firstSegment, ...rest] = path.split("/");
  if (!firstSegment) return null;
  if (rest.length > 0) {
    if (ALLOWED_TOP_DIRS.has(firstSegment.toLowerCase())) return null;
    return {
      code: "UNEXPECTED_ENTRY",
      path,
      message: `Directory "${firstSegment}/" is outside the standard layout (references/, scripts/, assets/)`,
    };
  }
  const base = firstSegment.toLowerCase();
  const ext = base.includes(".") ? base.slice(base.lastIndexOf(".") + 1) : "";
  const knownDoc = /^(license|readme|changelog|notice|install|contributing|code_of_conduct)/.test(base);
  if (knownDoc || (ext && ALLOWED_ROOT_FILE_EXTENSIONS.has(ext))) return null;
  return {
    code: "UNEXPECTED_ENTRY",
    path,
    message: `Top-level file "${path}" is outside the standard layout`,
  };
}

export function validateBundle(
  bundle: SkillBundle,
  options: { limits?: Partial<SkillLimits> } = {},
): BundleValidation {
  const limits = resolveLimits(options.limits);
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  // 1. Bundle shape and limits.
  const stats = bundleStats(bundle);
  if (bundle.files.length === 0) {
    errors.push({ code: "MISSING_SKILL_MD", message: "Skill bundle is empty" });
  }
  if (stats.fileCount > limits.maxFiles) {
    errors.push({
      code: "LIMIT_EXCEEDED",
      message: `Skill contains ${stats.fileCount} files; the limit is ${limits.maxFiles}`,
    });
  }
  if (stats.totalBytes > limits.maxTotalBytes) {
    errors.push({
      code: "LIMIT_EXCEEDED",
      message: `Skill is ${stats.totalBytes} bytes; the total size limit is ${limits.maxTotalBytes}`,
    });
  }

  // 2. SKILL.md presence (exact name per the Agent Skills standard).
  const skillMd = bundle.files.find((f) => f.path === SKILL_MD);
  if (!skillMd) {
    const wrongCase = bundle.files.find((f) => f.path.toLowerCase() === "skill.md");
    const missingIssue: ValidationIssue = wrongCase
      ? {
          code: "MISSING_SKILL_MD",
          path: wrongCase.path,
          message: `Found "${wrongCase.path}" but the Agent Skills standard requires exactly "SKILL.md"`,
        }
      : {
          code: "MISSING_SKILL_MD",
          message: `No SKILL.md at the root of the skill directory`,
        };
    errors.push(missingIssue);
  }

  // 3. Frontmatter validation.
  let metadata: SkillFrontmatter | null = null;
  if (skillMd) {
    const content = Buffer.from(skillMd.content).toString("utf8");
    try {
      const parsed = parseSkillMd(content);
      if (parsed.result) {
        metadata = parsed.result.frontmatter;
        for (const key of parsed.result.unknownKeys) {
          warnings.push({
            code: "UNKNOWN_FRONTMATTER_KEY",
            path: SKILL_MD,
            message: `Frontmatter key "${key}" is not part of the known schema; it is preserved as-is`,
          });
        }
      } else {
        const issues: ParseSkillMdIssue[] = parsed.issues ?? [];
        for (const issue of issues) {
          errors.push({
            code: "INVALID_FRONTMATTER",
            path: SKILL_MD,
            message: `${issue.field}: ${issue.message}`,
          });
        }
      }
    } catch (error) {
      if (SkillDockError.is(error)) {
        errors.push({ code: "INVALID_FRONTMATTER", path: SKILL_MD, message: error.message });
      } else {
        throw error;
      }
    }
  }

  // 4. Per-file path validation + per-file size.
  const seen = new Set<string>();
  for (const file of bundle.files) {
    let normalized: string;
    try {
      normalized = validateRelativePath(file.path, "skill file");
    } catch (error) {
      errors.push({
        code: "UNSAFE_PATH",
        path: file.path,
        message: SkillDockError.is(error) ? error.message : "Unsafe file path",
      });
      continue;
    }
    if (seen.has(normalized)) {
      errors.push({
        code: "DUPLICATE_PATH",
        path: normalized,
        message: `Duplicate file path "${normalized}" in the bundle`,
      });
      continue;
    }
    seen.add(normalized);
    if (file.content.byteLength > limits.maxFileSizeBytes) {
      errors.push({
        code: "LIMIT_EXCEEDED",
        path: normalized,
        message: `File is ${file.content.byteLength} bytes; the per-file limit is ${limits.maxFileSizeBytes}`,
      });
    }
    if (!isTextFileByPath(normalized) && normalized === SKILL_MD) {
      errors.push({
        code: "INVALID_FRONTMATTER",
        path: normalized,
        message: "SKILL.md must be plain text",
      });
    }
    // 5. Structure classification (warnings only, keeps real-world skills importable).
    if (normalized !== SKILL_MD) {
      const issue = classifyStructureIssue(normalized);
      if (issue) warnings.push(issue);
    }
  }

  return { ok: errors.length === 0, errors, warnings, metadata, stats };
}
