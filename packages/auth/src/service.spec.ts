/**
 * AuthService unit tests against an in-memory AuthStore. The Prisma-backed
 * store and the full HTTP surface are covered by the integration suite.
 */
import { describe, expect, it, beforeEach } from "vitest";
import { AuthService } from "./service.js";
import type { AuthStore } from "@skilldock/security";
import { generateOpaqueToken, hashToken, pkceS256Challenge } from "@skilldock/security";

function inMemoryStore(): AuthStore {
  const users = new Map<string, { id: string; email: string; passwordHash: string; displayName: string | null; createdAt: Date; updatedAt: Date; lastLoginAt: Date | null }>();
  const clients = new Map<string, unknown>();
  const codes = new Map<string, { id: string; codeHash: string; clientId: string; userId: string; redirectUri: string; scope: string; codeChallenge: string; challengeMethod: string; resource: string | null; expiresAt: Date; consumedAt: Date | null }>();
  const families = new Map<string, { id: string; userId: string; clientId: string; revokedAt: Date | null; createdAt: Date }>();
  const refreshTokens = new Map<string, { id: string; familyId: string; tokenHash: string; userId: string; clientId: string; scope: string; kind: string; expiresAt: Date; consumedAt: Date | null }>();
  const patTokens = new Map<string, { id: string; userId: string; name: string; tokenHash: string; prefix: string; scopes: string[]; createdAt: Date; lastUsedAt: Date | null; revokedAt: Date | null }>();
  let counter = 0;
  const nextId = () => `id-${++counter}`;

  return {
    users: {
      async create(input) {
        const record = { id: nextId(), ...input, createdAt: new Date(), updatedAt: new Date(), lastLoginAt: null };
        users.set(record.id, record);
        return record;
      },
      async findByEmail(email) {
        return [...users.values()].find((u) => u.email === email) ?? null;
      },
      async findById(id) {
        return users.get(id) ?? null;
      },
      async touchLogin(id) {
        const user = users.get(id);
        if (user) user.lastLoginAt = new Date();
      },
    },
    clients: {
      async create(input) {
        const record = { ...input, createdAt: new Date(), updatedAt: new Date() };
        clients.set(input.clientId, record);
        return record as never;
      },
      async findById(clientId) {
        return (clients.get(clientId) as never) ?? null;
      },
    },
    codes: {
      async create(input) {
        const record = { id: nextId(), ...input, consumedAt: null };
        codes.set(input.codeHash, record);
        return record;
      },
      async findByHash(codeHash) {
        return codes.get(codeHash) ?? null;
      },
      async consume(codeHash) {
        const record = codes.get(codeHash);
        if (!record || record.consumedAt) return false;
        record.consumedAt = new Date();
        return true;
      },
    },
    families: {
      async create(input) {
        const record = { id: nextId(), ...input, revokedAt: null, createdAt: new Date() };
        families.set(record.id, record);
        return record;
      },
      async findById(id) {
        return families.get(id) ?? null;
      },
      async revoke(id) {
        const record = families.get(id);
        if (record) record.revokedAt = new Date();
      },
    },
    refreshTokens: {
      async create(input) {
        const record = { id: nextId(), ...input, kind: "refresh", consumedAt: null };
        refreshTokens.set(input.tokenHash, record);
        return record;
      },
      async findByHash(tokenHash) {
        return refreshTokens.get(tokenHash) ?? null;
      },
      async consume(id) {
        const record = [...refreshTokens.values()].find((t) => t.id === id);
        if (!record || record.consumedAt) return false;
        record.consumedAt = new Date();
        return true;
      },
      async revokeFamily(familyId) {
        const family = families.get(familyId);
        if (family) family.revokedAt = new Date();
      },
    },
    patTokens: {
      async create(input) {
        const record = { id: nextId(), ...input, createdAt: new Date(), lastUsedAt: null, revokedAt: null };
        patTokens.set(input.tokenHash, record);
        return record;
      },
      async findByHash(tokenHash) {
        return patTokens.get(tokenHash) ?? null;
      },
      async listByUser(userId) {
        return [...patTokens.values()].filter((t) => t.userId === userId);
      },
      async revoke(id, userId) {
        const record = [...patTokens.values()].find((t) => t.id === id && t.userId === userId);
        if (!record || record.revokedAt) return false;
        record.revokedAt = new Date();
        return true;
      },
      async touch(id) {
        const record = [...patTokens.values()].find((t) => t.id === id);
        if (record) record.lastUsedAt = new Date();
      },
    },
  };
}

const SECRET = "auth-service-unit-test-secret-0123456789abcdef";
const ISSUER = "https://skilldock.test";

let service: AuthService;
let store: AuthStore;

beforeEach(() => {
  store = inMemoryStore();
  service = new AuthService({
    store,
    jwtSecret: SECRET,
    issuer: ISSUER,
    accessTokenTtlSeconds: 60,
    bcryptRounds: 4, // fast for tests
  });
});

describe("accounts", () => {
  it("registers and authenticates users", async () => {
    await service.registerUser({ email: "user@example.com", password: "correct horse battery" });
    const user = await service.authenticateUser("user@example.com", "correct horse battery");
    expect(user.email).toBe("user@example.com");
    await expect(service.registerUser({ email: "user@example.com", password: "whatever-123" })).rejects.toThrow(/already exists/);
    await expect(service.authenticateUser("user@example.com", "wrong password")).rejects.toThrow(/Invalid email or password/);
    await expect(service.authenticateUser("nobody@example.com", "correct horse battery")).rejects.toThrow(/Invalid email or password/);
  });
});

describe("authorization code flow", () => {
  async function prepare() {
    const user = await service.registerUser({ email: "u@example.com", password: "long enough password" });
    const client = await service.registerClient({
      name: "ChatGPT",
      redirectUris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
    });
    const verifier = generateOpaqueToken();
    const challenge = pkceS256Challenge(verifier);
    return { user, client, verifier, challenge };
  }

  it("issues and exchanges codes with PKCE", async () => {
    const { user, client, verifier, challenge } = await prepare();
    const code = await service.createAuthorizationCode({
      clientId: client.clientId,
      userId: user.id,
      redirectUri: client.redirectUris[0]!,
      scope: "skills",
      codeChallenge: challenge,
      resource: null,
    });
    const tokens = await service.exchangeAuthorizationCode({
      code,
      clientId: client.clientId,
      redirectUri: client.redirectUris[0]!,
      codeVerifier: verifier,
    });
    expect(tokens.token_type).toBe("Bearer");
    expect(tokens.scope).toBe("skills");
    const authInfo = await service.verifyAccessToken(tokens.access_token);
    expect(authInfo.userId).toBe(user.id);
    expect(authInfo.clientId).toBe(client.clientId);
    expect(authInfo.method).toBe("oauth");
  });

  it("rejects wrong PKCE verifiers and redirect URIs", async () => {
    const { user, client, challenge } = await prepare();
    const code = await service.createAuthorizationCode({
      clientId: client.clientId,
      userId: user.id,
      redirectUri: client.redirectUris[0]!,
      scope: "skills",
      codeChallenge: challenge,
      resource: null,
    });
    await expect(
      service.exchangeAuthorizationCode({
        code,
        clientId: client.clientId,
        redirectUri: client.redirectUris[0]!,
        codeVerifier: generateOpaqueToken(),
      }),
    ).rejects.toThrow(/PKCE/);
    await expect(
      service.createAuthorizationCode({
        clientId: client.clientId,
        userId: user.id,
        redirectUri: "https://evil.example/callback",
        scope: "skills",
        codeChallenge: challenge,
        resource: null,
      }),
    ).rejects.toThrow(/not registered/);
  });

  it("allows every code to be used only once", async () => {
    const { user, client, verifier, challenge } = await prepare();
    const code = await service.createAuthorizationCode({
      clientId: client.clientId,
      userId: user.id,
      redirectUri: client.redirectUris[0]!,
      scope: "skills",
      codeChallenge: challenge,
      resource: null,
    });
    await service.exchangeAuthorizationCode({
      code,
      clientId: client.clientId,
      redirectUri: client.redirectUris[0]!,
      codeVerifier: verifier,
    });
    await expect(
      service.exchangeAuthorizationCode({
        code,
        clientId: client.clientId,
        redirectUri: client.redirectUris[0]!,
        codeVerifier: verifier,
      }),
    ).rejects.toThrow(/already used/);
  });
});

describe("refresh rotation", () => {
  it("rotates refresh tokens and revokes families on reuse", async () => {
    const user = await service.registerUser({ email: "r@example.com", password: "long enough password" });
    const { tokens: first } = await service.login("r@example.com", "long enough password");
    const second = await service.refresh({ refreshToken: first.refresh_token });
    expect(second.refresh_token).not.toBe(first.refresh_token);

    // Reuse of the first (already consumed) refresh token revokes the family.
    await expect(service.refresh({ refreshToken: first.refresh_token })).rejects.toThrow(/reuse/i);
    await expect(service.refresh({ refreshToken: second.refresh_token })).rejects.toThrow(/revoked/);
  });

  it("verifies personal access tokens and revocation", async () => {
    const user = await service.registerUser({ email: "p@example.com", password: "long enough password" });
    const created = await service.issuePersonalAccessToken({ userId: user.id, name: "CLI" });
    const authInfo = await service.verifyAccessToken(created.token);
    expect(authInfo.method).toBe("pat");
    expect(authInfo.userId).toBe(user.id);
    expect(await service.revokePersonalAccessToken(user.id, created.id)).toBe(true);
    await expect(service.verifyAccessToken(created.token)).rejects.toThrow(/personal access token/i);
    // Tokens cannot be revoked by another user.
    const created2 = await service.issuePersonalAccessToken({ userId: user.id, name: "CLI 2" });
    await expect(service.revokePersonalAccessToken("other-user", created2.id)).resolves.toBe(false);
    void store;
  });

  it("rejects tokens with unsupported scopes", async () => {
    await service.registerUser({ email: "s@example.com", password: "long enough password" });
    await expect(
      service.issuePersonalAccessToken({ userId: "x", name: "n", scopes: ["admin:root"] }),
    ).rejects.toThrow(/Unsupported scope/);
  });
});
