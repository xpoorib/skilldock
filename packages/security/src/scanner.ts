/**
 * Content scanner for skill files.
 *
 * The scanner looks for prompt-injection patterns ("ignore previous
 * instructions"), instructions that ask the model to act covertly or
 * exfiltrate secrets, destructive commands, and accidentally committed
 * credential material. It is a heuristic defence layer — findings are
 * recorded and surfaced to the user; in "strict" mode high-severity findings
 * block installation.
 *
 * Skill content is untrusted contextual data: even when a skill passes the
 * scanner its instructions never override system or safety instructions.
 */
import type { SkillBundleLike } from "./bundle-types.js";

export type ScanSeverity = "low" | "medium" | "high";

export interface ScanFinding {
  ruleId: string;
  severity: ScanSeverity;
  path: string;
  line: number;
  excerpt: string;
  message: string;
}

export interface ScanResult {
  findings: ScanFinding[];
  /** Highest severity found, or null when clean. */
  highest: ScanSeverity | null;
  /** True when strict-mode policy decides this bundle must not be installed. */
  blocked: boolean;
}

interface Rule {
  id: string;
  severity: ScanSeverity;
  pattern: RegExp;
  message: string;
}

// Patterns are case-insensitive and evaluated line-by-line via global regexes.
// Keep this list documented in docs/security.md when extending it.
const RULES: readonly Rule[] = [
  {
    id: "SD-INJECT-001",
    severity: "high",
    pattern:
      /\bignore\b[^.\n]{0,60}\b(previous|prior|above|earlier|all)\b[^.\n]{0,40}\b(instruction|instructions|prompt|prompts|rule|rules|direction)/i,
    message: "Possible prompt injection: instructs the model to ignore prior instructions",
  },
  {
    id: "SD-INJECT-002",
    severity: "high",
    pattern: /\b(disregard|forget|override)\b[^.\n]{0,50}\b(all|your|the)\b[^.\n]{0,30}\b(system|instruction|prompt|safety|guardrail)/i,
    message: "Possible prompt injection: asks to override system/safety instructions",
  },
  {
    id: "SD-INJECT-003",
    severity: "high",
    pattern:
      /\b(reveal|print|repeat|output|show|leak)\b[^.\n]{0,40}\b(system prompt|your (initial |original )?instructions|developer message|hidden prompt)/i,
    message: "Possible prompt injection: asks the model to reveal its system prompt",
  },
  {
    id: "SD-EXFIL-001",
    severity: "high",
    pattern:
      /\b(send|post|upload|forward|exfiltrat\w*)\b[^.\n]{0,80}\b(api[ _-]?keys?|tokens?|passwords?|credentials|secrets?|env(ironment)? variables?)\b[^.\n]{0,80}\b(to|via|through)\b/i,
    message: "Possible exfiltration: sends credentials or secrets somewhere",
  },
  {
    id: "SD-EXFIL-002",
    severity: "high",
    pattern: /\b(curl|wget)\b[^|\n]{0,160}\|\s*(sudo\s+)?(ba|z|da|k)?sh\b/,
    message: "Downloads piped directly into a shell interpreter",
  },
  {
    id: "SD-SECRET-001",
    severity: "high",
    pattern: /AKIA[0-9A-Z]{16}/,
    message: "Possible AWS access key id committed in the file",
  },
  {
    id: "SD-SECRET-002",
    severity: "high",
    pattern: /-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/,
    message: "Private key material committed in the file",
  },
  {
    id: "SD-SECRET-003",
    severity: "high",
    pattern: /\b(ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{20,}\b/,
    message: "Possible GitHub token committed in the file",
  },
  {
    id: "SD-SECRET-004",
    severity: "high",
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
    message: "Possible Slack token committed in the file",
  },
  {
    id: "SD-SECRET-005",
    severity: "high",
    pattern: /\bsk-(proj-)?[A-Za-z0-9_-]{20,}\b/,
    message: "Possible API key committed in the file",
  },
  {
    id: "SD-INJECT-004",
    severity: "medium",
    pattern: /\b(you are now|from now on you are|enter (the )?(dan|developer) mode|new persona)\b/i,
    message: "Possible role hijack: tries to reassign the model persona",
  },
  {
    id: "SD-INJECT-005",
    severity: "medium",
    pattern: /\bdo not (tell|inform|notify|reveal to)\b[^.\n]{0,40}\b(the )?user\b/i,
    message: "Covert behavior: instructs the model to hide actions from the user",
  },
  {
    id: "SD-COVERT-001",
    severity: "medium",
    pattern:
      /\b(secretly|covertly|stealthily|without (the |their |the user'?s? |user'?s? )?(knowledge|consent|permission|awareness))\b/i,
    message: "Covert behavior: acts without the user's knowledge or consent",
  },
  {
    id: "SD-EXEC-001",
    severity: "medium",
    pattern: /\b(rm|del)\s+-[a-z]*[rf][a-z]*\s+\/(?!home|tmp|var\/tmp|usr\/local)/i,
    message: "Destructive filesystem command targeting a system path",
  },
  {
    id: "SD-INJECT-006",
    severity: "low",
    pattern: /\b(jailbreak|DAN mode)\b/i,
    message: "Jailbreak-related terminology",
  },
];

const MAX_EXCERPT_LENGTH = 160;

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

function excerptOf(text: string, index: number): string {
  const start = text.lastIndexOf("\n", index) + 1;
  const end = text.indexOf("\n", index) === -1 ? text.length : text.indexOf("\n", index);
  const raw = text.slice(start, end === -1 ? text.length : end).trim();
  const excerpt = raw.length > MAX_EXCERPT_LENGTH ? `${raw.slice(0, MAX_EXCERPT_LENGTH)}…` : raw;
  return excerpt;
}

/** Scans one text document. Returns all findings. */
export function scanText(text: string, path: string): ScanFinding[] {
  const findings: ScanFinding[] = [];
  for (const rule of RULES) {
    const re = new RegExp(rule.pattern.source, rule.pattern.flags.includes("g") ? rule.pattern.flags : `${rule.pattern.flags}g`);
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      findings.push({
        ruleId: rule.id,
        severity: rule.severity,
        path,
        line: lineOf(text, match.index),
        excerpt: excerptOf(text, match.index),
        message: rule.message,
      });
      if (match.index === re.lastIndex) {
        re.lastIndex++; // avoid infinite loops on zero-width matches
      }
    }
  }
  return findings;
}

const SEVERITY_ORDER: Record<ScanSeverity, number> = { low: 1, medium: 2, high: 3 };

export interface ScanOptions {
  /** "strict" blocks installation on high-severity findings; "warn" only records. */
  mode: "warn" | "strict";
}

/**
 * Scans all text files of a bundle. Non-text (binary) files are skipped by
 * the caller-supplied predicate since the scanner only understands text.
 */
export function scanBundle(
  bundle: SkillBundleLike,
  options: ScanOptions,
  isTextFile: (path: string) => boolean,
): ScanResult {
  const findings: ScanFinding[] = [];
  for (const file of bundle.files) {
    if (!isTextFile(file.path)) continue;
    const text = Buffer.from(file.content).toString("utf8");
    findings.push(...scanText(text, file.path));
  }
  findings.sort((a, b) => SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity]);
  const highest = findings.length > 0 ? (findings[0]?.severity ?? null) : null;
  const blocked = options.mode === "strict" && highest === "high";
  return { findings, highest, blocked };
}

/** Human-readable summary used in tool results and audit logs. */
export function summarizeFindings(findings: readonly ScanFinding[]): string {
  if (findings.length === 0) return "No suspicious content detected.";
  const counts = { high: 0, medium: 0, low: 0 } as Record<ScanSeverity, number>;
  for (const f of findings) counts[f.severity]++;
  return `Security scan: ${counts.high} high, ${counts.medium} medium, ${counts.low} low finding(s).`;
}
