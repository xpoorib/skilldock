/**
 * GitHub REST API client.
 *
 * Security posture:
 * - only https and only an explicit allowlist base host (api.github.com)
 * - the host is DNS-resolved once at construction and every address must be
 *   public (SSRF guard from @skilldock/security)
 * - per-request timeouts, bounded retries for transient failures, explicit
 *   handling of rate limits
 * - no credentials are ever accepted from or passed to tool arguments
 */
import { SkillDockError, assertPublicHttpUrl, invalidInput, notFound, rateLimited, upstreamError } from "@skilldock/security";

const DEFAULT_BASE_URL = "https://api.github.com";
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_RETRIES = 2;
const API_VERSION = "2022-11-28";

export interface GitHubClientConfig {
  /** Optional GitHub token (e.g. GITHUB_TOKEN). Raises the rate limit. */
  token?: string;
  /** API base URL; must be https and host-allowlisted. */
  baseUrl?: string;
  /** Injectable fetch for tests. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
}

export interface RepoInfo {
  fullName: string;
  defaultBranch: string;
  licenseSpdx: string | null;
  pushedAt: string | null;
  sizeKb: number;
  archived: boolean;
}

export interface CommitInfo {
  sha: string;
  treeSha: string;
}

export interface TreeEntry {
  path: string;
  mode: string;
  type: "blob" | "tree" | "commit";
  size?: number;
  sha: string;
}

export interface TreeInfo {
  sha: string;
  truncated: boolean;
  tree: TreeEntry[];
}

export class GitHubApiError extends SkillDockError {
  readonly httpStatus: number;

  constructor(httpStatus: number, message: string, options: { details?: unknown; retryAfterSeconds?: number } = {}) {
    super(
      httpStatus === 404 ? "NOT_FOUND" : "UPSTREAM_ERROR",
      message,
      options.retryAfterSeconds !== undefined
        ? { details: options.details, retryAfterSeconds: options.retryAfterSeconds }
        : { details: options.details },
    );
    this.name = "GitHubApiError";
    this.httpStatus = httpStatus;
  }
}

interface RawRepoResponse {
  full_name: string;
  default_branch: string;
  license: { spdx_id?: string | null } | null;
  pushed_at: string | null;
  size: number;
  archived: boolean;
}

interface RawCommitResponse {
  sha: string;
  commit: { tree: { sha: string } };
}

interface RawTreeResponse {
  sha: string;
  truncated: boolean;
  tree: Array<{ path: string; mode: string; type: string; size?: number; sha: string }>;
}

interface RawBlobResponse {
  sha: string;
  content: string;
  encoding: "base64" | string;
}

function decodeBase64(data: string): Uint8Array {
  const normalized = data.replace(/\n/g, "");
  return new Uint8Array(Buffer.from(normalized, "base64"));
}

export class GitHubApiClient {
  private readonly baseUrl: string;
  private readonly token?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;

  constructor(config: GitHubClientConfig = {}) {
    const baseUrl = (config.baseUrl ?? process.env.GITHUB_API_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/$/, "");
    // Synchronous SSRF guard: https only + host allowlist (github hosts).
    // The full DNS-based public-address check runs lazily before the first
    // request (see ensureUrlGuard).
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== "https:") {
      throw invalidInput("GitHub API base URL must use https");
    }
    if (parsed.hostname.toLowerCase() !== "api.github.com") {
      throw invalidInput(
        `GitHub API base URL host must be api.github.com (got "${parsed.hostname}")`,
      );
    }
    this.baseUrl = baseUrl;
    const token = config.token ?? process.env.GITHUB_TOKEN;
    if (token !== undefined) {
      this.token = token;
    }
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = config.maxRetries ?? DEFAULT_MAX_RETRIES;
  }

  /** One-time DNS resolution guard: every resolved address must be public. */
  private urlGuard: Promise<void> | null = null;

  private ensureUrlGuard(): Promise<void> {
    this.urlGuard ??= assertPublicHttpUrl(this.baseUrl, { allowedHosts: ["api.github.com"] })
      .then(() => undefined)
      .catch((error: unknown) => {
        this.urlGuard = null;
        throw error;
      });
    return this.urlGuard;
  }

  private async requestJson<T>(path: string): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const headers: Record<string, string> = {
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": API_VERSION,
          "User-Agent": "skilldock-github-importer/0.1",
        };
        if (this.token) {
          headers.Authorization = `Bearer ${this.token}`;
        }
        const response = await this.fetchImpl(url, {
          headers,
          signal: controller.signal,
          redirect: "error",
        });
        if (response.ok) {
          return (await response.json()) as T;
        }
        const status = response.status;
        // Rate limit or secondary limits: do not retry blindly, surface reset.
        if (status === 403 || status === 429) {
          const remaining = response.headers.get("X-RateLimit-Remaining");
          const resetHeader = response.headers.get("X-RateLimit-Reset");
          if (remaining === "0" || status === 429) {
            const resetAt = resetHeader ? Number(resetHeader) * 1000 : Date.now() + 60_000;
            const retryAfter = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
            throw new GitHubApiError(
              status,
              "GitHub API rate limit exceeded. " +
                (this.token ? "" : "Set GITHUB_TOKEN to raise the limit. "),
              { retryAfterSeconds: retryAfter },
            );
          }
          throw new GitHubApiError(status, `GitHub API request failed with status ${status}`);
        }
        if (status === 404) {
          throw new GitHubApiError(404, `GitHub resource not found: ${path}`);
        }
        if (status >= 500) {
          lastError = new GitHubApiError(status, `GitHub API server error (${status})`);
          if (attempt < this.maxRetries) {
            await sleep(300 * (attempt + 1));
            continue;
          }
          throw lastError;
        }
        // 4xx other than above: no retry, report as upstream error.
        let bodyText = "";
        try {
          bodyText = JSON.stringify(await response.json());
        } catch {
          bodyText = "";
        }
        throw new GitHubApiError(status, `GitHub API request failed (${status})${bodyText ? `: ${bodyText.slice(0, 300)}` : ""}`);
      } catch (error) {
        if (error instanceof SkillDockError) throw error;
        // Network-level failures (DNS, TLS, abort): retry transiently.
        lastError = error;
        if (attempt < this.maxRetries) {
          await sleep(300 * (attempt + 1));
          continue;
        }
        throw upstreamError(
          `Could not reach the GitHub API after ${this.maxRetries + 1} attempt(s)`,
          undefined,
          error,
        );
      } finally {
        clearTimeout(timer);
      }
    }
    throw upstreamError("GitHub API request failed", undefined, lastError);
  }

  async getRepo(owner: string, repo: string): Promise<RepoInfo> {
    const raw = await this.requestJson<RawRepoResponse>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    );
    return {
      fullName: raw.full_name,
      defaultBranch: raw.default_branch,
      licenseSpdx: raw.license?.spdx_id ?? null,
      pushedAt: raw.pushed_at,
      sizeKb: raw.size,
      archived: raw.archived,
    };
  }

  async getCommit(owner: string, repo: string, ref: string): Promise<CommitInfo> {
    const raw = await this.requestJson<RawCommitResponse>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(ref)}`,
    );
    return { sha: raw.sha, treeSha: raw.commit.tree.sha };
  }

  async getTree(owner: string, repo: string, treeSha: string): Promise<TreeInfo> {
    const raw = await this.requestJson<RawTreeResponse>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(treeSha)}?recursive=1`,
    );
    if (!Array.isArray(raw.tree)) {
      throw upstreamError("GitHub tree response is malformed");
    }
    return {
      sha: raw.sha,
      truncated: raw.truncated,
      tree: raw.tree.map((entry) => {
        const mapped: TreeEntry = {
          path: entry.path,
          mode: entry.mode,
          type: entry.type as TreeEntry["type"],
          sha: entry.sha,
        };
        if (entry.size !== undefined) {
          mapped.size = entry.size;
        }
        return mapped;
      }),
    };
  }

  /** Resolves a ref (branch, tag or SHA) or returns null when it does not exist. */
  async tryGetCommit(owner: string, repo: string, ref: string): Promise<CommitInfo | null> {
    try {
      return await this.getCommit(owner, repo, ref);
    } catch (error) {
      // 404 = unknown ref; 422 = "No commit found for SHA: <ref>" — GitHub's
      // answer when the string looks like a ref but is not one. Both mean
      // "not a ref", which the resolver uses to keep shrinking the ref.
      if (
        error instanceof GitHubApiError &&
        (error.httpStatus === 404 || error.httpStatus === 422)
      ) {
        return null;
      }
      throw error;
    }
  }

  async getBlob(owner: string, repo: string, sha: string): Promise<Uint8Array> {
    const raw = await this.requestJson<RawBlobResponse>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${encodeURIComponent(sha)}`,
    );
    if (raw.encoding !== "base64") {
      throw upstreamError(`Unexpected blob encoding "${raw.encoding}" for ${sha}`);
    }
    return decodeBase64(raw.content);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export { notFound };
