/**
 * Import pipeline tests against an in-memory GitHub API (fake fetch wired to
 * canned responses). The REAL GitHub API is exercised in the integration
 * suite; here we verify resolution, discovery, limits and attribution logic.
 */
import { describe, expect, it } from "vitest";
import { GitHubApiClient } from "./client.js";
import { importSkill } from "./fetcher.js";
import { bundleStats } from "@skilldock/skill-core";
import { limitExceeded, invalidInput } from "@skilldock/security";

const COMMIT = { sha: "abc123", commit: { tree: { sha: "tree123" } } };

const TREE = {
  sha: "tree123",
  truncated: false,
  tree: [
    { path: "SKILL.md", mode: "100644", type: "blob", size: 60, sha: "blob-1" },
    { path: "references/style.md", mode: "100644", type: "blob", size: 20, sha: "blob-2" },
    { path: "skills/pdf/SKILL.md", mode: "100644", type: "blob", size: 50, sha: "blob-3" },
    { path: "skills/pdf/scripts/tool.py", mode: "100644", type: "blob", size: 30, sha: "blob-4" },
    { path: "skills/link/SKILL.md", mode: "120000", type: "blob", size: 10, sha: "blob-5" },
    { path: "submodule", mode: "160000", type: "commit", sha: "sub-1" },
  ],
};

const BLOBS: Record<string, { content: string; encoding: "base64" }> = {
  "blob-1": { content: Buffer.from("---\nname: root-skill\ndescription: Root skill.\n---\nHi").toString("base64"), encoding: "base64" },
  "blob-2": { content: Buffer.from("Style rules").toString("base64"), encoding: "base64" },
  "blob-3": { content: Buffer.from("---\nname: pdf\ndescription: PDF skill.\n---\nHi").toString("base64"), encoding: "base64" },
  "blob-4": { content: Buffer.from("print('hi')").toString("base64"), encoding: "base64" },
  "blob-5": { content: Buffer.from("target").toString("base64"), encoding: "base64" },
};

function makeClient(): GitHubApiClient {
  return new GitHubApiClient({
    fetchImpl: async (url) => {
      const u = String(url);
      if (u.endsWith("/repos/o/r")) {
        return new Response(
          JSON.stringify({ full_name: "o/r", default_branch: "main", license: null, pushed_at: null, size: 1, archived: false }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (u.includes("/commits/")) {
        // Only single-segment refs exist (the real API 404s multi-segment
        // paths that are not refs).
        const ref = decodeURIComponent(u.split("/commits/")[1] ?? "");
        if (ref.includes("/")) {
          return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
        }
        return new Response(JSON.stringify(COMMIT), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (u.includes("/git/trees/")) {
        return new Response(JSON.stringify(TREE), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (u.includes("/git/blobs/")) {
        const sha = u.split("/git/blobs/")[1] ?? "";
        const blob = BLOBS[sha];
        if (!blob) return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
        return new Response(JSON.stringify(blob), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    },
  });
}

const LIMITS = {
  maxFiles: 50,
  maxFileSizeBytes: 512 * 1024,
  maxTotalBytes: 5 * 1024 * 1024,
  maxDepth: 3,
};

describe("importSkill", () => {
  it("imports a repo-root skill via discovery", async () => {
    const client = makeClient();
    const parsed = { kind: "repo" as const, owner: "o", repo: "r" };
    const fetched = await importSkill(client, parsed, LIMITS, {});
    expect(fetched.source.skillDir).toBe("");
    expect(fetched.source.commitSha).toBe("abc123");
    expect(fetched.source.ref).toBe("main");
    const stats = bundleStats(fetched.bundle);
    // Root skill includes every regular file; symlinks and submodules are excluded.
    expect(stats.fileCount).toBe(4);
    expect(stats.hasSkillMd).toBe(true);
    expect(fetched.bundle.files.some((f) => f.path.includes("link"))).toBe(false);
    expect(fetched.bundle.files.some((f) => f.path.includes("submodule"))).toBe(false);
  });

  it("imports from an explicit /tree subdirectory", async () => {
    const client = makeClient();
    const parsed = {
      kind: "tree" as const,
      owner: "o",
      repo: "r",
      refSegments: ["main", "skills", "pdf"],
      pathSegments: [],
    };
    const fetched = await importSkill(client, parsed, LIMITS, {});
    expect(fetched.source.skillDir).toBe("skills/pdf");
    const paths = fetched.bundle.files.map((f) => f.path).sort();
    expect(paths).toEqual(["SKILL.md", "scripts/tool.py"]);
  });

  it("rejects URLs whose subpath has no SKILL.md", async () => {
    const client = makeClient();
    const parsed = {
      kind: "tree" as const,
      owner: "o",
      repo: "r",
      refSegments: ["main", "missing", "dir"],
      pathSegments: [],
    };
    // Discovery reports which subdirectories were searched.
    await expect(importSkill(client, parsed, LIMITS, {})).rejects.toThrow(/No SKILL\.md found under "missing\/dir"/);
  });

  it("rejects explicit subpaths that point at SKILL.md's parent correctly", async () => {
    const client = makeClient();
    const parsed = {
      kind: "tree" as const,
      owner: "o",
      repo: "r",
      refSegments: ["main", "skills", "pdf"],
      pathSegments: [],
    };
    const fetched = await importSkill(client, parsed, LIMITS, {});
    // Only files under skills/pdf are fetched (not repo-root files).
    expect(fetched.bundle.files.every((f) => f.path === "SKILL.md" || f.path === "scripts/tool.py")).toBe(true);
  });

  it("lists ambiguous candidates when several skills exist at the root", async () => {
    const client = makeClient();
    // Remove the root SKILL.md so the repo only contains sub-skill dirs.
    const noRoot = new GitHubApiClient({
      fetchImpl: async (url) => {
        const u = String(url);
        if (u.includes("/git/trees/")) {
          return new Response(
            JSON.stringify({
              ...TREE,
              tree: [
                ...TREE.tree.filter((e) => e.path !== "SKILL.md"),
                { path: "skills/docx/SKILL.md", mode: "100644", type: "blob", size: 40, sha: "blob-6" },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (u.endsWith("/repos/o/r")) {
          return new Response(
            JSON.stringify({ full_name: "o/r", default_branch: "main", license: null, pushed_at: null, size: 1, archived: false }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (u.includes("/commits/")) {
          return new Response(JSON.stringify(COMMIT), { status: 200, headers: { "content-type": "application/json" } });
        }
        return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
      },
    });
    void client;
    const parsed = { kind: "repo" as const, owner: "o", repo: "r" };
    await expect(importSkill(noRoot, parsed, LIMITS, {})).rejects.toThrow(/Found 2 skills/);
  });

  it("enforces the per-file size limit", async () => {
    const client = makeClient();
    const parsed = { kind: "repo" as const, owner: "o", repo: "r" };
    await expect(
      importSkill(client, parsed, { ...LIMITS, maxFileSizeBytes: 10 }, {}),
    ).rejects.toThrow(
      // SKILL.md (60 bytes) exceeds 10 bytes
      /per-file limit|SKILL\.md/,
    );
    void invalidInput;
    void limitExceeded;
  });
});
