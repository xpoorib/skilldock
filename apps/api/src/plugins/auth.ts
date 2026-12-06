/**
 * Bearer authentication hook for REST routes.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { SkillDockError, type AuthInfo } from "@skilldock/security";
import type { ApiDeps } from "../deps.js";

declare module "fastify" {
  interface FastifyRequest {
    auth: AuthInfo;
  }
}

export async function requireAuth(
  deps: ApiDeps,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<boolean> {
  const header = request.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) {
    reply.code(401).send({
      statusCode: 401,
      error: "UNAUTHORIZED",
      message: "Missing bearer token. Obtain one via /v1/auth/login or a personal access token.",
    });
    return false;
  }
  try {
    const token = header.slice("Bearer ".length).trim();
    request.auth = await deps.auth.verifyAccessToken(token);
    if (!request.auth.scopes.includes("skills")) {
      reply.code(403).send({
        statusCode: 403,
        error: "FORBIDDEN",
        message: "Token is missing the required 'skills' scope",
      });
      return false;
    }
    return true;
  } catch (error) {
    const message = SkillDockError.is(error) ? error.message : "Invalid or expired token";
    reply.code(401).send({ statusCode: 401, error: "UNAUTHORIZED", message });
    return false;
  }
}

export function registerAuthDecorator(app: FastifyInstance): void {
  app.decorateRequest("auth");
}
