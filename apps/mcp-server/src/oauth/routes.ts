/**
 * OAuth 2.1 HTTP surface required by the MCP authorization spec:
 *  - protected resource metadata (RFC 9728)
 *  - authorization server metadata (RFC 8414)
 *  - dynamic client registration (RFC 7591)
 *  - authorization endpoint with PKCE (RFC 7636) + resource indicators (RFC 8707)
 *  - token endpoint (authorization_code + refresh_token grants)
 */
import type { FastifyInstance, FastifyReply } from "fastify";
import {
  buildAuthorizationServerMetadata,
  buildProtectedResourceMetadata,
  dynamicRegistrationSchema,
  authorizeQuerySchema,
  tokenRequestSchema,
  parseOrThrow,
} from "@skilldock/auth";
import { SkillDockError } from "@skilldock/security";
import type { AppDeps } from "../deps.js";
import { renderAuthorizePage, renderErrorPage, escapeHtml } from "./pages.js";

const SESSION_COOKIE = "skilldock_session";

export function registerOAuthRoutes(app: FastifyInstance, deps: AppDeps): void {
  const { config, auth } = deps;
  const issuer = config.PUBLIC_URL;
  const mcpResource = `${issuer}/mcp`;
  const serviceDocs = `${issuer}/docs`;

  const serverMetadata = buildAuthorizationServerMetadata({
    issuer,
    scopesSupported: auth.settings.supportedScopes,
    serviceDocumentation: serviceDocs,
  });
  const resourceMetadata = buildProtectedResourceMetadata({
    resource: mcpResource,
    authorizationServers: [issuer],
    scopesSupported: auth.settings.supportedScopes,
    serviceDocumentation: serviceDocs,
  });

  // RFC 9728 discovery. The path-suffixed variants are what MCP clients look
  // for when the MCP URL has a path component.
  app.get("/.well-known/oauth-protected-resource", async () => resourceMetadata);
  app.get("/.well-known/oauth-protected-resource/mcp", async () => resourceMetadata);
  app.get("/.well-known/oauth-authorization-server", async () => serverMetadata);
  app.get("/.well-known/oauth-authorization-server/mcp", async () => serverMetadata);

  // RFC 7591 dynamic client registration (ChatGPT registers itself here).
  app.post("/register", { config: { rateLimit: { max: config.RATE_LIMIT_AUTH_PER_MINUTE, timeWindow: "1 minute" } } }, async (request, reply) => {
    try {
      const input = parseOrThrow(dynamicRegistrationSchema, request.body);
      const client = await auth.registerClient({
        name: input.client_name,
        redirectUris: input.redirect_uris,
        ...(input.grant_types !== undefined ? { grantTypes: input.grant_types } : {}),
        ...(input.token_endpoint_auth_method !== undefined
          ? { tokenEndpointAuthMethod: input.token_endpoint_auth_method }
          : {}),
        ...(input.scope !== undefined ? { scope: input.scope } : {}),
      });
      reply.code(201);
      return {
        client_id: client.clientId,
        ...(client.clientSecret !== undefined ? { client_secret: client.clientSecret } : {}),
        client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name: client.name,
        redirect_uris: client.redirectUris,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: client.isPublic ? "none" : "client_secret_post",
        ...(input.scope !== undefined ? { scope: input.scope } : {}),
      };
    } catch (error) {
      return oauthError(reply, error);
    }
  });

  // Authorization endpoint: renders the login/consent form (GET) and handles
  // the credentials + consent submission (POST).
  app.get("/authorize", { config: { rateLimit: { max: config.RATE_LIMIT_AUTH_PER_MINUTE, timeWindow: "1 minute" } } }, async (request, reply) => {
    const query = request.query as Record<string, string>;
    const check = authorizeQuerySchema.safeParse(query);
    if (!check.success) {
      reply.code(400).type("text/html").send(
        renderErrorPage(
          "Invalid authorization request",
          check.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
        ),
      );
      return;
    }
    const params = check.data;
    let client;
    try {
      client = await auth.requireClient(params.client_id);
      await auth.assertRedirectUri(client, params.redirect_uri);
    } catch (error) {
      const message = SkillDockError.is(error) ? error.message : "Unknown client";
      reply.code(400).type("text/html").send(renderErrorPage("Invalid client", message));
      return;
    }
    let loggedInAs: string | null = null;
    const sessionCookie = request.cookies[SESSION_COOKIE];
    if (sessionCookie) {
      try {
        const userId = await auth.verifySessionCookie(sessionCookie);
        const user = await auth.requireUserById(userId);
        loggedInAs = user.email;
      } catch {
        // Expired/invalid cookie: fall through to the login form.
      }
    }
    const hiddenFields = [
      { name: "response_type", value: "code" },
      { name: "client_id", value: params.client_id },
      { name: "redirect_uri", value: params.redirect_uri },
      { name: "scope", value: params.scope ?? "" },
      { name: "state", value: params.state ?? "" },
      { name: "code_challenge", value: params.code_challenge },
      { name: "code_challenge_method", value: "S256" },
      { name: "resource", value: params.resource ?? "" },
    ];
    reply.type("text/html").send(
      renderAuthorizePage({
        clientName: client.name,
        scopes: params.scope ?? "skills",
        hiddenFields,
        loggedInAs,
      }),
    );
  });

  app.post(
    "/authorize",
    {
      config: { rateLimit: { max: config.RATE_LIMIT_AUTH_PER_MINUTE, timeWindow: "1 minute" } },
      bodyLimit: 64 * 1024,
    },
    async (request, reply) => {
      const body = request.body as Record<string, string>;
      const check = authorizeQuerySchema.safeParse(body);
      if (!check.success) {
        reply.code(400).type("text/html").send(
          renderErrorPage(
            "Invalid authorization request",
            check.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
          ),
        );
        return;
      }
      const params = check.data;
      const email = typeof body.email === "string" ? body.email.trim() : "";
      const password = typeof body.password === "string" ? body.password : "";
      if (email.length === 0 || password.length === 0) {
        return renderAuthorizeFailure(reply, params, "Enter your email and password to continue.");
      }
      let user;
      try {
        user = await auth.authenticateUser(email, password);
      } catch (error) {
        const message = SkillDockError.is(error) ? "Invalid email or password." : "Sign-in failed.";
        return renderAuthorizeFailure(reply, params, message);
      }
      try {
        const code = await auth.createAuthorizationCode({
          clientId: params.client_id,
          userId: user.id,
          redirectUri: params.redirect_uri,
          scope: params.scope ?? auth.settings.defaultScope,
          codeChallenge: params.code_challenge,
          resource: params.resource ?? null,
        });
        // Issue the session cookie so subsequent authorizations skip login.
        const sessionCookieValue = await auth.issueSessionCookie(user.id);
        const target = new URL(params.redirect_uri);
        target.searchParams.set("code", code);
        if (params.state) {
          target.searchParams.set("state", params.state);
        }
        if (params.resource) {
          target.searchParams.set("resource", params.resource);
        }
        void reply.setCookie(SESSION_COOKIE, sessionCookieValue, {
          httpOnly: true,
          sameSite: "lax",
          secure: issuer.startsWith("https://"),
          path: "/",
          maxAge: auth.settings.sessionCookieTtlSeconds,
        });
        reply.redirect(target.toString(), 302);
        return reply;
      } catch (error) {
        const message = SkillDockError.is(error)
          ? error.message
          : "Could not create the authorization code.";
        return renderAuthorizeFailure(reply, params, message);
      }
    },
  );

  function renderAuthorizeFailure(
    reply: FastifyReply,
    params: unknown,
    message: string,
  ): void {
    const p = params as {
      client_id?: string;
      redirect_uri?: string;
      scope?: string;
      state?: string;
      code_challenge?: string;
      resource?: string;
    };
    void reply.code(401).type("text/html").send(
      renderAuthorizePage({
        clientName: p.client_id ?? "the client",
        scopes: p.scope ?? "skills",
        hiddenFields: [
          { name: "response_type", value: "code" },
          { name: "client_id", value: p.client_id ?? "" },
          { name: "redirect_uri", value: p.redirect_uri ?? "" },
          { name: "scope", value: p.scope ?? "" },
          { name: "state", value: p.state ?? "" },
          { name: "code_challenge", value: p.code_challenge ?? "" },
          { name: "code_challenge_method", value: "S256" },
          { name: "resource", value: p.resource ?? "" },
        ],
        error: message,
      }),
    );
  }

  // Token endpoint (application/x-www-form-urlencoded per RFC 6749).
  app.post(
    "/token",
    { config: { rateLimit: { max: config.RATE_LIMIT_AUTH_PER_MINUTE, timeWindow: "1 minute" } } },
    async (request, reply) => {
      try {
        const input = parseOrThrow(tokenRequestSchema, request.body);
        if (input.grant_type === "authorization_code") {
          if (!input.code || !input.code_verifier) {
            return oauthError(reply, new SkillDockError("INVALID_INPUT", "authorization_code grant requires code and code_verifier"));
          }
          const clientId = input.client_id;
          if (!clientId) {
            return oauthError(reply, new SkillDockError("INVALID_INPUT", "client_id is required"));
          }
          const client = await auth.requireClient(clientId);
          if (!client.isPublic && input.client_secret) {
            const { hashToken, constantTimeEqual } = await import("@skilldock/security");
            if (!client.clientSecretHash || !constantTimeEqual(hashToken(input.client_secret), client.clientSecretHash)) {
              reply.code(401).header("WWW-Authenticate", "Basic realm=\"skilldock\"");
              return { error: "invalid_client", error_description: "Client authentication failed" };
            }
          }
          const tokens = await auth.exchangeAuthorizationCode({
            code: input.code,
            clientId,
            redirectUri: input.redirect_uri ?? "",
            codeVerifier: input.code_verifier,
            ...(input.resource !== undefined ? { resource: input.resource } : {}),
          });
          return {
            access_token: tokens.access_token,
            token_type: "Bearer",
            expires_in: tokens.expires_in,
            refresh_token: tokens.refresh_token,
            scope: tokens.scope,
          };
        }
        // refresh_token grant
        if (!input.refresh_token) {
          return oauthError(reply, new SkillDockError("INVALID_INPUT", "refresh_token grant requires refresh_token"));
        }
        const tokens = await auth.refresh({
          refreshToken: input.refresh_token,
          ...(input.client_id !== undefined ? { clientId: input.client_id } : {}),
        });
        return {
          access_token: tokens.access_token,
          token_type: "Bearer",
          expires_in: tokens.expires_in,
          refresh_token: tokens.refresh_token,
          scope: tokens.scope,
        };
      } catch (error) {
        return oauthError(reply, error);
      }
    },
  );

  function oauthError(reply: FastifyReply, error: unknown) {
    const e = SkillDockError.is(error) ? error : new SkillDockError("INTERNAL", "Unexpected error", { cause: error });
    const invalidGrant = e.message.startsWith("invalid_grant");
    const status = e.code === "UNAUTHORIZED" ? 401 : e.status;
    void reply.code(invalidGrant ? 400 : status);
    return {
      error:
        e.code === "UNAUTHORIZED"
          ? "invalid_client"
          : invalidGrant
            ? "invalid_grant"
            : e.code === "INVALID_INPUT"
              ? "invalid_request"
              : e.code === "FORBIDDEN"
                ? "access_denied"
                : "server_error",
      error_description: e.message,
    };
  }
}

