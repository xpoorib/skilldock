/**
 * Account and token management endpoints.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  loginSchema,
  parseOrThrow,
  personalAccessTokenCreateSchema,
  registerSchema,
} from "@skilldock/auth";
import type { ApiDeps } from "../deps.js";
import { requireAuth } from "../plugins/auth.js";

const refreshSchema = z.object({ refresh_token: z.string().min(1).max(4096) });

function authRateLimit(deps: ApiDeps) {
  return {
    config: {
      rateLimit: { max: deps.config.RATE_LIMIT_AUTH_PER_MINUTE, timeWindow: "1 minute" },
    },
  } as const;
}

export function registerAuthRoutes(app: FastifyInstance, deps: ApiDeps): void {
  app.post("/v1/auth/register", authRateLimit(deps), async (request, reply) => {
    const input = parseOrThrow(registerSchema, request.body);
    const user = await deps.auth.registerUser({
      email: input.email,
      password: input.password,
      displayName: input.displayName ?? null,
    });
    void reply.code(201);
    return { id: user.id, email: user.email, createdAt: user.createdAt.toISOString() };
  });

  app.post("/v1/auth/login", authRateLimit(deps), async (request) => {
    const input = parseOrThrow(loginSchema, request.body);
    const { user, tokens } = await deps.auth.login(input.email, input.password);
    return { ...tokens, user: { id: user.id, email: user.email } };
  });

  app.post("/v1/auth/refresh", authRateLimit(deps), async (request, reply) => {
    const input = parseOrThrow(refreshSchema, request.body);
    try {
      const tokens = await deps.auth.refresh({ refreshToken: input.refresh_token });
      return tokens;
    } catch (error) {
      void reply.code(400);
      return {
        statusCode: 400,
        error: "INVALID_GRANT",
        message: error instanceof Error ? error.message : "Refresh failed",
      };
    }
  });

  // Personal access tokens (authenticated).
  app.post("/v1/auth/tokens", { preHandler: (request, reply) => requireAuth(deps, request, reply) }, async (request, reply) => {
    const input = parseOrThrow(personalAccessTokenCreateSchema, request.body);
    const created = await deps.auth.issuePersonalAccessToken({
      userId: request.auth.userId,
      name: input.name,
      ...(input.scopes !== undefined ? { scopes: input.scopes } : {}),
    });
    void reply.code(201);
    return {
      id: created.id,
      name: created.name,
      prefix: created.prefix,
      scopes: created.scopes,
      token: created.token,
      note: "Store this token now; it is shown only once.",
    };
  });

  app.get("/v1/auth/tokens", { preHandler: (request, reply) => requireAuth(deps, request, reply) }, async (request) => {
    const tokens = await deps.auth.listPersonalAccessTokens(request.auth.userId);
    return {
      tokens: tokens.map((t) => ({
        id: t.id,
        name: t.name,
        prefix: t.prefix,
        scopes: t.scopes,
        createdAt: t.createdAt.toISOString(),
        lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
        revokedAt: t.revokedAt?.toISOString() ?? null,
      })),
    };
  });

  app.delete<{ Params: { id: string } }>(
    "/v1/auth/tokens/:id",
    { preHandler: (request, reply) => requireAuth(deps, request, reply) },
    async (request, reply) => {
      const revoked = await deps.auth.revokePersonalAccessToken(request.auth.userId, request.params.id);
      if (!revoked) {
        void reply.code(404);
        return { statusCode: 404, error: "NOT_FOUND", message: "Token not found" };
      }
      return reply.code(204).send();
    },
  );
}
