import { describe, expect, it } from "vitest";
import {
  generateOpaqueToken,
  generatePersonalAccessToken,
  hashToken,
  issueAccessToken,
  issueSessionCookie,
  pkceS256Challenge,
  tokenPrefix,
  verifyAccessToken,
  verifyPkce,
  verifySessionCookie,
} from "./tokens.js";

const SECRET = "unit-test-secret-that-is-long-enough-1234567890";
const ISSUER = "https://skilldock.test";
const AUDIENCE = "https://skilldock.test/mcp";

describe("access tokens", () => {
  it("round-trips claims", async () => {
    const token = await issueAccessToken({
      secret: SECRET,
      issuer: ISSUER,
      audience: AUDIENCE,
      ttlSeconds: 60,
      userId: "user-1",
      clientId: "chatgpt",
      scope: "skills profile",
    });
    const claims = await verifyAccessToken(SECRET, ISSUER, AUDIENCE, token);
    expect(claims.sub).toBe("user-1");
    expect(claims.cid).toBe("chatgpt");
    expect(claims.scope).toBe("skills profile");
    expect(claims.typ).toBe("access");
  });

  it("rejects tampered, expired and wrong-audience tokens", async () => {
    const token = await issueAccessToken({
      secret: SECRET,
      issuer: ISSUER,
      audience: AUDIENCE,
      ttlSeconds: 60,
      userId: "user-1",
      clientId: null,
      scope: "skills",
    });
    await expect(
      verifyAccessToken(SECRET, ISSUER, AUDIENCE, `${token.slice(0, -4)}AAAA`),
    ).rejects.toThrow();
    const expired = await issueAccessToken({
      secret: SECRET,
      issuer: ISSUER,
      audience: AUDIENCE,
      ttlSeconds: -10,
      userId: "user-1",
      clientId: null,
      scope: "skills",
    });
    await expect(verifyAccessToken(SECRET, ISSUER, AUDIENCE, expired)).rejects.toThrow(/expired/i);
    await expect(
      verifyAccessToken(SECRET, ISSUER, "https://other.test/mcp", token),
    ).rejects.toThrow();
  });

  it("rejects the wrong secret", async () => {
    const token = await issueAccessToken({
      secret: SECRET,
      issuer: ISSUER,
      audience: AUDIENCE,
      ttlSeconds: 60,
      userId: "user-1",
      clientId: null,
      scope: "skills",
    });
    await expect(
      verifyAccessToken(`${SECRET}x`, ISSUER, AUDIENCE, token),
    ).rejects.toThrow();
  });
});

describe("session cookies", () => {
  it("round-trips and rejects cross-purpose tokens", async () => {
    const cookieValue = await issueSessionCookie({
      secret: SECRET,
      issuer: ISSUER,
      audience: `${ISSUER}/authorize`,
      ttlSeconds: 60,
      userId: "user-9",
    });
    await expect(
      verifySessionCookie(SECRET, ISSUER, `${ISSUER}/authorize`, cookieValue),
    ).resolves.toBe("user-9");
    // An access token must not verify as a session cookie.
    const accessToken = await issueAccessToken({
      secret: SECRET,
      issuer: ISSUER,
      audience: AUDIENCE,
      ttlSeconds: 60,
      userId: "user-9",
      clientId: null,
      scope: "skills",
    });
    await expect(
      verifySessionCookie(SECRET, ISSUER, `${ISSUER}/authorize`, accessToken),
    ).rejects.toThrow();
  });
});

describe("opaque tokens and PKCE", () => {
  it("generates unique prefixed tokens", () => {
    const a = generatePersonalAccessToken();
    const b = generatePersonalAccessToken();
    expect(a.startsWith("skd_")).toBe(true);
    expect(a).not.toBe(b);
    expect(tokenPrefix(a)).toHaveLength(10);
  });

  it("hashes tokens deterministically for storage", () => {
    const token = generateOpaqueToken();
    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).toHaveLength(64);
    expect(hashToken(token)).not.toBe(token);
  });

  it("verifies PKCE S256 challenges and rejects wrong verifiers", () => {
    const verifier = "x".repeat(64);
    const challenge = pkceS256Challenge(verifier);
    expect(verifyPkce(verifier, challenge)).toBe(true);
    expect(verifyPkce(`${"x"}y`.slice(0, 64), challenge)).toBe(false);
    expect(verifyPkce("short", challenge)).toBe(false);
  });
});
