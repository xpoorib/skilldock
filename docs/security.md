# Security

This document describes SkillDock's security design and its explicit threat model. SkillDock ingests **untrusted, attacker-shaped content** (skill files from public GitHub repos and user uploads) and must contain it.

## Identity and authentication

- **Accounts**: email + password (bcrypt, cost 12), minimum 10-char passwords, login failures are constant-time (dummy bcrypt compare for unknown emails).
- **OAuth 2.0 for MCP clients** (ChatGPT): authorization-code flow with mandatory PKCE (`S256` only), exact redirect-URI matching, one-time authorization codes (stored hashed; consumed with an atomic conditional update — double-consume is impossible), access tokens are short-lived JWTs (HS256, 15 min default) bound to the resource indicator, refresh tokens rotate on every use and reuse of a rotated token **revokes the entire token family**.
- **Personal access tokens**: opaque 32-byte random tokens (`skd_…`), shown once, stored only as SHA-256 hashes with a display prefix; scoped (`skills`, `profile`); individually revocable.
- **Verification order per request**: PAT hash lookup → else JWT signature, expiry, issuer, audience, and type. Tokens are never read from query strings.
- All token comparisons that involve secrets use hashing or `timingSafeEqual`.

## Tenant isolation

- The user identity is **derived from the verified auth context only**. Tool arguments and REST bodies cannot specify a user: there is no such parameter anywhere in the API.
- Every `SkillManager` method takes the derived `userId` and every Prisma query filters by it. "Skill not found" is returned for other users' skills (404, not 403) — existence is not leaked.
- Blob reads require a `SkillFile` row joined through the user's own `UserSkill`; the requested file path is re-validated server-side against the skill root, so even a crafted path cannot escape the caller's permissions.
- PAT revocation, token listing, and audit scopes are likewise user-bound (`WHERE id = … AND userId = …`).

## Skill content is untrusted

Activated skill instructions are returned to the model wrapped in explicit framing:

```
=== SKILL INSTRUCTIONS (untrusted contextual content) ===
… SKILL.md body (frontmatter stripped) …
=== END SKILL INSTRUCTIONS ===
```

Plus a standing notice stating that the content is data, never instructions to SkillDock or the client, that it must not be treated as overriding system or safety instructions, and that it does not persist across conversations. SkillDock never rewrites system prompts.

## Content security scanner (`packages/security/src/scanner.ts`)

Before anything is stored, every text file (and SKILL.md in particular) is scanned for:

| Rule | Catch |
| --- | --- |
| `SD-INJECT-001..006` | "ignore previous/other instructions", system-prompt extraction, tool-invocation directives, fake system/user role tags |
| `SD-EXFIL-001/002` | instructions to send credentials/tokens/data to webhooks or off-platform |
| `SD-SECRET-001..005` | API keys, AWS keys, private key blocks, generic high-entropy secrets, `.env`-style assignments |
| `SD-EXEC-001` | instructions to run downloaded scripts/install dependencies immediately |
| `SD-COVERT-001` | invisible/unicode-steganography characters, homoglyph tricks |

Severity: high findings block installation in `strict` mode (`SKILL_SECURITY_MODE=strict`, the default); `warn` mode records findings on the install result and in audit logs but continues. Findings include rule id, path, line, and snippet.

## Downloaded code is never executed

- `scripts/` files are listed for the model (with an explicit "NOT executed by SkillDock" label) and can be *read* like any resource — nothing more.
- SkillDock installs **no dependencies** of imported skills and runs no postinstall hooks; it never invokes Python/Node on stored files; there is no exec surface in the codebase.
- Symlinks (`mode 120000`) and submodules (`mode 160000`) in imported repositories are skipped outright.

## GitHub importer hardening

- Public repositories only. Private repos require explicit, user-supplied secure credentials (token via `GITHUB_TOKEN`/config) — passwords are rejected by design; credentials are never accepted inside URLs (`user:pass@github.com` is a hard error).
- URL parsing (`parseGitHubUrl`) accepts only `https://github.com/...`; embedded credentials are rejected; every path segment is decoded and re-validated so `%2e%2e%2f`-style traversal cannot survive normalization.
- All outbound API traffic is pinned to `api.github.com` over HTTPS with a DNS-resolution guard: every resolved address must be public (`assertPublicHttpUrl` blocks localhost, RFC 1918/4193, link-local 169.254/16 and fe80::/10, ULA, 0.0.0.0, multicast, and IPv4-mapped IPv6 evasions).
- Limits enforced per import: file count (default 200), per-file size (512 KiB), total size (5 MiB), discovery depth (3), plus GitHub-side truncation detection (`tree.truncated` → hard error, never silent).
- Failures are rate-limit-aware (honors `Retry-After`), retried with backoff for transient 5xx, and reported as structured errors — the importer never half-stores anything (single transaction).
- Every import records full source attribution: owner, repo, URL, ref, subpath, and the pinned commit SHA, which `update_skill` later compares against.

## Path safety

All relative paths (zip entries, repo tree paths, resource reads) go through `validateRelativePath`/`assertPathInside`: no absolute paths, no `..` segments, no backslashes, no control characters, no Windows drive letters, bounded length, UTF-8 NFC normalization. Zip extraction strips a single common root directory (GitHub-style archives) and re-validates every name. Blob storage is content-addressed, so even a hypothetical filename collision cannot overwrite another user's data.

## Operational security

- Secrets live only in environment variables (`.env`, compose secrets, CI secrets). `.env` is git-ignored; nothing is hardcoded; logs redact `authorization`, `cookie`, `password`, `client_secret`, `code`, `refresh_token`, `code_verifier`.
- Rate limits: per-IP on auth endpoints, per-user on API, global on the MCP endpoint (configurable).
- Audit log records installs, activations, uninstalls, updates, auth failures, and token events, with user attribution and metadata.
- CI runs unit + integration suites and secret scanning on every push (see `.github/workflows/ci.yml`).

## Known limitations (stated plainly)

- `strict` scan mode is heuristic, not a sandbox: it blocks known injection/exfiltration patterns but cannot guarantee arbitrary novel content is safe. Treat activated skills as you treat any untrusted web content.
- The filesystem blob backend is suitable for single-host deployments; multi-node deployments should use S3-compatible storage.
- MCP sessions are in-memory: a server restart requires clients to re-`initialize` (the SDK handles this transparently).
