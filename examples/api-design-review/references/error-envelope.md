# Error Envelope Reference

Recommended single error envelope for all endpoints:

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Human-readable explanation of what went wrong.",
    "details": [
      { "field": "email", "message": "must be a valid email address" }
    ],
    "request_id": "01J..."
  }
}
```

## Stable codes

| HTTP | code               | meaning                                   |
|------|--------------------|-------------------------------------------|
| 400  | INVALID_INPUT      | malformed request                         |
| 401  | UNAUTHORIZED       | missing or invalid credentials            |
| 403  | FORBIDDEN          | authenticated but not allowed             |
| 404  | NOT_FOUND          | resource does not exist                   |
| 409  | CONFLICT           | state conflict (duplicate, stale ETag)    |
| 422  | VALIDATION_FAILED  | semantically invalid input                |
| 429  | RATE_LIMITED       | too many requests; include Retry-After    |

## Rules

- `code` is stable API surface: never rename it, never reuse it for a different meaning.
- `details` is optional and only for validation-style errors.
- `request_id` ties the response to server logs.
