/**
 * Token cryptography: OAuth access tokens (JWT), personal access tokens
 * (opaque, hashed at rest), PKCE (S256) and session cookies for the
 * authorize flow. Persistence lives behind the AuthStore contract in
 * auth-contracts.ts and is implemented by @skilldock/database.
 */
import { SignJWT, jwtVerify } from "jose";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { SkillDockError, unauthorized } from "./errors.js";
import { sha256Hex } from "./hash.js";

export const ACCESS_TOKEN_PREFIX = "";
export const PAT_PREFIX = "skd_";

export interface AccessClaims {
  sub: string;
  cid: string | null;
  scope: string;
  jti: string;
  typ: "access";
}

export interface IssueAccessOptions {
  secret: string;
  issuer: string;
  audience: string;
  ttlSeconds: number;
  userId: string;
  clientId: string | null;
  scope: string;
}

function requireSecret(secret: string, purpose: string): Uint8Array {
  if (typeof secret !== "string" || secret.length < 16) {
    throw new SkillDockError(
      "INVALID_INPUT",
      `A secret of at least 16 characters is required for ${purpose}`,
    );
  }
  return new TextEncoder().encode(secret);
}

export async function issueAccessToken(options: IssueAccessOptions): Promise<string> {
  const key = requireSecret(options.secret, "access tokens");
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    cid: options.clientId,
    scope: options.scope,
    typ: "access",
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(options.userId)
    .setJti(randomBytes(16).toString("base64url"))
    .setIssuer(options.issuer)
    .setAudience(options.audience)
    .setIssuedAt(now)
    .setExpirationTime(now + options.ttlSeconds)
    .sign(key);
}

export async function verifyAccessToken(
  secret: string,
  issuer: string,
  audience: string,
  token: string,
): Promise<AccessClaims> {
  try {
    const key = requireSecret(secret, "access tokens");
    const { payload } = await jwtVerify(token, key, {
      issuer,
      audience,
      algorithms: ["HS256"],
    });
    if (payload.typ !== "access" || typeof payload.sub !== "string") {
      throw unauthorized("Token is not a valid access token");
    }
    const scope = typeof payload.scope === "string" ? payload.scope : "";
    const cid = typeof payload.cid === "string" ? payload.cid : null;
    const jti = typeof payload.jti === "string" ? payload.jti : "";
    return { sub: payload.sub, cid, scope, jti, typ: "access" };
  } catch (error) {
    if (SkillDockError.is(error)) throw error;
    throw unauthorized("Invalid or expired access token");
  }
}

// ---------------------------------------------------------------------------
// Session cookies (used by the /authorize HTML flow)
// ---------------------------------------------------------------------------

export interface SessionClaims {
  sub: string;
  typ: "session";
}

export async function issueSessionCookie(options: {
  secret: string;
  issuer: string;
  audience: string;
  ttlSeconds: number;
  userId: string;
}): Promise<string> {
  const key = requireSecret(options.secret, "session cookies");
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ typ: "session" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(options.userId)
    .setIssuer(options.issuer)
    .setAudience(options.audience)
    .setIssuedAt(now)
    .setExpirationTime(now + options.ttlSeconds)
    .sign(key);
}

export async function verifySessionCookie(
  secret: string,
  issuer: string,
  audience: string,
  cookieValue: string,
): Promise<string> {
  try {
    const key = requireSecret(secret, "session cookies");
    const { payload } = await jwtVerify(cookieValue, key, {
      issuer,
      audience,
      algorithms: ["HS256"],
    });
    if (payload.typ !== "session" || typeof payload.sub !== "string") {
      throw unauthorized("Invalid session");
    }
    return payload.sub;
  } catch (error) {
    if (SkillDockError.is(error)) throw error;
    throw unauthorized("Invalid or expired session");
  }
}

// ---------------------------------------------------------------------------
// Opaque tokens (authorization codes, refresh tokens, personal access tokens)
// ---------------------------------------------------------------------------

export function generateOpaqueToken(): string {
  return randomBytes(32).toString("base64url");
}

export function generatePersonalAccessToken(): string {
  return `${PAT_PREFIX}${generateOpaqueToken()}`;
}

/** Personal access tokens carry a short display prefix (first 10 chars). */
export function tokenPrefix(token: string): string {
  return token.slice(0, 10);
}

export function hashToken(token: string): string {
  return sha256Hex(token);
}

export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    // Compare against self to keep timing uniform, then fail.
    timingSafeEqual(bufA, bufA);
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

// ---------------------------------------------------------------------------
// PKCE (RFC 7636, S256 only)
// ---------------------------------------------------------------------------

export function generatePkceVerifier(): string {
  return randomBytes(48).toString("base64url");
}

export function pkceS256Challenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

export function verifyPkce(verifier: string, expectedChallenge: string): boolean {
  if (
    typeof verifier !== "string" ||
    verifier.length < 43 ||
    verifier.length > 128
  ) {
    return false;
  }
  return constantTimeEqual(pkceS256Challenge(verifier), expectedChallenge);
}
