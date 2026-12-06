/**
 * Skill management endpoints (authenticated, tenant-scoped by the verified
 * token). Reuses the same SkillManager as the MCP server.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { ApiDeps } from "../deps.js";
import { requireAuth } from "../plugins/auth.js";

const installSchema = z.object({ name: z.string().min(1).max(64) });
const installGithubSchema = z.object({ github_url: z.string().min(1).max(512) });

export function registerSkillRoutes(app: FastifyInstance, deps: ApiDeps): void {
  const apiRateLimit = {
    config: {
      rateLimit: { max: deps.config.RATE_LIMIT_API_PER_MINUTE, timeWindow: "1 minute" },
    },
  } as const;
  const authed = {
    preHandler: (request: FastifyRequest, reply: FastifyReply) => requireAuth(deps, request, reply),
  };

  app.get("/v1/registry", apiRateLimit, async () => {
    const entries = deps.manager.listRegistry();
    return {
      total: entries.length,
      skills: entries.map((e) => ({
        name: e.name,
        displayName: e.displayName ?? e.name,
        description: e.description,
        tags: e.tags,
        license: e.license ?? null,
        official: e.official,
        source: e.source,
      })),
    };
  });

  app.get("/v1/registry/search", apiRateLimit, async (request, reply) => {
    const query =
      typeof request.query === "object" && request.query !== null
        ? ((request.query as Record<string, string>).q ?? "")
        : "";
    const parsed = z.string().min(1).max(120).safeParse(query);
    if (!parsed.success) {
      void reply.code(400);
      return { statusCode: 400, error: "INVALID_INPUT", message: "Provide ?q=<search term>" };
    }
    const results = deps.manager.searchRegistry(parsed.data, 20);
    return { query: parsed.data, total: results.length, skills: results };
  });

  app.get("/v1/skills", { ...apiRateLimit, ...authed }, async (request) => {
    const skills = await deps.manager.listInstalled(request.auth.userId);
    return { total: skills.length, skills };
  });

  app.get<{ Params: { name: string } }>(
    "/v1/skills/:name",
    { ...apiRateLimit, ...authed },
    async (request) => {
      return deps.manager.getInfo(request.auth.userId, request.params.name);
    },
  );

  app.post("/v1/skills/install", { ...apiRateLimit, ...authed }, async (request, reply) => {
    const input = parseBody(installSchema, request.body, reply);
    if (!input) return reply;
    return deps.manager.installFromRegistry(request.auth.userId, input.name);
  });

  app.post("/v1/skills/install-github", { ...apiRateLimit, ...authed }, async (request, reply) => {
    const input = parseBody(installGithubSchema, request.body, reply);
    if (!input) return reply;
    return deps.manager.installFromGitHub(request.auth.userId, input.github_url);
  });

  // Zip upload: raw binary body (application/zip or application/octet-stream).
  app.post(
    "/v1/skills/install-zip",
    {
      ...apiRateLimit,
      ...authed,
      bodyLimit: deps.config.SKILL_UPLOAD_MAX_BYTES,
    },
    async (request, reply) => {
      const body = request.body;
      if (!Buffer.isBuffer(body)) {
        void reply.code(400);
        return {
          statusCode: 400,
          error: "INVALID_INPUT",
          message: "Send the zip archive as the raw request body with content-type application/zip",
        };
      }
      const filename =
        (request.query as Record<string, string>).filename ?? "user-provided zip package";
      const outcome = await deps.manager.installFromZip(
        request.auth.userId,
        new Uint8Array(body),
        filename,
      );
      return outcome;
    },
  );

  app.post<{ Params: { name: string } }>(
    "/v1/skills/:name/activate",
    { ...apiRateLimit, ...authed },
    async (request) => {
      return deps.manager.activate(request.auth.userId, request.params.name);
    },
  );

  app.post<{ Params: { name: string } }>(
    "/v1/skills/:name/update",
    { ...apiRateLimit, ...authed },
    async (request) => {
      return deps.manager.update(request.auth.userId, request.params.name);
    },
  );

  app.delete<{ Params: { name: string } }>(
    "/v1/skills/:name",
    { ...apiRateLimit, ...authed },
    async (request) => {
      const removed = await deps.manager.uninstall(request.auth.userId, request.params.name);
      return { uninstalled: removed.name, skill: removed };
    },
  );

  app.get<{ Params: { name: string }; Querystring: { path?: string } }>(
    "/v1/skills/:name/resource",
    { ...apiRateLimit, ...authed },
    async (request, reply) => {
      const path = request.query.path;
      if (!path) {
        void reply.code(400);
        return { statusCode: 400, error: "INVALID_INPUT", message: "Provide ?path=<file path>" };
      }
      const resource = await deps.manager.getResource(request.auth.userId, request.params.name, path);
      void reply.header("content-type", resource.mimeType);
      void reply.header("x-skilldock-is-text", String(resource.isText));
      if (resource.isText) {
        return Buffer.from(resource.contentBase64, "base64").toString("utf8");
      }
      return reply.send(Buffer.from(resource.contentBase64, "base64"));
    },
  );

  function parseBody<T extends z.ZodTypeAny>(
    schema: T,
    body: unknown,
    reply: FastifyReply,
  ): z.infer<T> | null {
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      void reply.code(400);
      reply.send({
        statusCode: 400,
        error: "INVALID_INPUT",
        message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
      });
      return null;
    }
    return parsed.data;
  }
}
