import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SkillManager } from "@skilldock/skill-manager";
import { textResult } from "../results.js";

/**
 * list_skills — the registry catalog. Read-only; no authentication-specific
 * data, available to any authenticated user.
 */
export function registerListSkills(server: McpServer, manager: SkillManager): void {
  server.registerTool(
    "list_skills",
    {
      title: "List available skills",
      description:
        "List all skills available in the SkillDock registry. Returns name, description, " +
        "tags and source for every installable skill. Use this to discover what can be " +
        "installed; search_skills filters by keyword.",
      inputSchema: z.object({}).shape,
      outputSchema: z
        .object({
          total: z.number(),
          skills: z.array(
            z.object({
              name: z.string(),
              description: z.string(),
              tags: z.array(z.string()),
              source: z.string(),
              official: z.boolean(),
            }),
          ),
        })
        .shape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const entries = manager.listRegistry();
      const skills = entries.map((entry) => ({
        name: entry.name,
        description: entry.description,
        tags: entry.tags,
        source: `github:${entry.source.repo}@${entry.source.ref}/${entry.source.path}`,
        official: entry.official,
      }));
      const lines = skills
        .map((s) => `- ${s.name}${s.official ? " ★" : ""} — ${s.description}`)
        .join("\n");
      return textResult(
        `SkillDock registry: ${skills.length} skill(s) available.\n\n${lines}\n\n` +
          "Use search_skills to filter, install_skill to install.",
        { total: skills.length, skills },
      );
    },
  );
}
