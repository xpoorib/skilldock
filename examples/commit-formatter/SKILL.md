---
name: commit-formatter
description: Writes clean conventional-commit messages from a diff or a summary of changes. Produces a subject line under 72 characters, an optional body explaining the why, and a footer for issue references.
license: Apache-2.0
version: 1.0.0
---

# Commit Formatter

Use this skill when the user asks for a commit message, a changelog entry, or help
summarizing staged changes.

## Rules

1. Classify the change: `feat`, `fix`, `refactor`, `docs`, `chore`, `test`, or `perf`.
2. Write the subject line as `<type>(<optional scope>): <imperative summary>`.
   - Imperative mood: "add", not "added" or "adds".
   - No trailing period.
   - Hard limit: 72 characters.
3. If the change is not self-explanatory from the subject, add a blank line and a body
   that explains *why* the change was made, not a line-by-line diff narration.
4. Reference issues in a footer (`Refs: #123`, `Closes: #456`) when the user provides
   them or the context makes them unambiguous.
5. Breaking changes get a `BREAKING CHANGE:` footer describing the migration path.

## Examples

Input: fixed a crash when uploading files larger than 10 MB by adding a size guard.

Output:

```
fix(upload): guard uploads larger than 10 MB

Rejects oversized files before they reach the server so users get a
clear client-side message instead of a 500 error.
```

## Notes

- If the user's repository has a CONTRIBUTING.md with its own commit conventions,
  those conventions win over this skill.
- Do not invent issue numbers; only reference ones the user or diff actually shows.
