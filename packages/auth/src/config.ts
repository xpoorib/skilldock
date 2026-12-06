/**
 * AuthService configuration. All secrets come from the environment of the
 * hosting app; sensible production defaults are chosen here.
 */
import type { AuthStore } from "@skilldock/security";

export interface AuthServiceConfig {
  store: AuthStore;
  /** HS256 secret for access tokens and session cookies (>= 32 chars). */
  jwtSecret: string;
  /** Issuer URL, e.g. https://skilldock.example.com */
  issuer: string;
  /** Audience for access tokens; the MCP endpoint identifier by default. */
  audience?: string;
  accessTokenTtlSeconds?: number;
  refreshTokenTtlSeconds?: number;
  authorizationCodeTtlSeconds?: number;
  sessionCookieTtlSeconds?: number;
  bcryptRounds?: number;
  supportedScopes?: string[];
  defaultScope?: string;
}

export interface ResolvedAuthConfig {
  store: AuthStore;
  jwtSecret: string;
  issuer: string;
  audience: string;
  accessTokenTtlSeconds: number;
  refreshTokenTtlSeconds: number;
  authorizationCodeTtlSeconds: number;
  sessionCookieTtlSeconds: number;
  bcryptRounds: number;
  supportedScopes: string[];
  defaultScope: string;
}

export const DEFAULT_SCOPES = ["skills", "profile"];

export function resolveAuthConfig(config: AuthServiceConfig): ResolvedAuthConfig {
  if (!config.jwtSecret || config.jwtSecret.length < 32) {
    throw new Error(
      "AUTH_JWT_SECRET must be at least 32 characters (generate with: openssl rand -base64 48)",
    );
  }
  return {
    store: config.store,
    jwtSecret: config.jwtSecret,
    issuer: config.issuer.replace(/\/$/, ""),
    audience: config.audience ?? `${config.issuer.replace(/\/$/, "")}/mcp`,
    accessTokenTtlSeconds: config.accessTokenTtlSeconds ?? 15 * 60,
    refreshTokenTtlSeconds: config.refreshTokenTtlSeconds ?? 30 * 24 * 60 * 60,
    authorizationCodeTtlSeconds: config.authorizationCodeTtlSeconds ?? 10 * 60,
    sessionCookieTtlSeconds: config.sessionCookieTtlSeconds ?? 7 * 24 * 60 * 60,
    bcryptRounds: config.bcryptRounds ?? 12,
    supportedScopes: config.supportedScopes ?? DEFAULT_SCOPES,
    defaultScope: config.defaultScope ?? "skills",
  };
}
