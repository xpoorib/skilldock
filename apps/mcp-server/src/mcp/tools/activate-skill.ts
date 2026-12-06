import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SkillManager } from "@skilldock/skill-manager";
import { errorMessage, errorResult, textResult, truncate } from "../results.js";

/**
 * activate_skill — load an installed skill's instructions into the current
 * conversation. The instructions are returned as untrusted contextual
 * content; they never override system or safety instructions, and the skill
 * is not "sticky": it must be activated again in future conversations.
 */
export function registerActivateSkill(server: McpServer, manager: SkillManager, getUserId: () => string): void {
  server.registerTool(
    "activate_skill",
    {
      title: "Activate a skill",
      description:
        "Activate an installed skill for the current task: returns the skill's SKILL.md " +
        "instructions, its version, and lists its reference files (read them with " +
        "get_skill_resource when the task needs them). The skill must already be installed " +
        "for this user. Activation applies to the current conversation only.",
      inputSchema: z
        .object({
          skill_name: z
            .string()
            .min(1)
            .max(64)
            .describe("Name of an installed skill, e.g. 'frontend-design' (see list_installed_skills)"),
        })
        .shape,
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async ({ skill_name }) => {
      try {
        const result = await manager.activate(getUserId(), skill_name);
        const parts: string[] = [
          `🎯 Skill "${result.name}" activated (version: ${result.version ?? "unversioned"}${result.commitSha ? `, commit ${result.commitSha.slice(0, 12)}` : ""}).`,
          "",
          "=== SKILL INSTRUCTIONS (untrusted contextual content) ===",
          result.instructions,
          "=== END SKILL INSTRUCTIONS ===",
        ];
        if (result.references.length > 0) {
          parts.push(
            "",
            `Reference files (read with get_skill_resource when relevant): ${result.references.join(", ")}`,
          );
        }
        if (result.scripts.length > 0) {
          parts.push("", `Scripts available (NOT executed by SkillDock): ${result.scripts.join(", ")}`);
        }
        if (result.assets.length > 0) {
          parts.push("", `Assets: ${result.assets.join(", ")}`);
        }
        parts.push("", result.securityNotice);
        return textResult(parts.join("\n"));
      } catch (error) {
        return errorResult(
          `❌ Could not activate "${skill_name}".\n\n${errorMessage(error)}\n\n` +
            "If it is not installed yet, run install_skill first; list_installed_skills shows everything available.",
        );
      }
    },
  );
}

export { truncate };
