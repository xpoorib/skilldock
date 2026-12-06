# Architecture

SkillDock is a **modular monolith**: one TypeScript codebase, one database, one deployment unit per process role, with strict internal package boundaries that could later be split into services without rewriting business logic.

## Processes

| Process | Entry | Responsibility |
| --- | --- | --- |
| MCP server | `apps/mcp-server/src/index.ts` | Streamable-HTTP MCP endpoint (`/mcp`), OAuth 2.0 provider endpoints, migration runner |
| REST API | `apps/api/src/index.js` | account/registration endpoints, PAT management, zip uploads, management endpoints for scripts/dashboards |

Both processes are stateless (apart from the MCP session registry, which lives in memory and is re-established on `initialize`) and share the same PostgreSQL database and blob store, so they can be scaled or restarted independently. In the Docker image both run from the same build and are wired through `docker-compose.yml`.

## Package dependency graph

```
apps/mcp-server ─┬─▶ @skilldock/auth ───▶ @skilldock/security ◀──┐
                 ├─▶ @skilldock/skill-manager ──┐                │
apps/api ────────┴─▶ @skilldock/skill-manager   ├─▶ @skilldock/database
                      ▲                         │        ▲
                      │                         │        │
        @skilldock/github-importer ─▶ @skilldock/security,
        @skilldock/skill-core ──────▶ (leaf: no deps)
```

All imports between packages go through package entry points (`@skilldock/<name>`), never deep-relative paths. Each package has its own vitest suite.

## Data model (Prisma)

12 models — see `packages/database/prisma/schema.prisma`:

- **User** — account, bcrypt password hash, display name.
- **OAuthClient** — registered MCP clients (ChatGPT registers itself via RFC 7591; a fixed internal client backs password/PAT flows).
- **OAuthAuthorizationCode** — short-lived codes, hashed at rest, PKCE challenge, single-use (atomic `UPDATE … WHERE consumed_at IS NULL`).
- **OAuthTokenFamily** — one family per authorization grant; refresh reuse revokes the whole family.
- **OAuthToken** — refresh tokens, hashed at rest, `consumedAt` marks rotation.
- **PersonalAccessToken** — `skd_…` opaque tokens, hashed at rest, prefix for display, scope-restricted, revocable.
- **Skill** — the global catalog entry: `name`, `description`, `latestVersionId`; unique `sourceIdentityKey` per upstream source (`github:owner/repo:subpath`, `registry:name`, `upload:<hash>`).
- **SkillVersion** — immutable content version: `fingerprint` (SHA-256 over the sorted file manifest), version string, commit SHA; unique per `(skillId, fingerprint)`.
- **SkillFile** — one row per file in a version: path, size, hash, storage key, `isText`. File **contents live in the blob store**, never in rows.
- **SkillSource** — how the skill was obtained (registry/GitHub/upload), repo URL, ref, subpath, pinned commit SHA; 1:1 with Skill, updated on re-import.
- **UserSkill** — the per-user installation: user ↔ skill ↔ version, timestamps, activation counters. This is the tenant-isolation boundary: every user-facing query filters by `userId`.
- **SkillActivation** — history of activations (user, version, timestamp).
- **AuditLog** — security-relevant events (install, uninstall, activation, auth failures, token issuance), user nullable (`SetNull` on user deletion).

Indexes: unique on `User.email`, `OAuthToken.tokenHash`, `PersonalAccessToken.tokenHash`, `Skill.sourceIdentityKey`, `(SkillVersion.skillId, fingerprint)`, `(SkillFile.versionId, path)`, `(UserSkill.userId, skillId)`; lookup indexes on foreign keys and timestamps. Cascades: deleting a Skill cascades versions/files/installations; version deletion is blocked while installations reference it (`Restrict`); audit rows survive user deletion.

## Install pipeline (`packages/skill-manager/src/pipeline.ts`)

```
resolve source → fetch bundle → validateBundle (skill-core)
  → scanBundle (security; strict blocks high severity)
  → fingerprint = sha256(sorted(path, sha256) manifest)
  → blob.put(file contents, key "sha256:<hex>")        (dedup by content)
  → tx: Skill upsert by sourceIdentityKey
        SkillVersion upsert by (skillId, fingerprint)
        SkillFile rows
        UserSkill upsert (installed | already_installed | updated)
  → audit log
```

The pipeline is one database transaction, so a crash can never leave a half-installed skill. Because versions are content-addressed, re-installing identical content is a no-op (`already_installed`) regardless of zip layout, and "update" is simply installing a new fingerprint and repointing `UserSkill`.

## Request flow: MCP tool call

1. `POST /mcp` → Fastify `preHandler` verifies the Bearer token (PAT lookup by hash, else JWT via `@skilldock/security`), extracts `AuthInfo {userId, clientId, scopes}`.
2. A stateful session id (`Mcp-Session-Id`) must match the user that created it — mismatched reuse is a 403.
3. The tool handler receives `getUserId()` (server-derived) — tool arguments contain skill names/URLs but **never** a user id.
4. `SkillManager` methods run with the derived user id; every Prisma query is user-scoped; file paths are validated with `assertPathInside` before any blob read.
5. Results are returned with `structuredContent` validated against each tool's `outputSchema` by the MCP SDK.

## Request flow: OAuth authorization (ChatGPT)

1. ChatGPT fetches `/.well-known/oauth-protected-resource/mcp` → discovers the authorization server, then `/.well-known/oauth-authorization-server/mcp` (RFC 8414).
2. ChatGPT registers a client (`POST /register`, RFC 7591) and redirects the user to `GET /authorize` (login form, PKCE `code_challenge_method=S256` only, exact redirect-URI match).
3. `POST /authorize` (form) verifies credentials → issues a one-time code (hashed at rest) → 302 to the client's redirect URI with `code` + `state`.
4. `POST /token` verifies client, redirect URI, PKCE verifier, expiry, then atomically consumes the code and issues an access token (JWT, 15 min) + refresh token (30 days, rotating, family-bound).
5. Every MCP request carries the access token; the `resource` parameter binds tokens to this server (RFC 8707).

## Storage

Blob keys are `sha256:<64 hex>`; the filesystem backend shards `aa/bb/<rest>` under `STORAGE_ROOT`; the S3 backend speaks to any S3-compatible endpoint (via AWS SDK environment configuration, including `AWS_ENDPOINT_URL_S3` for MinIO/Cloudflare R2/etc.). Content addressing means identical files across skills/users are stored once.

## Configuration

Every knob is an environment variable validated by Zod at boot (see `.env.example`). The server refuses to start with an incomplete or insecure configuration (e.g. JWT secret shorter than 32 chars) rather than falling back to defaults. `PUBLIC_URL` is the single source of truth for OAuth issuer/audience and all discovery URLs — changing the domain requires only the env change.
