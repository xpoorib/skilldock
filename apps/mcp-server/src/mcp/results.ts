/**
 * Tool result helpers. Skill content is returned as plain text content;
 * data tools additionally emit structuredContent validated against their
 * declared outputSchema by the MCP SDK.
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export function textResult(text: string, structured?: Record<string, unknown>): CallToolResult {
  const result: CallToolResult = {
    content: [{ type: "text", text }],
  };
  if (structured !== undefined) {
    result.structuredContent = structured;
  }
  return result;
}

export function errorResult(text: string): CallToolResult {
  return {
    content: [{ type: "text", text }],
    isError: true,
  };
}

/** Renders a SkillDockError (or unknown error) as a user-facing message. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error && "code" in error && "status" in error) {
    const e = error as { code: string; message: string; status: number };
    return `Error ${e.status} (${e.code}): ${e.message}`;
  }
  if (error instanceof Error) {
    return `Error: ${error.message}`;
  }
  return "Unexpected internal error";
}

export function truncate(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1)}…`;
}
