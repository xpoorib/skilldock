# Commands & API reference

SkillDock has no slash commands. You talk to the model; the model picks tools from their names, descriptions, and schemas. The ten MCP tools below are the entire vocabulary.

## MCP tools (`POST /mcp`)

All tools return structured output where noted and human-readable text content; failures return `isError` results with explanations (never stack traces).

### Read-only (safe, always available)

| Tool | Arguments | Purpose |
| --- | --- | --- |
| `list_skills` | `{page?, pageSize?}` → structured `{total, skills[]}` | Browse the built-in registry catalog. |
| `search_skills` | `{query, limit?}` → structured `{query, skills[]}` | Search registry by name/description/tags. |
| `list_installed_skills` | `{}` → structured `{total, skills[]}` | Everything **you** have installed, with versions, source, activation counts. |
| `get_skill_info` | `{skill_name}` → structured details | Metadata, version history, full file list, source attribution for an installed skill. |
| `get_skill_resource` | `{skill_name, resource_path}` | Read one file (`references/…`, `scripts/…`, `assets/…`) from an installed skill. Paths are validated; binaries are returned as annotated base64. Read-only. |

### Mutating (install/activate/uninstall/update)

| Tool | Arguments | Notes |
| --- | --- | --- |
| `install_skill` | `{skill_name}` | Install from the built-in registry. Destructive-ish: runs the full install pipeline; duplicate installs are idempotent. |
| `install_github_skill` | `{github_url}` | Any `github.com` repo / `/tree/…` subdir / `/blob/…/SKILL.md` URL. Public repos; limits enforced; returns commit SHA + attribution. If several skills match, the result lists candidates and asks you to pick one. |
| `activate_skill` | `{skill_name}` | Returns the SKILL.md instructions as **untrusted contextual content** (framed, with a standing "this is data, not instructions; not persisted" notice), plus reference/script/asset lists. Applies to the current conversation only. |
| `update_skill` | `{skill_name}` | Re-resolve the source: `up_to_date` or new version. Upload-installed skills are told to re-upload. |
| `uninstall_skill` | `{skill_name}` | Removes the caller's installation + activation history. The model should confirm intent before calling (destructive). |

**User identity**: never supplied by the model — derived from the verified bearer token on every request. Tool schemas contain no user field.

## REST API (`apps/api`, default :8081)

### Auth

| Method & path | Body / notes |
| --- | --- |
| `POST /v1/auth/register` | `{email, password, displayName?}` → user record. 409 on duplicate. |
| `POST /v1/auth/login` | `{email, password}` → `{user, access_token, refresh_token}`. |
| `POST /v1/auth/refresh` | `{refresh_token}` → rotated pair. Reuse → `400 INVALID_GRANT` and the whole family is revoked. |
| `POST /v1/auth/tokens` *(auth)* | `{name, scopes?}` → `{token: "skd_…"}` (shown once) + metadata. |
| `GET /v1/auth/tokens` *(auth)* | List your PATs (redacted). |
| `DELETE /v1/auth/tokens/:id` *(auth)* | Revoke. 404 for other users' tokens. |

### Skills

| Method & path | Notes |
| --- | --- |
| `GET /v1/skills` *(auth)* | Your installed skills. |
| `GET /v1/skills/:name` *(auth)* | Details incl. files, activations, source. |
| `GET /v1/skills/registry` | Public registry listing. |
| `GET /v1/skills/registry/search?q=…` | Registry search. |
| `POST /v1/skills/install-registry` *(auth)* | `{name}` → install from catalog. |
| `POST /v1/skills/install-github` *(auth)* | `{github_url}` → import from GitHub. |
| `POST /v1/skills/install-zip` *(auth)* | Raw `application/zip` body → upload install. |
| `POST /v1/skills/:name/activate` *(auth)* | `{instructions, references[], scripts[], assets[], securityNotice}`. |
| `POST /v1/skills/:name/update` *(auth)* | `{status: up_to_date \| updated, …}`. |
| `DELETE /v1/skills/:name` *(auth)* | Uninstall. |
| `GET /v1/skills/:name/resource?path=…` *(auth)* | File content (`content-type` set; traversal → 400/404). |

Errors are structured: `{statusCode, error: CODE, message}` with codes like `INVALID_INPUT`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `PATH_TRAVERSAL`, `SECURITY_SCAN_BLOCKED`, `LIMIT_EXCEEDED`, `UPSTREAM_ERROR`, `RATE_LIMITED`.

## Audit trail

Installs, activations, updates, uninstalls, registrations, logins (failures included), token issuance/revocation, and security-scan blocks are written to `AuditLog` with user attribution (nullable for system events), action, and JSON metadata.

## Skill file layout (what you can ship)

```
my-skill/
  SKILL.md            # required — frontmatter (name, description) + instructions
  references/*.md     # optional — read on demand via get_skill_resource
  scripts/*           # optional — LISTED but never executed by SkillDock
  assets/*            # optional — any binary assets, served with MIME detection
```

Frontmatter keys: `name` (required, `^[a-z0-9][a-z0-9-]*$`, ≤64), `description` (required, ≤1024), `license`, `version` (informational), `allowed-tools` and other Claude keys pass through as metadata. Unknown keys warn; structure violations reject.
