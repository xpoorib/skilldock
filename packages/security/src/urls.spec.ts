import { describe, expect, it } from "vitest";
import {
  assertPublicHttpUrl,
  isPrivateAddress,
  parseGitHubUrl,
  resolveRefAndPath,
} from "./urls.js";

describe("parseGitHubUrl", () => {
  it("parses repository URLs", () => {
    expect(parseGitHubUrl("https://github.com/owner/repo")).toEqual({
      kind: "repo",
      owner: "owner",
      repo: "repo",
    });
    expect(parseGitHubUrl("https://github.com/owner/repo.git").repo).toBe("repo");
    expect(parseGitHubUrl("http://www.github.com/owner/repo").repo).toBe("repo");
  });

  it("parses tree URLs with ref and subpath", () => {
    const parsed = parseGitHubUrl("https://github.com/anthropics/skills/tree/main/skills/pdf");
    expect(parsed.kind).toBe("tree");
    expect(parsed.owner).toBe("anthropics");
    expect(parsed.repo).toBe("skills");
    // Segments after /tree/ are kept raw; the importer resolves ref vs path.
    expect(parsed.refSegments).toEqual(["main", "skills", "pdf"]);
    expect(parsed.pathSegments).toEqual([]);
  });

  it("keeps multi-segment refs for resolution", () => {
    const parsed = parseGitHubUrl("https://github.com/o/r/tree/feature/skills/my-skill");
    expect(parsed.refSegments).toEqual(["feature", "skills", "my-skill"]);
  });

  it("accepts SKILL.md blob URLs only", () => {
    const parsed = parseGitHubUrl("https://github.com/o/r/blob/main/SKILL.md");
    expect(parsed.kind).toBe("blob");
    expect(parseGitHubUrl("https://github.com/o/r/tree/main/sub")!.kind).toBe("tree");
    expect(() => parseGitHubUrl("https://github.com/o/r/blob/main/README.md")).toThrow(/SKILL\.md/);
  });

  it("rejects non-github hosts", () => {
    expect(() => parseGitHubUrl("https://gitlab.com/o/r")).toThrow(/github\.com/);
    expect(() => parseGitHubUrl("https://github.com.evil.com/o/r")).toThrow(/github\.com/);
  });

  it("rejects traversal and credentials", () => {
    expect(() => parseGitHubUrl("https://user:pass@github.com/o/r")).toThrow(/credentials/);
    // Browsers normalize literal ../ and %2e%2e dot-segments away, but an
    // encoded slash inside a segment survives normalization and must be
    // rejected after decoding.
    expect(() => parseGitHubUrl("https://github.com/o/r/tree/main/%2e%2e%2fsecret")).toThrow(/invalid segments/);
    expect(() => parseGitHubUrl("https://github.com/o/r/tree/main/x%2F%2e%2e")).toThrow(/invalid segments/);
    // Literal ../ is normalized away by URL parsing and yields an invalid URL.
    expect(() => parseGitHubUrl("https://github.com/..")).toThrow();
    expect(() => parseGitHubUrl("https://github.com/o")).toThrow(/owner/);
  });

  it("rejects unsupported schemes", () => {
    expect(() => parseGitHubUrl("ftp://github.com/o/r")).toThrow(/http/);
  });
});

describe("resolveRefAndPath", () => {
  it("prefers the longest ref that exists", async () => {
    const probes = new Set(["main", "feature/skills"]);
    const result = await resolveRefAndPath(
      ["feature", "skills", "my-skill"],
      [],
      async (ref) => probes.has(ref),
    );
    expect(result.ref).toBe("feature/skills");
    expect(result.subpath).toBe("my-skill");
  });

  it("falls back to single-segment refs", async () => {
    const result = await resolveRefAndPath(["main", "sub"], ["x.md"], async (ref) => ref === "main");
    expect(result.ref).toBe("main");
    expect(result.subpath).toBe("sub/x.md");
  });

  it("errors when no ref matches", async () => {
    await expect(resolveRefAndPath(["a", "b"], [], async () => false)).rejects.toThrow(/Could not resolve ref/);
  });
});

describe("isPrivateAddress", () => {
  it("flags loopback, private and link-local ranges", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.1.1", "172.16.0.9", "172.31.255.1", "169.254.1.1", "0.0.0.0", "100.64.1.1"]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    expect(isPrivateAddress("172.32.0.1")).toBe(false);
    expect(isPrivateAddress("8.8.8.8")).toBe(false);
  });

  it("flags IPv6 loopback and local ranges", () => {
    expect(isPrivateAddress("::1")).toBe(true);
    expect(isPrivateAddress("fc00::1")).toBe(true);
    expect(isPrivateAddress("fe80::1")).toBe(true);
    expect(isPrivateAddress("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateAddress("2606:4700::6810:84e5")).toBe(false);
  });
});

describe("assertPublicHttpUrl", () => {
  it("rejects explicit private IP literals", async () => {
    await expect(assertPublicHttpUrl("http://127.0.0.1:8080/x", { allowHttp: true })).rejects.toThrow();
    await expect(assertPublicHttpUrl("http://169.254.169.254/latest/meta-data", { allowHttp: true })).rejects.toThrow();
  });

  it("rejects non-https unless allowed", async () => {
    await expect(assertPublicHttpUrl("http://example.com")).rejects.toThrow(/https/);
    await expect(
      assertPublicHttpUrl("http://example.com", { allowHttp: true, skipDnsCheck: true }),
    ).resolves.toBeInstanceOf(URL);
  });

  it("enforces host allowlists", async () => {
    await expect(
      assertPublicHttpUrl("https://evil.com/x", { allowedHosts: ["api.github.com"], skipDnsCheck: true }),
    ).rejects.toThrow(/allowlist/);
    await expect(
      assertPublicHttpUrl("https://api.github.com/x", { allowedHosts: ["api.github.com"], skipDnsCheck: true }),
    ).resolves.toBeInstanceOf(URL);
  });
});
