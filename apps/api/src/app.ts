/**
 * REST API application factory.
 */
import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { pingDatabase } from "@skilldock/database";
import { SkillDockError } from "@skilldock/security";
import { registerAuthDecorator } from "./plugins/auth.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerSkillRoutes } from "./routes/skills.js";
import type { ApiDeps } from "./deps.js";

export async function buildApiApp(deps: ApiDeps): Promise<FastifyInstance> {
  const { config } = deps;

  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: {
        paths: [
          "req.headers.authorization",
          "body.password",
          "body.refresh_token",
          "req.headers.cookie",
        ],
        censor: "[REDACTED]",
      },
    },
    bodyLimit: config.SKILL_UPLOAD_MAX_BYTES,
    trustProxy: true,
  });

  const origins = config.CORS_ORIGINS === "*"
    ? true
    : config.CORS_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean);
  await app.register(cors, { origin: origins });
  await app.register(rateLimit, { global: false });

  // Raw binary parser for zip uploads.
  app.addContentTypeParser(
    ["application/zip", "application/octet-stream", "application/x-zip-compressed"],
    { parseAs: "buffer" },
    (_req, body, done) => done(null, body),
  );

  registerAuthDecorator(app);
  registerAuthRoutes(app, deps);
  registerSkillRoutes(app, deps);

  app.get("/healthz", async () => ({ status: "ok" }));
  app.get("/readyz", async (_request, reply) => {
    const database = await pingDatabase(deps.prisma).catch(() => false);
    if (!database) {
      void reply.code(503);
      return { status: "degraded", checks: { database: false } };
    }
    return { status: "ready", checks: { database: true } };
  });

  app.get("/", async () => ({
    name: "skilldock-api",
    version: "0.1.0",
    endpoints: ["/v1/auth/register", "/v1/auth/login", "/v1/auth/tokens", "/v1/skills", "/v1/registry"],
  }));

  app.setErrorHandler((error: unknown, request, reply) => {
    if (SkillDockError.is(error)) {
      void reply.code(error.status);
      reply.send({ statusCode: error.status, error: error.code, message: error.message });
      return;
    }
    if ((error as { statusCode?: number })?.statusCode === 429) {
      void reply.code(429);
      reply.send({ statusCode: 429, error: "RATE_LIMITED", message: "Too many requests" });
      return;
    }
    if ((error as { statusCode?: number })?.statusCode === 400) {
      void reply.code(400);
      reply.send({ statusCode: 400, error: "INVALID_INPUT", message: "Malformed request body" });
      return;
    }
    request.log.error({ err: error }, "Unhandled error");
    void reply.code(500);
    reply.send({ statusCode: 500, error: "INTERNAL", message: "Internal server error" });
  });

  return app;
}
