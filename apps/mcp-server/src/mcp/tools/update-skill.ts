import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SkillManager } from "@skilldock/skill-manager";
import { errorMessage, errorResult, textResult } from "../results.js";

/**
 * update_skill — re-import an installed skill from its recorded source and
 * install the new version when the content changed.
 */
export function registerUpdateSkill(server: McpServer, manager: SkillManager, getUserId: () => string): void {
  server.registerTool(
    "update_skill",
    {
      title: "Update an installed skill",
      description:
        "Check the skill's source (registry entry or GitHub repository) for a newer version " +
        "and install it if the content changed. Reports 'up to date' when nothing changed. " +
        "Version history is preserved; the previous version stays recoverable in the audit log.",
      inputSchema: z
        .object({
          skill_name: z.string().min(1).max(64).describe("Name of an installed skill"),
        })
        .shape,
      annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ skill_name }) => {
      try {
        const outcome = await manager.update(getUserId(), skill_name);
        if (outcome.status === "up_to_date") {
          return textResult(`✓ "${outcome.name}" is already at the latest version. ${outcome.message}`);
        }
        const text =
          outcome.status === "updated"
            ? `🔄 Updated "${outcome.skill.name}" to v${outcome.skill.version ?? "-"} (${outcome.files} files, commit ${outcome.skill.commitSha?.slice(0, 12) ?? "-"}).\nSource: ${outcome.sourceUrl}`
            : `ℹ️ "${outcome.skill.name}" is already installed at this version — nothing changed.`;
        return textResult(text);
      } catch (error) {
        return errorResult(
          `❌ Could not update "${skill_name}".\n\n${errorMessage(error)}\n\n` +
            "Updates require a re-importable source; manually uploaded skills must be reinstalled instead.",
        );
      }
    },
  );
}
