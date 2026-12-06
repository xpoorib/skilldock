import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SkillManager } from "@skilldock/skill-manager";
import { errorMessage, errorResult, textResult } from "../results.js";

/**
 * get_skill_info — metadata and file listing for an installed skill.
 */
export function registerGetSkillInfo(server: McpServer, manager: SkillManager, getUserId: () => string): void {
  server.registerTool(
    "get_skill_info",
    {
      title: "Show skill details",
      description:
        "Show metadata for an installed skill: description, version, source attribution " +
        "(repository, ref, commit), file listing with sizes, and activation history count.",
      inputSchema: z
        .object({
          skill_name: z.string().min(1).max(64).describe("Name of an installed skill"),
        })
        .shape,
      outputSchema: z
        .object({
          name: z.string(),
          description: z.string(),
          version: z.string().nullable(),
          license: z.string().nullable(),
          commitSha: z.string().nullable(),
          sourceType: z.string(),
          sourceUrl: z.string().nullable(),
          fileCount: z.number(),
          totalBytes: z.number(),
        })
        .shape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ skill_name }) => {
      try {
        const info = await manager.getInfo(getUserId(), skill_name);
        const files = info.files.map((f) => `  - ${f.path} (${f.size} B${f.isText ? "" : ", binary"})`).join("\n");
        const structured = {
          name: info.name,
          description: info.description,
          version: info.version,
          license: info.license,
          commitSha: info.commitSha,
          sourceType: info.source.type,
          sourceUrl: info.source.repoUrl,
          fileCount: info.fileCount,
          totalBytes: info.totalBytes,
        };
        return textResult(
          `📄 ${info.name}\n` +
            `Description: ${info.description}\n` +
            `Version: ${info.version ?? "-"} | License: ${info.license ?? "unspecified"}\n` +
            `Source: ${info.source.type}${info.source.repoUrl ? ` — ${info.source.repoUrl}${info.source.ref ? ` @ ${info.source.ref}${info.source.subpath ? ` / ${info.source.subpath}` : ""}` : ""}` : ""}\n` +
            `Commit: ${info.commitSha ?? "-"}\n` +
            `Files (${info.fileCount}, ${info.totalBytes} bytes):\n${files}\n` +
            `Activated ${info.activationCount} time(s)${info.lastActivatedAt ? `, last at ${info.lastActivatedAt}` : ""}.`,
          structured,
        );
      } catch (error) {
        return errorResult(`❌ Could not read info for "${skill_name}".\n\n${errorMessage(error)}`);
      }
    },
  );
}
