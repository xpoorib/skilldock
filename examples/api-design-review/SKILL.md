---
name: api-design-review
description: Reviews a proposed HTTP API design for consistency, naming, pagination, error handling and versioning pitfalls. Produces a prioritized list of concrete improvements with example before/after request shapes.
license: Apache-2.0
version: 1.1.0
---

# API Design Review

Use this skill when the user shares an API spec, route list, or OpenAPI document and
asks for review or feedback.

## Review checklist (in priority order)

1. **Resource naming**: plural nouns for collections (`/v1/orders`), no verbs in paths.
   Flag RPC-style endpoints (`/getUserById`) and suggest the resource equivalent.
2. **Consistency**: one casing style for fields, one error envelope everywhere, one
   auth header. List every inconsistency you can actually spot; do not guess.
3. **Status codes**: 201 for creation, 204 for deletion, 409 for conflicts,
   422 for validation. Flag 200-with-error-body patterns.
4. **Pagination**: cursor-based preferred for large collections; make the response
   shape explicit (`items`, `next_cursor`).
5. **Versioning**: `/v1/` path prefix or a version header, chosen consistently.
6. **Idempotency**: write operations that can retry should accept idempotency keys.
7. **Error shape**: stable machine-readable `error.code` plus human `message`;
   never leak stack traces or internal identifiers.

## Output format

Return findings as a numbered list ordered by severity:

```
1. [high] <finding> — <why it matters> — <concrete before/after>
2. [medium] ...
```

Only include a finding if you can point to the exact endpoint or field it affects.

## Boundaries

- Do not redesign the API unless asked; review, prioritize, and suggest.
- Respect the user's existing conventions when they are internally consistent.
