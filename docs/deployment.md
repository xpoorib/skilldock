# Deployment

## Topology

```
Internet ──TLS──▶ reverse proxy (Caddy/nginx) ──▶ :8080 mcp-server   (MCP + OAuth)
                                              └─▶ :8081 api          (REST, optional exposure)
                                                     │
                                        PostgreSQL 17 ◀── blob store (fs volume or S3)
```

`PUBLIC_URL` is the single source of truth: set it to the public origin (e.g. `https://skills.example.com`) and every OAuth discovery URL, issuer, and audience follows.

## Docker Compose (recommended)

```bash
cp .env.example .env
# REQUIRED values:
#   PUBLIC_URL          https://your-domain
#   POSTGRES_PASSWORD   openssl rand -base64 32
#   AUTH_JWT_SECRET     openssl rand -hex 32
docker compose up -d --build
```

What compose gives you: PostgreSQL 17 with a healthcheck, a one-shot **migrate** service (runs before the servers; fails fast on errors), the MCP server, and the REST API. The blob store is a named volume (`blobs`); switch `STORAGE_BACKEND=s3` for multi-node setups.

The container image is multi-stage (deps → build → runtime), runs as a non-root user, uses `tini` for signal handling, and contains only production dependencies plus the generated Prisma client, the registry seed data, and the migration files.

### Reverse proxy

The MCP endpoint must be reachable at `https://<domain>/mcp` (path-based). Caddy example:

```caddy
skills.example.com {
    reverse_proxy /mcp* localhost:8080
    reverse_proxy /register* localhost:8080
    reverse_proxy /authorize* localhost:8080
    reverse_proxy /token* localhost:8080
    reverse_proxy /.well-known/* localhost:8080
    reverse_proxy /v1/* localhost:8081
}
```

ngrok (for a quick trial) works too — it terminates TLS and forwards to `localhost:8080`; set `PUBLIC_URL` to the ngrok HTTPS URL.

## Migrations

`apps/mcp-server/dist/migrate.js` applies `packages/database/prisma/migrations/*.sql` in order, idempotently, through the same `pg` driver the app uses (no external engine binary needed), recording state in `skilldock_migrations`. In compose this runs automatically before the servers start. To re-run after an upgrade:

```bash
docker compose run --rm migrate
```

If you develop locally with the Prisma CLI available and network access to the schema-engine binaries, the canonical `pnpm --filter @skilldock/database exec prisma migrate deploy` remains compatible in file format — but do not mix runners against the same database without resetting the ledger.

CI validates that the migration files never drift from `schema.prisma` (job `migration-drift` in `.github/workflows/ci.yml` uses `prisma migrate diff --exit-code` against a disposable PostgreSQL).

## GitHub Actions deploy workflow (VPS)

`.github/workflows/deploy.yml` deploys to a configurable VPS via SSH on manual trigger (`workflow_dispatch`) or on version tags. Configure these **repository secrets** (never log or commit them):

| Secret | Meaning |
| --- | --- |
| `VPS_HOST` | hostname or IP of the VPS |
| `VPS_USER` | SSH user (with Docker installed) |
| `VPS_SSH_KEY` | private SSH key allowed to log in as `VPS_USER` |
| `VPS_DEPLOY_PATH` | checkout/deploy directory on the VPS |

The workflow: checkout → SSH → `git pull` → write `.env` from secrets → `docker compose up -d --build` → prune old images → healthcheck the MCP endpoint. All secret material is passed through SSH env only; workflow logs print no values.

## Verifying a deployment

```bash
# 1. Metadata is served publicly:
curl -s https://your-domain/.well-known/oauth-protected-resource/mcp | jq .resource
# 2. MCP rejects anonymous calls:
curl -s -o /dev/null -w "%{http_code}\n" https://your-domain/mcp -X POST \
  -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}'
#   → 401 with a WWW-Authenticate header pointing at the resource metadata
# 3. Register an account over the REST API, log in, mint a PAT, then
#    POST an initialize request with `Authorization: Bearer skd_...` → 200
# 4. Connect ChatGPT (docs/mcp-setup.md) and run "list my skills".
```

## Health and logs

- `GET /healthz` on both processes is a liveness check; `GET /readyz` returns 200 only when the database answers, 503 otherwise.
- Logs are structured JSON (pino) with redaction of all credential fields; `LOG_LEVEL` controls verbosity.
- Backups: `pg_dump` for metadata + the blob volume (or S3 bucket) for contents. Blobs are content-addressed, so restoring both restores everything.
