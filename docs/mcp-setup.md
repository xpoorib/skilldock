# Connecting ChatGPT (and other MCP clients)

SkillDock speaks **Streamable HTTP** MCP (protocol revision supported by the official TypeScript SDK) at:

```
https://<your-domain>/mcp
```

## ChatGPT (connectors / developer mode)

1. Open **Settings → Apps & Connectors → Create / Add custom connector** (requires developer mode where available).
2. Enter the server URL: `https://<your-domain>/mcp`. No authentication type choice is needed — ChatGPT auto-discovers OAuth via the RFC 9728 / RFC 8414 documents SkillDock serves:
   - `/.well-known/oauth-protected-resource/mcp` → points ChatGPT at the authorization server,
   - `/.well-known/oauth-authorization-server/mcp` → issuer, `authorization_endpoint`, `token_endpoint`, `registration_endpoint`, `code_challenge_methods: ["S256"]`, `scopes_supported: ["skills","profile"]`.
3. ChatGPT registers itself dynamically (`POST /register`, RFC 7591) and opens the SkillDock sign-in page. Sign in with your SkillDock account (create one at `https://<your-domain>/v1` UI-less via the REST API — see below) and approve the connection.
4. ChatGPT stores the tokens; the MCP server receives `Authorization: Bearer <access_token>` on every call.

Once connected, just ask in natural language:

> *"Search the skill registry for something that helps with slide decks, install it, and activate it."*

> *"List my installed skills."* → `list_installed_skills`

> *"Read the references/style.md file of my frontend-design skill."* → `get_skill_resource`

## Creating an account without ChatGPT (curl)

```bash
curl -s https://your-domain/v1/auth/register -H 'content-type: application/json' \
  -d '{"email":"you@example.com","password":"a-long-random-password","displayName":"You"}'

curl -s https://your-domain/v1/auth/login -H 'content-type: application/json' \
  -d '{"email":"you@example.com","password":"a-long-random-password"}'
# → {"access_token":"…","refresh_token":"…"}

curl -s https://your-domain/v1/auth/tokens -H 'content-type: application/json' \
  -H "authorization: Bearer <access_token>" -d '{"name":"cli"}'
# → {"token":"skd_…"} — personal access token, shown once
```

The PAT works everywhere the OAuth token does (it scopes to `skills` + `profile` for your own account only).

## Generic MCP clients

Any client that implements Streamable HTTP works:

- **URL**: `https://<your-domain>/mcp`
- **Auth**: OAuth 2.0 (auto-discovered) or a static `Authorization: Bearer skd_…` header (Claude Desktop custom connector, mcp inspector, etc.)
- **Sessions**: the server issues `Mcp-Session-Id` on `initialize`; keep sending it on subsequent requests. A session is bound to the user who created it — the SDK reconnects transparently after restarts.
- **Transports**: requests default to JSON responses (`MCP_JSON_RESPONSE=true`); SSE streaming is available (`MCP_JSON_RESPONSE=false`) for clients that prefer it. `MCP_STATELESS=true` disables sessions entirely for simple proxy setups.

## Verifying the connection

```bash
# Discovery documents
curl -s https://your-domain/.well-known/oauth-protected-resource/mcp | jq
curl -s https://your-domain/.well-known/oauth-authorization-server/mcp | jq

# Anonymous MCP call must be rejected with a pointer to the metadata:
curl -s -D - -o /dev/null https://your-domain/mcp -X POST \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"probe","version":"0.0.0"}}}' \
  | grep -i www-authenticate
```

Then with a token:

```bash
curl -s https://your-domain/mcp -X POST \
  -H "authorization: Bearer skd_…" -H 'content-type: application/json' \
  -H 'accept: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | jq '.result.tools[].name'
```

## Environment knobs that matter here

| Variable | Effect |
| --- | --- |
| `PUBLIC_URL` | MUST match the public origin ChatGPT uses, including scheme; OAuth audience is derived from it |
| `MCP_STATELESS` | `true` = no session ids (some proxies prefer this) |
| `MCP_JSON_RESPONSE` | `false` = SSE streaming responses |
| `RATE_LIMIT_MCP_PER_MINUTE` | global request budget per minute (default 600) |
| `ACCESS_TOKEN_TTL_SECONDS` | access token lifetime (default 900) |
