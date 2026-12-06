import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SkillManager } from "@skilldock/skill-manager";
import { errorMessage, errorResult, textResult } from "../results.js";

/**
 * install_github_skill — import a skill from any public GitHub repository
 * (repo root, /tree/{ref}/{path} subdirectory, or a SKILL.md blob URL).
 */
export function registerInstallGithubSkill(server: McpServer, manager: SkillManager, getUserId: () => string): void {
  server.registerTool(
    "install_github_skill",
    {
      title: "Install a skill from GitHub",
      description:
        "Install a skill from a public GitHub repository. Accepts a repository URL " +
        "(github.com/owner/repo) or a /tree/{branch}/{path} URL pointing at the skill " +
        "directory. The repository must contain a SKILL.md (Agent Skills standard). " +
        "Files are validated, scanned for suspicious content, size-limited and stored " +
        "with full source attribution (repo, ref, commit SHA).",
      inputSchema: z
        .object({
          github_url: z
            .string()
            .min(1)
            .max(512)
            .describe(
              "GitHub URL, e.g. https://github.com/owner/repo or https://github.com/owner/repo/tree/main/path/to/skill",
            ),
        })
        .shape,
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async ({ github_url }) => {
      try {
        const outcome = await manager.installFromGitHub(getUserId(), github_url);
        const securityLine =
          outcome.security.findingCount === 0
            ? "Security scan: clean"
            : `Security scan: ${outcome.security.findingCount} finding(s) (high: ${outcome.security.high}, medium: ${outcome.security.medium}, low: ${outcome.security.low})`;
        const text =
          outcome.status === "installed"
            ? `✅ Installed "${outcome.skill.name}" from GitHub (v${outcome.skill.version ?? "-"}, ${outcome.files} files, commit ${outcome.skill.commitSha?.slice(0, 12) ?? "-"}).\n` +
              `Description: ${outcome.skill.description}\nSource: ${outcome.sourceUrl}\n${securityLine}\n\n` +
              `Activate it with skill ${outcome.skill.name} (activate_skill).`
            : outcome.status === "already_installed"
              ? `ℹ️ "${outcome.skill.name}" is already installed at this version (${outcome.files} files). Nothing changed.`
              : `🔄 Updated "${outcome.skill.name}" from GitHub (commit ${outcome.skill.commitSha?.slice(0, 12) ?? "-"}, ${outcome.files} files).\n${securityLine}`;
        return textResult(text);
      } catch (error) {
        return errorResult(
          `❌ Could not install from "${github_url}".\n\n${errorMessage(error)}\n\n` +
            "The URL must point at github.com and the target directory must contain a SKILL.md. " +
            "Private repositories require explicit authorization and are not supported by this tool.",
        );
      }
    },
  );
}
