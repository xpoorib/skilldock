/**
 * Authentication integration tests over the real REST API: registration,
 * login, refresh rotation + reuse detection, PAT lifecycle, and failures.
 */
import { beforeAll, describe, expect, it } from "vitest";
import {
  authHeaders,
  createTestUser,
  getTestStack,
  type TestStack,
  type TestUser,
} from "../helpers/harness.js";

let stack: TestStack;

beforeAll(async () => {
  stack = await getTestStack();
});

describe("auth", () => {
  it("rejects unauthenticated API access", async () => {
    const response = await fetch(`${stack.apiUrl}/v1/skills`);
    expect(response.status).toBe(401);
  });

  it("rejects garbage bearer tokens", async () => {
    const response = await fetch(`${stack.apiUrl}/v1/skills`, {
      headers: authHeaders("not-a-token"),
    });
    expect(response.status).toBe(401);
  });

  it("rejects JWTs signed with the wrong secret", async () => {
    // A structurally valid JWT for a different issuer/audience must fail.
    const { SignJWT } = await import("jose");
    const evil = await new SignJWT({ typ: "access" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("victim-user")
      .setIssuer("https://evil.example")
      .setAudience(`${stack.apiMcpUrl}/mcp`)
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode("another-secret-that-is-long-enough-1234567890"));
    const response = await fetch(`${stack.apiUrl}/v1/skills`, {
      headers: authHeaders(evil),
    });
    expect(response.status).toBe(401);
  });

  it("validates registration input", async () => {
    const weak = await fetch(`${stack.apiUrl}/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "weak@test.skilldock.dev", password: "short" }),
    });
    expect(weak.status).toBe(400);
    const badEmail = await fetch(`${stack.apiUrl}/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "not-an-email", password: "long-enough-password" }),
    });
    expect(badEmail.status).toBe(400);
  });

  it("rejects duplicate accounts", async () => {
    const user = await createTestUser(stack, "dup");
    const response = await fetch(`${stack.apiUrl}/v1/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: user.email, password: "another-password-123" }),
    });
    expect(response.status).toBe(409);
  });

  it("issues refresh tokens and rotates them", async () => {
    const user = await createTestUser(stack, "rotation");
    const response = await fetch(`${stack.apiUrl}/v1/auth/refresh`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refresh_token: user.refreshToken }),
    });
    expect(response.status).toBe(200);
    const tokens = (await response.json()) as { access_token: string; refresh_token: string };
    expect(tokens.refresh_token).not.toBe(user.refreshToken);
    // The rotated-out token must now be unusable (reuse detection): the token
    // endpoint answers invalid_grant (RFC 6749) — never a new token.
    const reuse = await fetch(`${stack.apiUrl}/v1/auth/refresh`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refresh_token: user.refreshToken }),
    });
    expect(reuse.status).toBe(400);
    expect(((await reuse.json()) as { error: string }).error).toBe("INVALID_GRANT");
    // And the whole family is dead: the new refresh token no longer works
    // (invalid_grant — the family was revoked as reuse protection).
    const afterReuse = await fetch(`${stack.apiUrl}/v1/auth/refresh`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refresh_token: tokens.refresh_token }),
    });
    expect(afterReuse.status).toBe(400);
  });

  it("shows personal access tokens once and lists them redacted", async () => {
    const user = await createTestUser(stack, "pat");
    const list = (await (
      await fetch(`${stack.apiUrl}/v1/auth/tokens`, { headers: authHeaders(user.accessToken) })
    ).json()) as { tokens: Array<{ id: string; prefix: string; token?: string }> };
    expect(list.tokens).toHaveLength(1);
    expect(list.tokens[0]!.prefix).toBe(user.patToken.slice(0, 10));
    expect(list.tokens[0]!.token).toBeUndefined();
  });

  it("revokes personal access tokens", async () => {
    const user = await createTestUser(stack, "revoke");
    const list = (await (
      await fetch(`${stack.apiUrl}/v1/auth/tokens`, { headers: authHeaders(user.accessToken) })
    ).json()) as { tokens: Array<{ id: string }> };
    const tokenId = list.tokens[0]!.id;
    const revoke = await fetch(`${stack.apiUrl}/v1/auth/tokens/${tokenId}`, {
      method: "DELETE",
      headers: authHeaders(user.accessToken),
    });
    expect(revoke.status).toBe(204);
    const dead = await fetch(`${stack.apiUrl}/v1/skills`, {
      headers: authHeaders(user.patToken),
    });
    expect(dead.status).toBe(401);
  });

  it("cannot revoke another user's token", async () => {
    const owner = await createTestUser(stack, "owner");
    const attacker = await createTestUser(stack, "attacker");
    const ownerList = (await (
      await fetch(`${stack.apiUrl}/v1/auth/tokens`, { headers: authHeaders(owner.accessToken) })
    ).json()) as { tokens: Array<{ id: string }> };
    const response = await fetch(`${stack.apiUrl}/v1/auth/tokens/${ownerList.tokens[0]!.id}`, {
      method: "DELETE",
      headers: authHeaders(attacker.accessToken),
    });
    expect(response.status).toBe(404);
  });
});
