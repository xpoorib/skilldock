# Additional Examples

## Breaking change with migration note

```
feat(api)!: require cursor-based pagination on /v1/orders

Offset pagination is removed from /v1/orders. Clients must switch to
the cursor returned in `next_cursor`.

BREAKING CHANGE: `page` and `per_page` query parameters are no longer
accepted. Use `cursor` and `limit` instead.
```

## Chore with scope

```
chore(deps): bump vitest from 4.1.0 to 5.1.2

Major version upgrade; no test code changes were required.
```

## Docs commit

```
docs(readme): document the MCP connection flow

Adds a step-by-step ChatGPT connection guide and an example curl
session against the local dev server.
```
