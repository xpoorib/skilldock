import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SkillManager } from "@skilldock/skill-manager";
import { errorMessage, errorResult, textResult } from "../results.js";

/**
 * install_skill — permanently install a registry skill for the
 * authenticated user. The user id comes from the verified session, never
 * from tool arguments.
 */
export function registerInstallSkill(server: McpServer, manager: SkillManager, getUserId: () => string): void {
  server.registerTool(
    "install_skill",
    {
      title: "Install a skill",
      description:
        "Install a skill from the SkillDock registry permanently for the current user. " +
        "The skill stays installed until uninstalled and can be activated by name. " +
        "Installing an already-installed skill is safe: it reports the installed version " +
        "or updates it when the source has changed.",
      inputSchema: z
        .object({
          skill_name: z
            .string()
            .min(1)
            .max(64)
            .describe("Registry skill name, e.g. 'frontend-design' (see list_skills / search_skills)"),
        })
        .shape,
      annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ skill_name }) => {
      try {
        const outcome = await manager.installFromRegistry(getUserId(), skill_name);
        const securityLine =
          outcome.security.findingCount === 0
            ? "Security scan: clean"
            : `Security scan: ${outcome.security.findingCount} finding(s) (high: ${outcome.security.high}, medium: ${outcome.security.medium}, low: ${outcome.security.low})`;
        const text =
          outcome.status === "installed"
            ? `✅ Installed "${outcome.skill.name}" (v${outcome.skill.version ?? "-"}, ${outcome.files} files).\n` +
              `Description: ${outcome.skill.description}\nSource: ${outcome.sourceUrl ?? outcome.skill.source.type}\n${securityLine}\n\n` +
              `Activate it with skill ${outcome.skill.name} (activate_skill).`
            : outcome.status === "already_installed"
              ? `ℹ️ "${outcome.skill.name}" is already installed at the latest version (v${outcome.skill.version ?? "-"}, ${outcome.files} files). Nothing changed.`
              : `🔄 Updated "${outcome.skill.name}" to v${outcome.skill.version ?? "-"} (${outcome.files} files).\n${securityLine}`;
        return textResult(text);
      } catch (error) {
        return errorResult(
          `❌ Could not install "${skill_name}".\n\n${errorMessage(error)}\n\n` +
            "Tips: run search_skills to check the exact name, or install from GitHub with install_github_skill.",
        );
      }
    },
  );
}
