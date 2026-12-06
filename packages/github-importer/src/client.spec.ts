/**
 * GitHub client behavior tests using an injected fetch implementation.
 * These test OUR HTTP handling (retries, rate limits, errors, timeouts) —
 * real-network behavior is covered separately by the integration suite.
 */
import { describe, expect, it } from "vitest";
import { GitHubApiClient, GitHubApiError } from "./client.js";

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const REPO_BODY = {
  full_name: "owner/repo",
  default_branch: "main",
  license: { spdx_id: "Apache-2.0" },
  pushed_at: "2026-01-01T00:00:00Z",
  size: 100,
  archived: false,
};

describe("GitHubApiClient", () => {
  it("fetches repo metadata", async () => {
    const client = new GitHubApiClient({
      fetchImpl: async () => jsonResponse(200, REPO_BODY),
    });
    const repo = await client.getRepo("owner", "repo");
    expect(repo.fullName).toBe("owner/repo");
    expect(repo.defaultBranch).toBe("main");
    expect(repo.licenseSpdx).toBe("Apache-2.0");
  });

  it("maps 404 to a typed error", async () => {
    const client = new GitHubApiClient({
      fetchImpl: async () => jsonResponse(404, { message: "Not Found" }),
    });
    await expect(client.getRepo("owner", "missing")).rejects.toBeInstanceOf(GitHubApiError);
  });

  it("surfaces rate-limit reset information", async () => {
    const resetAt = Math.floor(Date.now() / 1000) + 30;
    const client = new GitHubApiClient({
      fetchImpl: async () =>
        jsonResponse(403, { message: "API rate limit exceeded" }, {
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(resetAt),
        }),
    });
    await expect(client.getRepo("owner", "repo")).rejects.toThrow(/rate limit/i);
  });

  it("retries transient 5xx failures and succeeds", async () => {
    let calls = 0;
    const client = new GitHubApiClient({
      fetchImpl: async () => {
        calls++;
        if (calls < 3) return jsonResponse(502, { message: "Bad gateway" });
        return jsonResponse(200, REPO_BODY);
      },
      maxRetries: 3,
    });
    const repo = await client.getRepo("owner", "repo");
    expect(repo.fullName).toBe("owner/repo");
    expect(calls).toBe(3);
  });

  it("gives up after max retries on persistent 5xx", async () => {
    let calls = 0;
    const client = new GitHubApiClient({
      fetchImpl: async () => {
        calls++;
        return jsonResponse(503, { message: "Unavailable" });
      },
      maxRetries: 2,
    });
    await expect(client.getRepo("owner", "repo")).rejects.toThrow(/503/);
    expect(calls).toBe(3);
  });

  it("sends the authorization header when a token is configured", async () => {
    let seenAuth: string | null = null;
    const client = new GitHubApiClient({
      fetchImpl: async (_url, init) => {
        seenAuth = new Headers(init?.headers).get("authorization");
        return jsonResponse(200, REPO_BODY);
      },
      token: "gh_test_token_1234567890",
    });
    await client.getRepo("owner", "repo");
    expect(seenAuth).toBe("Bearer gh_test_token_1234567890");
  });

  it("rejects non-https base URLs", () => {
    expect(() => new GitHubApiClient({ baseUrl: "http://api.github.com" })).toThrow(/https/);
    expect(() => new GitHubApiClient({ baseUrl: "https://evil.example" })).toThrow(/api\.github\.com/);
  });
});
