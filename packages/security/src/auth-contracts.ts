/**
 * Persistence contracts for the auth domain.
 *
 * These interfaces are declared here (in the low-level security package) so
 * that @skilldock/auth can implement OAuth 2.1 logic against them and
 * @skilldock/database can provide the Prisma-backed implementation without
 * either package depending on the other.
 */
import type { SkillDockError } from "./errors.js";

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  displayName: string | null;
  createdAt: Date;
  updatedAt: Date;
  lastLoginAt: Date | null;
}

export interface OAuthClientRecord {
  clientId: string;
  clientSecretHash: string | null;
  name: string;
  redirectUris: string[];
  grantTypes: string[];
  scope: string | null;
  isPublic: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface AuthCodeRecord {
  codeHash: string;
  clientId: string;
  userId: string;
  redirectUri: string;
  scope: string;
  codeChallenge: string;
  challengeMethod: string;
  resource: string | null;
  expiresAt: Date;
  consumedAt: Date | null;
}

export interface TokenFamilyRecord {
  id: string;
  userId: string;
  clientId: string;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface RefreshTokenRecord {
  id: string;
  familyId: string;
  tokenHash: string;
  userId: string;
  clientId: string;
  scope: string;
  kind: string;
  expiresAt: Date;
  consumedAt: Date | null;
}

export interface PersonalAccessTokenRecord {
  id: string;
  userId: string;
  name: string;
  tokenHash: string;
  prefix: string;
  scopes: string[];
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

export interface AuthStore {
  users: {
    create(input: {
      email: string;
      passwordHash: string;
      displayName: string | null;
    }): Promise<UserRecord>;
    findByEmail(email: string): Promise<UserRecord | null>;
    findById(id: string): Promise<UserRecord | null>;
    touchLogin(id: string): Promise<void>;
  };
  clients: {
    create(input: {
      clientId: string;
      clientSecretHash: string | null;
      name: string;
      redirectUris: string[];
      grantTypes: string[];
      scope: string | null;
      isPublic: boolean;
    }): Promise<OAuthClientRecord>;
    findById(clientId: string): Promise<OAuthClientRecord | null>;
  };
  codes: {
    create(input: {
      codeHash: string;
      clientId: string;
      userId: string;
      redirectUri: string;
      scope: string;
      codeChallenge: string;
      challengeMethod: string;
      resource: string | null;
      expiresAt: Date;
    }): Promise<AuthCodeRecord>;
    findByHash(codeHash: string): Promise<AuthCodeRecord | null>;
    /** Atomically marks the code consumed; false when it was already used. */
    consume(codeHash: string): Promise<boolean>;
  };
  families: {
    create(input: { userId: string; clientId: string }): Promise<TokenFamilyRecord>;
    findById(id: string): Promise<TokenFamilyRecord | null>;
    revoke(id: string): Promise<void>;
  };
  refreshTokens: {
    create(input: {
      familyId: string;
      tokenHash: string;
      userId: string;
      clientId: string;
      scope: string;
      expiresAt: Date;
    }): Promise<RefreshTokenRecord>;
    findByHash(tokenHash: string): Promise<RefreshTokenRecord | null>;
    consume(id: string): Promise<boolean>;
    revokeFamily(familyId: string): Promise<void>;
  };
  patTokens: {
    create(input: {
      userId: string;
      name: string;
      tokenHash: string;
      prefix: string;
      scopes: string[];
    }): Promise<PersonalAccessTokenRecord>;
    findByHash(tokenHash: string): Promise<PersonalAccessTokenRecord | null>;
    listByUser(userId: string): Promise<PersonalAccessTokenRecord[]>;
    /** Revokes only when owned by userId; returns true when revoked. */
    revoke(id: string, userId: string): Promise<boolean>;
    touch(id: string): Promise<void>;
  };
}

/** Verified identity attached to a request by the auth layer. */
export interface AuthInfo {
  userId: string;
  clientId: string | null;
  scopes: string[];
  tokenId: string;
  method: "oauth" | "pat" | "session";
}

export type { SkillDockError };
