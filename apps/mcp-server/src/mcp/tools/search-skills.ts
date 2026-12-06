import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SkillManager } from "@skilldock/skill-manager";
import { textResult } from "../results.js";

/**
 * search_skills — keyword search across the registry catalog. Read-only.
 */
export function registerSearchSkills(server: McpServer, manager: SkillManager): void {
  server.registerTool(
    "search_skills",
    {
      title: "Search available skills",
      description:
        "Search the SkillDock registry for skills matching a keyword. Matches skill names, " +
        "tags and descriptions. Example queries: 'frontend', 'design', 'pdf', 'testing'.",
      inputSchema: z
        .object({
          query: z
            .string()
            .min(1)
            .max(120)
            .describe("Search keyword, e.g. 'frontend', 'document', 'testing'"),
          limit: z.number().int().min(1).max(20).optional().describe("Maximum results (default 10)"),
        })
        .shape,
      outputSchema: z
        .object({
          query: z.string(),
          total: z.number(),
          skills: z.array(
            z.object({
              name: z.string(),
              description: z.string(),
              tags: z.array(z.string()),
            }),
          ),
        })
        .shape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query, limit }) => {
      const results = manager.searchRegistry(query, limit ?? 10);
      const skills = results.map((entry) => ({
        name: entry.name,
        description: entry.description,
        tags: entry.tags,
      }));
      if (skills.length === 0) {
        return textResult(
          `No skills in the registry match "${query}". Try list_skills to see everything available.`,
          { query, total: 0, skills: [] },
        );
      }
      const lines = skills.map((s) => `- ${s.name} — ${s.description}`).join("\n");
      return textResult(`Found ${skills.length} skill(s) matching "${query}":\n\n${lines}`, {
        query,
        total: skills.length,
        skills,
      });
    },
  );
}
