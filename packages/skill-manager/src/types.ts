/**
 * Shared result types for the skill management domain.
 */
import type { ScanFinding } from "@skilldock/security";
import type { ValidationIssue } from "@skilldock/skill-core";

export type SourceType = "registry" | "github" | "upload";

export interface SourceDescriptor {
  type: SourceType;
  repoOwner?: string;
  repoName?: string;
  repoUrl?: string;
  ref?: string;
  subpath?: string;
  registryName?: string;
  commitSha?: string;
}

/**
 * Builds a SourceDescriptor from nullable row fields, omitting undefined
 * properties (required under exactOptionalPropertyTypes).
 */
export function sourceDescriptorFromRow(row: {
  type: string;
  repoOwner?: string | null;
  repoName?: string | null;
  repoUrl?: string | null;
  ref?: string | null;
  subpath?: string | null;
  registryName?: string | null;
  commitSha?: string | null;
}): SourceDescriptor {
  const descriptor: SourceDescriptor = { type: row.type as SourceType };
  if (row.repoOwner != null) descriptor.repoOwner = row.repoOwner;
  if (row.repoName != null) descriptor.repoName = row.repoName;
  if (row.repoUrl != null) descriptor.repoUrl = row.repoUrl;
  if (row.ref != null) descriptor.ref = row.ref;
  if (row.subpath != null) descriptor.subpath = row.subpath;
  if (row.registryName != null) descriptor.registryName = row.registryName;
  if (row.commitSha != null) descriptor.commitSha = row.commitSha;
  return descriptor;
}

export interface SkillSummary {
  name: string;
  description: string;
  version: string | null;
  license: string | null;
  commitSha: string | null;
  installedAt: string;
  updatedAt: string;
  lastActivatedAt: string | null;
  installedVia: string;
  source: {
    type: string;
    repoUrl: string | null;
    ref: string | null;
    subpath: string | null;
    registryName: string | null;
  };
}

export interface InstallSecurityReport {
  mode: "warn" | "strict";
  blocked: boolean;
  findingCount: number;
  high: number;
  medium: number;
  low: number;
  topFindings: Array<Pick<ScanFinding, "ruleId" | "severity" | "path" | "line" | "message">>;
}

export interface InstallOutcome {
  status: "installed" | "already_installed" | "updated";
  skill: SkillSummary;
  files: number;
  bytes: number;
  fingerprint: string;
  security: InstallSecurityReport;
  validationWarnings: ValidationIssue[];
  sourceUrl: string | null;
}

export interface ActivationResult {
  name: string;
  displayName: string | null;
  version: string | null;
  commitSha: string | null;
  installedAt: string;
  /** Full SKILL.md body (frontmatter removed): the model's instructions. */
  instructions: string;
  /** Files under references/ the model can read via get_skill_resource. */
  references: string[];
  scripts: string[];
  assets: string[];
  securityNotice: string;
}

export interface SkillResource {
  path: string;
  size: number;
  mimeType: string;
  contentBase64: string;
  isText: boolean;
}

export interface SkillFileInfo {
  path: string;
  size: number;
  isText: boolean;
}

export interface SkillDetails extends SkillSummary {
  fileCount: number;
  totalBytes: number;
  files: SkillFileInfo[];
  activationCount: number;
  fingerprint: string;
}
