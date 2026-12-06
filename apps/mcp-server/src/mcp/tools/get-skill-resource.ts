import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SkillManager } from "@skilldock/skill-manager";
import { errorMessage, errorResult, textResult } from "../results.js";

/**
 * get_skill_resource — read one file from an installed skill (references,
 * scripts, assets). Read-only: paths are validated inside the skill root,
 * content is returned for the model to read; scripts are never executed.
 */
export function registerGetSkillResource(server: McpServer, manager: SkillManager, getUserId: () => string): void {
  server.registerTool(
    "get_skill_resource",
    {
      title: "Read a skill file",
      description:
        "Read one file from an installed skill's directory, e.g. 'references/typography.md' " +
        "or 'assets/palette.json'. Returns the file content (text files inline, binaries as " +
        "base64 with metadata). Use activate_skill or get_skill_info first to list available files. " +
        "Files are read-only: SkillDock never executes downloaded scripts.",
      inputSchema: z
        .object({
          skill_name: z.string().min(1).max(64).describe("Name of an installed skill"),
          resource_path: z
            .string()
            .min(1)
            .max(512)
            .describe("File path relative to the skill root, e.g. 'references/design.md'"),
        })
        .shape,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ skill_name, resource_path }) => {
      try {
        const resource = await manager.getResource(getUserId(), skill_name, resource_path);
        const content = Buffer.from(resource.contentBase64, "base64");
        if (resource.isText) {
          const text = content.toString("utf8");
          return textResult(
            `📄 ${resource.path} (${resource.size} bytes, ${resource.mimeType}):\n\n${text}`,
          );
        }
        return textResult(
          `📄 ${resource.path} is a binary file (${resource.size} bytes, ${resource.mimeType}).\n\n` +
            `Base64 content (first 64 KiB shown):\n${resource.contentBase64.slice(0, 85_000)}`,
        );
      } catch (error) {
        return errorResult(
          `❌ Could not read "${resource_path}" from "${skill_name}".\n\n${errorMessage(error)}\n\n` +
            "List valid file paths with get_skill_info.",
        );
      }
    },
  );
}
