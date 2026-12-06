/**
 * Zod schemas for OAuth 2.1 endpoints and account management.
 */
import { z } from "zod";
import { invalidInput } from "@skilldock/security";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "[::1]", "localhost", "::1"]);

/** RFC 8252: native apps may use loopback http redirects; everything else https. */
export const redirectUriSchema = z
  .string()
  .min(1)
  .max(512)
  .refine((value) => {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return false;
    }
    if (url.username || url.password) return false;
    if (url.protocol === "https:") return true;
    if (url.protocol === "http:") {
      return LOOPBACK_HOSTS.has(url.hostname.toLowerCase());
    }
    return false;
  }, "redirect_uri must be https, or http on a loopback host");

export const scopeStringSchema = z
  .string()
  .max(256)
  .regex(/^[\w\s]+$/, "scopes must be space separated words")
  .optional();

export const dynamicRegistrationSchema = z.object({
  client_name: z.string().min(1).max(64),
  redirect_uris: z.array(redirectUriSchema).min(1).max(5),
  grant_types: z
    .array(z.enum(["authorization_code", "refresh_token"]))
    .min(1)
    .max(2)
    .optional(),
  token_endpoint_auth_method: z.enum(["none", "client_secret_post"]).optional(),
  scope: scopeStringSchema,
});

export const tokenRequestSchema = z
  .object({
    grant_type: z.enum(["authorization_code", "refresh_token"]),
    code: z.string().min(1).max(4096).optional(),
    redirect_uri: z.string().max(512).optional(),
    client_id: z.string().min(1).max(128).optional(),
    client_secret: z.string().max(256).optional(),
    code_verifier: z.string().min(43).max(128).optional(),
    refresh_token: z.string().min(1).max(4096).optional(),
    resource: z.string().max(512).optional(),
    scope: z.string().max(256).optional(),
  })
  .strip();

export const authorizeQuerySchema = z
  .object({
    response_type: z.literal("code"),
    client_id: z.string().min(1).max(128),
    redirect_uri: redirectUriSchema,
    scope: scopeStringSchema,
    state: z.string().max(512).optional(),
    code_challenge: z.string().min(43).max(128),
    code_challenge_method: z.literal("S256"),
    resource: z.string().max(512).optional(),
  })
  .strip();

export const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(10, "password must be at least 10 characters").max(128),
  displayName: z.string().trim().max(64).optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(128),
});

export const personalAccessTokenCreateSchema = z.object({
  name: z.string().trim().min(1).max(64),
  scopes: z.array(z.string()).max(4).optional(),
});

export function parseOrThrow<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const detail = result.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    throw invalidInput(`Validation failed: ${detail}`, result.error.issues);
  }
  return result.data;
}
