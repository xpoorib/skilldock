/**
 * Prisma-backed implementation of the AuthStore contract from
 * @skilldock/security. Tokens, codes and client secrets are only ever
 * persisted as hashes.
 */
import type {
  AuthStore,
  AuthCodeRecord,
  OAuthClientRecord,
  PersonalAccessTokenRecord,
  RefreshTokenRecord,
  TokenFamilyRecord,
  UserRecord,
} from "@skilldock/security";
import type { SkillDockPrisma } from "./client.js";

type Prisma = SkillDockPrisma;

function toUserRecord(row: {
  id: string;
  email: string;
  passwordHash: string;
  displayName: string | null;
  createdAt: Date;
  updatedAt: Date;
  lastLoginAt: Date | null;
}): UserRecord {
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.passwordHash,
    displayName: row.displayName,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastLoginAt: row.lastLoginAt,
  };
}

export class PrismaAuthStore implements AuthStore {
  constructor(private readonly prisma: Prisma) {}

  readonly users = {
    create: async (input: {
      email: string;
      passwordHash: string;
      displayName: string | null;
    }): Promise<UserRecord> => {
      const row = await this.prisma.user.create({
        data: {
          email: input.email.toLowerCase(),
          passwordHash: input.passwordHash,
          displayName: input.displayName,
        },
      });
      return toUserRecord(row);
    },
    findByEmail: async (email: string): Promise<UserRecord | null> => {
      const row = await this.prisma.user.findUnique({
        where: { email: email.toLowerCase() },
      });
      return row ? toUserRecord(row) : null;
    },
    findById: async (id: string): Promise<UserRecord | null> => {
      const row = await this.prisma.user.findUnique({ where: { id } });
      return row ? toUserRecord(row) : null;
    },
    touchLogin: async (id: string): Promise<void> => {
      await this.prisma.user.update({
        where: { id },
        data: { lastLoginAt: new Date() },
      });
    },
  };

  readonly clients = {
    create: async (input: {
      clientId: string;
      clientSecretHash: string | null;
      name: string;
      redirectUris: string[];
      grantTypes: string[];
      scope: string | null;
      isPublic: boolean;
    }): Promise<OAuthClientRecord> =>
      this.prisma.oAuthClient.create({
        data: {
          clientId: input.clientId,
          clientSecretHash: input.clientSecretHash,
          name: input.name,
          redirectUris: input.redirectUris,
          grantTypes: input.grantTypes,
          scope: input.scope,
          isPublic: input.isPublic,
        },
      }),
    findById: async (clientId: string): Promise<OAuthClientRecord | null> =>
      this.prisma.oAuthClient.findUnique({ where: { clientId } }),
  };

  readonly codes = {
    create: async (input: {
      codeHash: string;
      clientId: string;
      userId: string;
      redirectUri: string;
      scope: string;
      codeChallenge: string;
      challengeMethod: string;
      resource: string | null;
      expiresAt: Date;
    }): Promise<AuthCodeRecord> =>
      this.prisma.oAuthAuthorizationCode.create({ data: input }),
    findByHash: async (codeHash: string): Promise<AuthCodeRecord | null> =>
      this.prisma.oAuthAuthorizationCode.findUnique({ where: { codeHash } }),
    consume: async (codeHash: string): Promise<boolean> => {
      // Atomic consume: updateMany only matches rows not consumed yet.
      const result = await this.prisma.oAuthAuthorizationCode.updateMany({
        where: { codeHash, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      return result.count === 1;
    },
  };

  readonly families = {
    create: async (input: {
      userId: string;
      clientId: string;
    }): Promise<TokenFamilyRecord> => this.prisma.oAuthTokenFamily.create({ data: input }),
    findById: async (id: string): Promise<TokenFamilyRecord | null> =>
      this.prisma.oAuthTokenFamily.findUnique({ where: { id } }),
    revoke: async (id: string): Promise<void> => {
      await this.prisma.oAuthTokenFamily.updateMany({
        where: { id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    },
  };

  readonly refreshTokens = {
    create: async (input: {
      familyId: string;
      tokenHash: string;
      userId: string;
      clientId: string;
      scope: string;
      expiresAt: Date;
    }): Promise<RefreshTokenRecord> => this.prisma.oAuthToken.create({ data: input }),
    findByHash: async (tokenHash: string): Promise<RefreshTokenRecord | null> =>
      this.prisma.oAuthToken.findUnique({ where: { tokenHash } }),
    consume: async (id: string): Promise<boolean> => {
      const result = await this.prisma.oAuthToken.updateMany({
        where: { id, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      return result.count === 1;
    },
    revokeFamily: async (familyId: string): Promise<void> => {
      await this.prisma.oAuthTokenFamily.updateMany({
        where: { id: familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    },
  };

  readonly patTokens = {
    create: async (input: {
      userId: string;
      name: string;
      tokenHash: string;
      prefix: string;
      scopes: string[];
    }): Promise<PersonalAccessTokenRecord> =>
      this.prisma.personalAccessToken.create({ data: input }),
    findByHash: async (tokenHash: string): Promise<PersonalAccessTokenRecord | null> =>
      this.prisma.personalAccessToken.findUnique({ where: { tokenHash } }),
    listByUser: async (userId: string): Promise<PersonalAccessTokenRecord[]> =>
      this.prisma.personalAccessToken.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
      }),
    revoke: async (id: string, userId: string): Promise<boolean> => {
      const result = await this.prisma.personalAccessToken.updateMany({
        where: { id, userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return result.count === 1;
    },
    touch: async (id: string): Promise<void> => {
      await this.prisma.personalAccessToken.update({
        where: { id },
        data: { lastUsedAt: new Date() },
      });
    },
  };
}
