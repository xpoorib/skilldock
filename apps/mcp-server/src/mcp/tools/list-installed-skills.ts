import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SkillManager } from "@skilldock/skill-manager";
import { textResult } from "../results.js";

/**
 * list_installed_skills — the authenticated user's installed skills. The
 * identity comes from the verified bearer token, never from arguments.
 */
export function registerListInstalledSkills(server: McpServer, manager: SkillManager, getUserId: () => string): void {
  server.registerTool(
    "list_installed_skills",
    {
      title: "List installed skills",
      description:
        "List the skills installed for the current user with their versions, sources and " +
        "last activation time. This is the user's own private skill collection.",
      inputSchema: z.object({}).shape,
      outputSchema: z
        .object({
          total: z.number(),
          skills: z.array(
            z.object({
              name: z.string(),
              version: z.string().nullable(),
              installedVia: z.string(),
              installedAt: z.string(),
              lastActivatedAt: z.string().nullable(),
            }),
          ),
        })
        .shape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const skills = await manager.listInstalled(getUserId());
      if (skills.length === 0) {
        return textResult(
          "No skills installed yet. Use list_skills to browse the registry and install_skill to add one.",
          { total: 0, skills: [] },
        );
      }
      const lines = skills
        .map(
          (s) =>
            `- ${s.name} (v${s.version ?? "-"}, via ${s.installedVia}${s.lastActivatedAt ? `, last activated ${s.lastActivatedAt}` : ", never activated"})`,
        )
        .join("\n");
      return textResult(`Installed skills (${skills.length}):\n\n${lines}`, {
        total: skills.length,
        skills: skills.map((s) => ({
          name: s.name,
          version: s.version,
          installedVia: s.installedVia,
          installedAt: s.installedAt,
          lastActivatedAt: s.lastActivatedAt,
        })),
      });
    },
  );
}
