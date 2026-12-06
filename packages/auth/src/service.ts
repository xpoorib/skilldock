/**
 * SkillDock OAuth 2.1 authorization service.
 *
 * Implements the authorization code + PKCE (S256) flow, refresh token
 * rotation with family revocation on reuse, personal access tokens for
 * custom MCP clients, and password login for the authorize HTML page.
 *
 * Identity rule: tool handlers and API routes never accept a user id from
 * the client — the user is always derived from a verified bearer token.
 */
import bcrypt from "bcryptjs";
import {
  SkillDockError,
  conflict,
  forbidden,
  generateOpaqueToken,
  generatePersonalAccessToken,
  hashToken,
  invalidInput,
  notFound,
  unauthorized,
  verifyAccessToken,
  verifyPkce,
  issueAccessToken,
  issueSessionCookie,
  verifySessionCookie,
  type AuthInfo,
  type AuthStore,
  type OAuthClientRecord,
  type UserRecord,
} from "@skilldock/security";
import { resolveAuthConfig, type AuthServiceConfig, type ResolvedAuthConfig } from "./config.js";
import { tokenRequestSchema } from "./schemas.js";

export interface TokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}

export interface RegisteredClient {
  clientId: string;
  clientSecret?: string;
  name: string;
  redirectUris: string[];
  isPublic: boolean;
}

export interface PersonalAccessTokenCreated {
  token: string;
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
}

export interface CreateCodeInput {
  clientId: string;
  userId: string;
  redirectUri: string;
  scope: string;
  codeChallenge: string;
  resource: string | null;
}

function scopeDifference(requested: string, supported: string[]): string[] {
  return requested.split(/\s+/).filter((s) => s.length > 0 && !supported.includes(s));
}

/** Synthetic OAuth client used for password logins via the REST API. */
export const INTERNAL_CLIENT_ID = "skilldock-local";

function normalizeScope(requested: string | undefined, config: ResolvedAuthConfig): string {
  if (!requested || requested.trim().length === 0) {
    return config.defaultScope;
  }
  const scopes = requested.trim().split(/\s+/).filter((s) => s.length > 0);
  if (scopes.length === 0) return config.defaultScope;
  const unknown = scopeDifference(scopes.join(" "), config.supportedScopes);
  if (unknown.length > 0) {
    throw invalidInput(`Unsupported scope(s): ${unknown.join(", ")}`);
  }
  return scopes.join(" ");
}

export class AuthService {
  private readonly config: ResolvedAuthConfig;

  constructor(config: AuthServiceConfig) {
    this.config = resolveAuthConfig(config);
  }

  /** Read-only view of the resolved config for the HTTP layer. */
  get settings(): ResolvedAuthConfig {
    return this.config;
  }

  // -------------------------------------------------------------------------
  // Accounts
  // -------------------------------------------------------------------------

  async registerUser(input: {
    email: string;
    password: string;
    displayName?: string | null;
  }): Promise<UserRecord> {
    const existing = await this.config.store.users.findByEmail(input.email);
    if (existing) {
      throw conflict("An account with this email already exists");
    }
    const passwordHash = await bcrypt.hash(input.password, this.config.bcryptRounds);
    return this.config.store.users.create({
      email: input.email,
      passwordHash,
      displayName: input.displayName ?? null,
    });
  }

  async authenticateUser(email: string, password: string): Promise<UserRecord> {
    const user = await this.config.store.users.findByEmail(email);
    if (!user) {
      // Uniform error + dummy compare to avoid user enumeration timing.
      await bcrypt.compare(password, "$2a$12$C6UzMDM.H6dfI/f/IKcEeO1BF5a1nBEtAGw26Qcqkg6nBQNTPJWS2");
      throw unauthorized("Invalid email or password");
    }
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) {
      throw unauthorized("Invalid email or password");
    }
    await this.config.store.users.touchLogin(user.id);
    return user;
  }

  /**
   * Ensures the synthetic internal client used by password logins exists.
   * Called at app startup (idempotent).
   */
  async ensureInternalClient(): Promise<void> {
    const existing = await this.config.store.clients.findById(INTERNAL_CLIENT_ID);
    if (!existing) {
      await this.config.store.clients.create({
        clientId: INTERNAL_CLIENT_ID,
        clientSecretHash: null,
        name: "SkillDock (local clients)",
        redirectUris: [],
        grantTypes: ["refresh_token"],
        scope: this.config.supportedScopes.join(" "),
        isPublic: true,
      });
    }
  }

  /** Password login for the REST API: issues a full token pair. */
  async login(email: string, password: string): Promise<{ user: UserRecord; tokens: TokenResponse }> {
    const user = await this.authenticateUser(email, password);
    const family = await this.config.store.families.create({
      userId: user.id,
      clientId: INTERNAL_CLIENT_ID,
    });
    const tokens = await this.issueTokenPair({
      userId: user.id,
      clientId: INTERNAL_CLIENT_ID,
      scope: this.config.defaultScope,
      familyId: family.id,
    });
    return { user, tokens };
  }

  // -------------------------------------------------------------------------
  // OAuth 2.1 authorization code flow
  // -------------------------------------------------------------------------

  async requireClient(clientId: string): Promise<OAuthClientRecord> {
    const client = await this.config.store.clients.findById(clientId);
    if (!client) {
      throw unauthorized("Unknown OAuth client");
    }
    return client;
  }

  async assertRedirectUri(client: OAuthClientRecord, redirectUri: string): Promise<void> {
    if (!client.redirectUris.includes(redirectUri)) {
      throw invalidInput("redirect_uri is not registered for this client");
    }
  }

  async createAuthorizationCode(input: CreateCodeInput): Promise<string> {
    const client = await this.requireClient(input.clientId);
    await this.assertRedirectUri(client, input.redirectUri);
    if (!client.grantTypes.includes("authorization_code")) {
      throw forbidden("Client is not allowed to use the authorization_code grant");
    }
    const scope = normalizeScope(input.scope, this.config);
    const clientScopes = (client.scope ?? "").split(/\s+/).filter(Boolean);
    if (clientScopes.length > 0) {
      const unknown = scopeDifference(scope, clientScopes);
      if (unknown.length > 0) {
        throw forbidden(`Client is not permitted scope(s): ${unknown.join(", ")}`);
      }
    }
    const code = generateOpaqueToken();
    await this.config.store.codes.create({
      codeHash: hashToken(code),
      clientId: input.clientId,
      userId: input.userId,
      redirectUri: input.redirectUri,
      scope,
      codeChallenge: input.codeChallenge,
      challengeMethod: "S256",
      resource: input.resource,
      expiresAt: new Date(Date.now() + this.config.authorizationCodeTtlSeconds * 1000),
    });
    return code;
  }

  private async issueTokenPair(options: {
    userId: string;
    clientId: string;
    scope: string;
    familyId: string;
  }): Promise<TokenResponse> {
    const { userId, clientId, scope, familyId } = options;
    const accessToken = await issueAccessToken({
      secret: this.config.jwtSecret,
      issuer: this.config.issuer,
      audience: this.config.audience,
      ttlSeconds: this.config.accessTokenTtlSeconds,
      userId,
      clientId,
      scope,
    });
    const refreshToken = generateOpaqueToken();
    await this.config.store.refreshTokens.create({
      familyId,
      tokenHash: hashToken(refreshToken),
      userId,
      clientId,
      scope,
      expiresAt: new Date(Date.now() + this.config.refreshTokenTtlSeconds * 1000),
    });
    return {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: this.config.accessTokenTtlSeconds,
      refresh_token: refreshToken,
      scope,
    };
  }

  /**
   * Exchanges an authorization code for tokens (PKCE S256 enforced).
   * Follows RFC 6749 §4.1.3 including exact redirect_uri matching and
   * RFC 8707 resource validation.
   */
  async exchangeAuthorizationCode(input: {
    code: string;
    clientId: string;
    redirectUri: string;
    codeVerifier: string;
    resource?: string;
  }): Promise<TokenResponse> {
    const codeHash = hashToken(input.code);
    const record = await this.config.store.codes.findByHash(codeHash);
    if (!record) {
      throw invalidInput("invalid_grant: unknown authorization code");
    }
    if (record.consumedAt) {
      throw invalidInput("invalid_grant: authorization code already used");
    }
    if (record.expiresAt.getTime() < Date.now()) {
      throw invalidInput("invalid_grant: authorization code expired");
    }
    if (record.clientId !== input.clientId) {
      throw invalidInput("invalid_grant: code was issued to a different client");
    }
    if (record.redirectUri !== input.redirectUri) {
      throw invalidInput("invalid_grant: redirect_uri mismatch");
    }
    if (
      input.resource !== undefined &&
      record.resource !== null &&
      input.resource !== record.resource
    ) {
      throw invalidInput("invalid_grant: resource indicator mismatch");
    }
    if (!verifyPkce(input.codeVerifier, record.codeChallenge)) {
      throw invalidInput("invalid_grant: PKCE verification failed");
    }
    // Atomic consume — a second exchange of the same code always fails.
    const consumed = await this.config.store.codes.consume(codeHash);
    if (!consumed) {
      throw invalidInput("invalid_grant: authorization code already used");
    }
    const family = await this.config.store.families.create({
      userId: record.userId,
      clientId: record.clientId,
    });
    return this.issueTokenPair({
      userId: record.userId,
      clientId: record.clientId,
      scope: record.scope,
      familyId: family.id,
    });
  }

  /**
   * Refresh grant with rotation: the presented token is consumed and a new
   * pair is issued from the same family. Presenting a *consumed* token is
   * treated as theft and revokes the entire family.
   */
  async refresh(input: { refreshToken: string; clientId?: string }): Promise<TokenResponse> {
    const tokenHash = hashToken(input.refreshToken);
    const record = await this.config.store.refreshTokens.findByHash(tokenHash);
    if (!record) {
      throw invalidInput("invalid_grant: unknown refresh token");
    }
    if (input.clientId !== undefined && input.clientId !== record.clientId) {
      throw invalidInput("invalid_grant: refresh token was issued to a different client");
    }
    const family = await this.config.store.families.findById(record.familyId);
    if (!family || family.revokedAt) {
      throw invalidInput("invalid_grant: refresh token family revoked");
    }
    if (record.consumedAt) {
      // Reuse of a rotated token: revoke everything in the family.
      await this.config.store.refreshTokens.revokeFamily(record.familyId);
      throw forbidden("Refresh token reuse detected; the token family has been revoked");
    }
    if (record.expiresAt.getTime() < Date.now()) {
      throw invalidInput("invalid_grant: refresh token expired");
    }
    const consumed = await this.config.store.refreshTokens.consume(record.id);
    if (!consumed) {
      // Concurrent double-spend: revoke the family defensively.
      await this.config.store.refreshTokens.revokeFamily(record.familyId);
      throw forbidden("Refresh token reuse detected; the token family has been revoked");
    }
    return this.issueTokenPair({
      userId: record.userId,
      clientId: record.clientId,
      scope: record.scope,
      familyId: record.familyId,
    });
  }

  // -------------------------------------------------------------------------
  // Client registration (RFC 7591)
  // -------------------------------------------------------------------------

  async registerClient(input: {
    name: string;
    redirectUris: string[];
    grantTypes?: string[];
    tokenEndpointAuthMethod?: "none" | "client_secret_post";
    scope?: string;
  }): Promise<RegisteredClient> {
    const grantTypes = input.grantTypes ?? ["authorization_code", "refresh_token"];
    const isPublic = input.tokenEndpointAuthMethod !== "client_secret_post";
    let clientId = `skd-${generateOpaqueToken().slice(0, 24)}`;
    let clientSecret: string | undefined;
    const clientSecretHash = isPublic ? null : (() => {
      clientSecret = generateOpaqueToken();
      return hashToken(clientSecret);
    })();
    // Extremely unlikely, but client ids are unique keys: retry once.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await this.config.store.clients.create({
          clientId,
          clientSecretHash,
          name: input.name,
          redirectUris: input.redirectUris,
          grantTypes,
          scope: input.scope ?? null,
          isPublic,
        });
        break;
      } catch (error) {
        if (attempt === 0) {
          clientId = `skd-${generateOpaqueToken().slice(0, 24)}`;
          continue;
        }
        throw error;
      }
    }
    const created: RegisteredClient = {
      clientId,
      name: input.name,
      redirectUris: input.redirectUris,
      isPublic,
    };
    if (clientSecret !== undefined) {
      created.clientSecret = clientSecret;
    }
    return created;
  }

  // -------------------------------------------------------------------------
  // Personal access tokens
  // -------------------------------------------------------------------------

  async issuePersonalAccessToken(input: {
    userId: string;
    name: string;
    scopes?: string[];
  }): Promise<PersonalAccessTokenCreated> {
    let scopes = input.scopes ?? [this.config.defaultScope];
    if (scopes.length === 0) scopes = [this.config.defaultScope];
    const unknown = scopeDifference(scopes.join(" "), this.config.supportedScopes);
    if (unknown.length > 0) {
      throw invalidInput(`Unsupported scope(s): ${unknown.join(", ")}`);
    }
    const token = generatePersonalAccessToken();
    const record = await this.config.store.patTokens.create({
      userId: input.userId,
      name: input.name,
      tokenHash: hashToken(token),
      prefix: token.slice(0, 10),
      scopes,
    });
    return {
      token,
      id: record.id,
      name: record.name,
      prefix: record.prefix,
      scopes: record.scopes,
    };
  }

  async listPersonalAccessTokens(userId: string) {
    return this.config.store.patTokens.listByUser(userId);
  }

  async revokePersonalAccessToken(userId: string, tokenId: string): Promise<boolean> {
    return this.config.store.patTokens.revoke(tokenId, userId);
  }

  // -------------------------------------------------------------------------
  // Token verification — the single identity choke point
  // -------------------------------------------------------------------------

  /** Verifies a bearer token (JWT access token or skd_ personal token). */
  async verifyAccessToken(token: string): Promise<AuthInfo> {
    if (typeof token !== "string" || token.length === 0) {
      throw unauthorized("Missing bearer token");
    }
    if (token.startsWith("skd_")) {
      const record = await this.config.store.patTokens.findByHash(hashToken(token));
      if (!record || record.revokedAt) {
        throw unauthorized("Invalid personal access token");
      }
      // Best effort: update last usage for visibility.
      void this.config.store.patTokens.touch(record.id).catch(() => undefined);
      return {
        userId: record.userId,
        clientId: null,
        scopes: record.scopes,
        tokenId: record.id,
        method: "pat",
      };
    }
    const claims = await verifyAccessToken(
      this.config.jwtSecret,
      this.config.issuer,
      this.config.audience,
      token,
    );
    return {
      userId: claims.sub,
      clientId: claims.cid,
      scopes: claims.scope.split(/\s+/).filter(Boolean),
      tokenId: claims.jti,
      method: "oauth",
    };
  }

  // -------------------------------------------------------------------------
  // Authorize-page session cookie
  // -------------------------------------------------------------------------

  async issueSessionCookie(userId: string): Promise<string> {
    return issueSessionCookie({
      secret: this.config.jwtSecret,
      issuer: this.config.issuer,
      audience: `${this.config.issuer}/authorize`,
      ttlSeconds: this.config.sessionCookieTtlSeconds,
      userId,
    });
  }

  async verifySessionCookie(cookieValue: string): Promise<string> {
    return verifySessionCookie(
      this.config.jwtSecret,
      this.config.issuer,
      `${this.config.issuer}/authorize`,
      cookieValue,
    );
  }

  async requireUserById(userId: string): Promise<UserRecord> {
    const user = await this.config.store.users.findById(userId);
    if (!user) {
      throw notFound("User not found");
    }
    return user;
  }
}

export { tokenRequestSchema };
export { SkillDockError };
