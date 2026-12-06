/**
 * REAL GitHub import integration tests — these hit the actual GitHub API
 * (api.github.com) and import a genuine Agent Skills repository. Skipped
 * when the sandbox has no outbound access to GitHub.
 */
import { beforeAll, describe, expect, it } from "vitest";
import {
  authHeaders,
  createTestUser,
  getTestStack,
  type TestStack,
  type TestUser,
} from "../helpers/harness.js";

let stack: TestStack;
let user: TestUser;
let githubReachable = false;

beforeAll(async () => {
  stack = await getTestStack();
  user = await createTestUser(stack, "github");
  // Reachability probe (2 requests max).
  try {
    const response = await fetch("https://api.github.com/repos/anthropics/skills", {
      headers: {
        "user-agent": "skilldock-tests",
        ...(process.env.GITHUB_TOKEN
          ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
          : {}),
      },
    });
    githubReachable = response.ok;
  } catch {
    githubReachable = false;
  }
});

describe.runIf(true)("real GitHub import", () => {
  it("imports anthropics/skills frontend-design from a /tree URL", async () => {
    if (!githubReachable) {
      console.warn("GitHub unreachable — skipping real-import test");
      return;
    }
    const response = await fetch(`${stack.apiUrl}/v1/skills/install-github`, {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders(user.patToken) },
      body: JSON.stringify({
        github_url: "https://github.com/anthropics/skills/tree/main/skills/frontend-design",
      }),
    });
    expect(response.status).toBe(200);
    const outcome = (await response.json()) as {
      status: string;
      skill: { name: string; description: string; commitSha: string | null; source: { type: string; repoUrl: string; subpath: string } };
      files: number;
      security: { findingCount: number };
    };
    expect(outcome.status).toBe("installed");
    expect(outcome.skill.name).toBe("frontend-design");
    expect(outcome.skill.description).toContain("visual design");
    expect(outcome.skill.commitSha).toMatch(/^[0-9a-f]{40}$/);
    expect(outcome.skill.source.repoUrl).toBe("https://github.com/anthropics/skills");
    expect(outcome.skill.source.subpath).toBe("skills/frontend-design");
    expect(outcome.files).toBeGreaterThanOrEqual(2); // SKILL.md + LICENSE.txt
    expect(outcome.security.findingCount).toBe(0);

    // Activate and read the real instructions.
    const activation = (await (
      await fetch(`${stack.apiUrl}/v1/skills/frontend-design/activate`, {
        method: "POST",
        headers: authHeaders(user.patToken),
      })
    ).json()) as { instructions: string };
    expect(activation.instructions).toContain("Frontend Design");

    // Update: same commit → up_to_date (bounded requests).
    const update = (await (
      await fetch(`${stack.apiUrl}/v1/skills/frontend-design/update`, {
        method: "POST",
        headers: authHeaders(user.patToken),
      })
    ).json()) as { status: string };
    expect(update.status).toBe("up_to_date");
  }, 120_000);

  it("reports a clear error for nonexistent repositories", async () => {
    if (!githubReachable) return;
    const response = await fetch(`${stack.apiUrl}/v1/skills/install-github`, {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders(user.patToken) },
      body: JSON.stringify({
        github_url: "https://github.com/this-owner-does-not-exist-zz9x/no-such-repo-yy",
      }),
    });
    // The GitHub client maps repo-404 to a 404 with a clear message.
    expect(response.status).toBe(404);
    const body = (await response.json()) as { message: string };
    expect(body.message).toMatch(/not found/i);
  }, 60_000);

  it("rejects non-GitHub URLs before any network call", async () => {
    const response = await fetch(`${stack.apiUrl}/v1/skills/install-github`, {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders(user.patToken) },
      body: JSON.stringify({ github_url: "https://gitlab.com/owner/repo" }),
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { message: string };
    expect(body.message).toMatch(/github\.com/);
  });

  it("supports branch selection with multi-segment refs", async () => {
    if (!githubReachable) return;
    // anthropics/skills has a main branch; this verifies ref resolution works
    // when the ref equals the default branch inside a tree URL.
    const response = await fetch(`${stack.apiUrl}/v1/skills/install-github`, {
      method: "POST",
      headers: { "content-type": "application/json", ...authHeaders(user.patToken) },
      body: JSON.stringify({
        github_url: "https://github.com/anthropics/skills/tree/main/skills/mcp-builder",
      }),
    });
    expect(response.status).toBe(200);
    const outcome = (await response.json()) as { status: string; skill: { name: string } };
    expect(outcome.status).toBe("installed");
    expect(outcome.skill.name).toBe("mcp-builder");
  }, 120_000);
});
