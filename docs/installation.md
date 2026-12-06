# Installing skills

## The Agent Skills standard

A skill is a directory whose root contains a `SKILL.md` with YAML frontmatter:

```markdown
---
name: frontend-design
description: Create distinctive production-grade frontend interfaces. Use when the user asks for UI work.
license: MIT
---

# Frontend Design

…instructions for the model…
```

Optional supporting directories: `references/` (loaded on demand), `scripts/` (listed but **never executed** by SkillDock), `assets/`. SkillDock validates the frontmatter (`name`: `^[a-z0-9][a-z0-9-]*$`, ≤ 64 chars; `description`: required, ≤ 1024 chars; unknown keys warn but install) and the whole bundle structure (`packages/skill-core`): missing `SKILL.md`, invalid frontmatter, unsafe paths, duplicates, and limit violations are rejected.

Original directory layout is preserved exactly as published — Claude-compatible repositories (e.g. `anthropics/skills` with skills under `skills/`) import cleanly.

## Sources

### 1. Built-in registry

`registry/index.json` ships with SkillDock (12 curated skills from `anthropics/skills` with verified descriptions, tags, and license). The model discovers these with `list_skills` / `search_skills` and installs by name with `install_skill`.

### 2. GitHub repositories and subdirectories

`install_github_skill` accepts any of:

- `https://github.com/anthropics/skills` — repo root
- `https://github.com/anthropics/skills/tree/main/skills/frontend-design` — branch + subdirectory
- `https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md` — direct SKILL.md link
- commit-SHA refs, short refs, multi-segment branch names (`feature/ship/it`) — resolution probes ref lengths 3→1

Rules: public repos only; exactly one skill per install (if a repo/subdirectory contains several skill directories, the tool reports the candidates and asks which one); the pinned commit SHA is stored for later updates.

### 3. User zip packages

`POST /v1/skills/install-zip` (REST) accepts a zip archive. GitHub-style single-root directories are unwrapped automatically. Same validation, scanning, and limits apply.

## The install pipeline

Every install — registry, GitHub, or zip — runs the same transactional pipeline:

1. **Resolve** the source (registry lookup / GitHub API resolution / zip extraction).
2. **Fetch** all files (blob API for GitHub; limits enforced).
3. **Validate** metadata and structure (`validateBundle`).
4. **Validate paths** (no traversal, no absolute paths, no symlinks/submodules).
5. **Security scan** every text file (strict mode blocks high-severity findings).
6. **Fingerprint** the bundle: SHA-256 over the sorted `(path, file-sha256)` manifest.
7. **Store** each file in the blob store under its content hash (deduplicated).
8. **Persist** metadata: `Skill` (upsert by source identity), `SkillVersion` (unique per fingerprint), `SkillFile` rows, `UserSkill` — all in one transaction.
9. **Confirm** to the user with name, version, file count, source attribution, and scan summary.

## Duplicates and versioning

- Installing content whose fingerprint already exists for that skill is a no-op (`already_installed`), regardless of zip layout or directory naming.
- New content under the same source → new `SkillVersion`; the user's installation repoints to it (`updated`); previous versions remain in the catalog for history.
- The same skill installed by many users shares one catalog copy — isolation applies to *installations*, not to duplicate storage.

## Updates

`update_skill` re-resolves the original source:

- Registry skills re-read the (possibly updated) registry index.
- GitHub skills re-fetch the repo and compare the current commit SHA with the pinned one; identical → `up_to_date`, different → new version installed and activated pointer moved.
- Upload-installed skills explain that they have no upstream and must be re-uploaded.

## Uninstalling

`uninstall_skill` (REST: `DELETE /v1/skills/:name`) removes the caller's `UserSkill`, its activation history, and bumps the audit log. Catalog `Skill`/`SkillVersion` rows persist (other users may have the same skill installed; versions are content-addressed and cheap). Version rows are protected against deletion while any installation still references them (`Restrict`).

## Limits (defaults)

| Limit | Default | Env |
| --- | --- | --- |
| Max files per skill | 200 | `SKILL_MAX_FILES` |
| Max single file size | 512 KiB | `SKILL_MAX_FILE_BYTES` |
| Max total bundle size | 5 MiB | `SKILL_MAX_TOTAL_BYTES` |
| Discovery depth on GitHub | 3 | fixed |
| Zip upload size (API) | 8 MiB | `SKILL_UPLOAD_MAX_BYTES` |
| Security scan mode | `strict` | `SKILL_SECURITY_MODE` |
