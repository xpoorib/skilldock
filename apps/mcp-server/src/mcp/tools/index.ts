import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SkillManager } from "@skilldock/skill-manager";
import { registerListSkills } from "./list-skills.js";
import { registerSearchSkills } from "./search-skills.js";
import { registerInstallSkill } from "./install-skill.js";
import { registerActivateSkill } from "./activate-skill.js";
import { registerListInstalledSkills } from "./list-installed-skills.js";
import { registerUninstallSkill } from "./uninstall-skill.js";
import { registerGetSkillInfo } from "./get-skill-info.js";
import { registerInstallGithubSkill } from "./install-github-skill.js";
import { registerUpdateSkill } from "./update-skill.js";
import { registerGetSkillResource } from "./get-skill-resource.js";

export interface ToolContext {
  manager: SkillManager;
  /** Verified identity for this session/request (never a client argument). */
  getUserId: () => string;
}

export function registerAllTools(server: McpServer, context: ToolContext): void {
  registerListSkills(server, context.manager);
  registerSearchSkills(server, context.manager);
  registerInstallSkill(server, context.manager, context.getUserId);
  registerActivateSkill(server, context.manager, context.getUserId);
  registerListInstalledSkills(server, context.manager, context.getUserId);
  registerUninstallSkill(server, context.manager, context.getUserId);
  registerGetSkillInfo(server, context.manager, context.getUserId);
  registerInstallGithubSkill(server, context.manager, context.getUserId);
  registerUpdateSkill(server, context.manager, context.getUserId);
  registerGetSkillResource(server, context.manager, context.getUserId);
}
