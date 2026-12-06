import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SkillManager } from "@skilldock/skill-manager";
import { errorMessage, errorResult, textResult } from "../results.js";

/**
 * uninstall_skill — destructive operation; removes the user's installation.
 * The result clearly states what was removed so the model can confirm the
 * action with the user beforehand.
 */
export function registerUninstallSkill(server: McpServer, manager: SkillManager, getUserId: () => string): void {
  server.registerTool(
    "uninstall_skill",
    {
      title: "Uninstall a skill",
      description:
        "Remove an installed skill from the current user's collection. This is a destructive " +
        "operation: confirm with the user before calling it. Other users' installations are " +
        "never affected. Installing the skill again later is always possible.",
      inputSchema: z
        .object({
          skill_name: z.string().min(1).max(64).describe("Name of the installed skill to remove"),
        })
        .shape,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    },
    async ({ skill_name }) => {
      try {
        const removed = await manager.uninstall(getUserId(), skill_name);
        return textResult(
          `🗑️ Uninstalled "${removed.name}" (was v${removed.version ?? "-"}, installed ${removed.installedAt}). ` +
            "It can be reinstalled any time with install_skill or install_github_skill.",
        );
      } catch (error) {
        return errorResult(
          `❌ Could not uninstall "${skill_name}".\n\n${errorMessage(error)}\n\n` +
            "Check the exact name with list_installed_skills.",
        );
      }
    },
  );
}
