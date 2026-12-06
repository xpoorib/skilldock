/**
 * GitHub URL parsing and SSRF guards.
 *
 * Supported URL shapes (the same ones users paste from the browser):
 *   https://github.com/{owner}/{repo}
 *   https://github.com/{owner}/{repo}/tree/{ref}[/{subpath}]
 *   https://github.com/{owner}/{repo}/blob/{ref}/{subpath}
 *
 * The `ref` of a tree/blob URL may itself contain slashes (e.g. a branch named
 * `feature/skills`). The raw path segments are returned and resolved against
 * the GitHub API by the importer (see @skilldock/github-importer).
 */
import * as dnsPromises from "node:dns/promises";
import { invalidInput, forbidden } from "./errors.js";

export const GITHUB_HOSTS = new Set(["github.com", "www.github.com"]);

export interface ParsedGitHubUrl {
  kind: "repo" | "tree" | "blob";
  owner: string;
  repo: string;
  /** Raw ref segments (1..3), resolved by the importer via the API. */
  refSegments?: string[];
  /** Remaining path segments after the ref (may be empty for /tree/ref). */
  pathSegments?: string[];
}

const OWNER_REPO_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;

function isUnsafeSegment(segment: string): boolean {
  return (
    segment.length === 0 ||
    segment === "." ||
    segment === ".." ||
    segment.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(segment)
  );
}

export function parseGitHubUrl(input: string): ParsedGitHubUrl {
  if (typeof input !== "string" || input.trim().length === 0) {
    throw invalidInput("GitHub URL must be a non-empty string");
  }
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw invalidInput(`"${input.slice(0, 200)}" is not a valid URL`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw invalidInput("GitHub URL must use http(s)");
  }
  const host = url.hostname.toLowerCase();
  if (!GITHUB_HOSTS.has(host)) {
    throw invalidInput(`Only github.com URLs are supported, got "${host}"`);
  }
  if (url.username || url.password) {
    throw invalidInput("GitHub URL must not contain credentials");
  }
  const segments = url.pathname
    .split("/")
    .filter((s) => s.length > 0)
    .map((s) => {
      let decoded = s;
      try {
        decoded = decodeURIComponent(s);
      } catch {
        throw invalidInput("GitHub URL path contains invalid percent-encoding");
      }
      // Decoding can introduce new separators/dot-segments: validate again.
      if (decoded.includes("/") || decoded.includes("\\")) {
        throw invalidInput("GitHub URL path contains invalid segments");
      }
      return decoded;
    });
  if (segments.length < 2) {
    throw invalidInput("GitHub URL must point at a repository: github.com/{owner}/{repo}");
  }
  const [ownerRaw, repoRaw, kindRaw, ...rest] = segments;
  if (!ownerRaw || isUnsafeSegment(ownerRaw) || !OWNER_REPO_RE.test(ownerRaw)) {
    throw invalidInput(`Invalid repository owner in URL`);
  }
  if (!repoRaw || isUnsafeSegment(repoRaw) || !OWNER_REPO_RE.test(repoRaw)) {
    throw invalidInput(`Invalid repository name in URL`);
  }
  const repo = repoRaw.replace(/\.git$/i, "");
  if (rest.some(isUnsafeSegment) || rest.length > 64) {
    throw invalidInput("GitHub URL path contains invalid segments");
  }

  if (kindRaw === undefined) {
    return { kind: "repo", owner: ownerRaw, repo };
  }
  if (kindRaw === "tree" || kindRaw === "blob") {
    if (rest.length === 0) {
      throw invalidInput(`"${kindRaw}" URLs must include a ref, e.g. /${kindRaw}/main`);
    }
    if (kindRaw === "blob") {
      // A blob URL points at a single file; only SKILL.md blobs are useful.
      if (rest[rest.length - 1] !== "SKILL.md") {
        throw invalidInput(
          'Blob URLs are only supported when they point at a SKILL.md file; use /tree/ URLs for skill directories',
        );
      }
      return {
        kind: "blob",
        owner: ownerRaw,
        repo,
        refSegments: rest.slice(0, -1),
        pathSegments: rest.slice(0, -1).concat(["SKILL.md"]),
      };
    }
    return {
      kind: "tree",
      owner: ownerRaw,
      repo,
      refSegments: rest,
      pathSegments: [],
    };
  }
  throw invalidInput(
    `Unsupported GitHub URL path "/${kindRaw}". Use the repository root or a /tree/{ref}/{path} URL`,
  );
}

/**
 * Resolves `refSegments` + `pathSegments` into a concrete ref and subpath.
 * Strategy: try 1, 2, then 3 segments as the ref via `probe(ref)`, and use the
 * remaining segments as the subpath.
 */
export async function resolveRefAndPath(
  refSegments: readonly string[],
  pathSegments: readonly string[],
  probe: (ref: string) => Promise<boolean>,
): Promise<{ ref: string; subpath: string }> {
  for (let take = Math.min(3, refSegments.length); take >= 1; take--) {
    const ref = refSegments.slice(0, take).join("/");
    if (await probe(ref)) {
      const remaining = [...refSegments.slice(take), ...pathSegments];
      return { ref, subpath: remaining.join("/") };
    }
  }
  throw invalidInput(
    `Could not resolve ref from URL path "${refSegments.join("/")}/${pathSegments.join("/")}"`,
  );
}

// ---------------------------------------------------------------------------
// SSRF guards
// ---------------------------------------------------------------------------

const BLOCKED_V4_RANGES: Array<[string, number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 5],
  ["255.255.255.255", 32],
];

const BLOCKED_V6 = [
  "::", // unspecified
  "::1", // loopback
  "fc00::", // unique local, /7 handled below
  "fe80::", // link local
  "2001:db8::", // documentation
  "ff00::", // multicast
];

function v4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    value = value * 256 + n;
  }
  return value;
}

function ipv6ToBigInt(ip: string): bigint | null {
  let value = 0n;
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const expand = (part: string): bigint | null => {
    let groupValue = 0n;
    if (part === "") return 0n;
    const groups = part.split(":");
    if (groups.length > 4) return null;
    for (const g of groups) {
      if (!/^[0-9A-Fa-f]{1,4}$/.test(g)) return null;
      groupValue = (groupValue << 16n) | BigInt(parseInt(g, 16));
    }
    return groupValue;
  };
  if (halves.length === 1) {
    const v = expand(halves[0] ?? "");
    return v;
  }
  const left = expand(halves[0] ?? "") ?? 0n;
  const right = expand(halves[1] ?? "") ?? 0n;
  const leftGroups = (halves[0] ?? "").split(":").filter((g) => g !== "").length;
  const rightGroups = (halves[1] ?? "").split(":").filter((g) => g !== "").length;
  if (leftGroups + rightGroups > 7) return null;
  // Left groups align to the top of the address; the right half already
  // occupies the low bits.
  value = (left << BigInt(16 * (8 - leftGroups))) | right;
  return value;
}

function isPrivateIPv4(ip: string): boolean {
  const value = v4ToInt(ip);
  if (value === null) return false;
  for (const [base, bits] of BLOCKED_V4_RANGES) {
    const baseValue = v4ToInt(base);
    if (baseValue === null) continue;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    if ((value & mask) === (baseValue & mask)) return true;
  }
  return false;
}

function isPrivateIPv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  // v4-mapped / v4-translated addresses: evaluate the embedded IPv4 part.
  const v4Mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4Mapped) return isPrivateIPv4(v4Mapped[1] ?? "");
  for (const blocked of BLOCKED_V6) {
    if (lower === blocked) return true;
  }
  const value = ipv6ToBigInt(lower);
  if (value === null) return false;
  const inCidr = (base: string, bits: number): boolean => {
    const baseValue = ipv6ToBigInt(base);
    if (baseValue === null) return false;
    const mask = bits === 0 ? 0n : ((1n << BigInt(bits)) - 1n) << BigInt(128 - bits);
    return (value & mask) === (baseValue & mask);
  };
  return (
    inCidr("fc00::", 7) ||
    inCidr("fe80::", 10) ||
    inCidr("2001:db8::", 32) ||
    inCidr("ff00::", 8) ||
    inCidr("::", 128)
  );
}

/** True when the address is a loopback/private/link-local/otherwise-unsafe IP. */
export function isPrivateAddress(ip: string): boolean {
  return ip.includes(":") ? isPrivateIPv6(ip) : isPrivateIPv4(ip);
}

export interface UrlGuardOptions {
  allowHttp?: boolean;
  allowedHosts?: readonly string[];
  /** Skip DNS resolution (used when the caller has already allowlisted a host). */
  skipDnsCheck?: boolean;
}

/**
 * Validates that a URL is a public http(s) URL: correct scheme, no userinfo,
 * no explicit private IP literal and (unless skipped) DNS resolving only to
 * public addresses. This is defense in depth for any future outbound URL
 * fetching; the GitHub importer additionally allowlists api.github.com.
 */
export async function assertPublicHttpUrl(raw: string, options: UrlGuardOptions = {}): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw invalidInput(`"${raw.slice(0, 200)}" is not a valid URL`);
  }
  const scheme = url.protocol.replace(":", "");
  const httpAllowed = options.allowHttp === true;
  if (scheme !== "https" && !(scheme === "http" && httpAllowed)) {
    throw forbidden(`Only https URLs are allowed (got ${scheme})`);
  }
  if (url.username || url.password) {
    throw forbidden("URLs with embedded credentials are not allowed");
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (options.allowedHosts && !options.allowedHosts.includes(host)) {
    throw forbidden(`Host "${host}" is not in the allowlist`);
  }
  if (!options.skipDnsCheck) {
    const records = await dnsPromises.lookup(host, { all: true, verbatim: true }).catch(() => null);
    if (!records || records.length === 0) {
      throw forbidden(`Host "${host}" could not be resolved`);
    }
    for (const record of records) {
      if (isPrivateAddress(record.address)) {
        throw forbidden(`Host "${host}" resolves to a private address (${record.address})`);
      }
    }
  }
  return url;
}
