import { describe, expect, it } from "vitest";
import { bundleStats, createBundle, findFile, loadBundleFromZip } from "./bundle.js";
import { zipSync, strToU8 } from "fflate";
import { SkillDockError } from "@skilldock/security";

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

describe("createBundle", () => {
  it("rejects traversal and duplicate paths", () => {
    expect(() =>
      createBundle([{ path: "../escape.md", content: bytes("x") }]),
    ).toThrow(SkillDockError);
    expect(() =>
      createBundle([
        { path: "a.md", content: bytes("1") },
        { path: "a.md", content: bytes("2") },
      ]),
    ).toThrow(/Duplicate/);
  });

  it("computes stats", () => {
    const bundle = createBundle([
      { path: "SKILL.md", content: bytes("---\nname: x\n---\n") },
      { path: "references/a.md", content: bytes("abc") },
    ]);
    const stats = bundleStats(bundle);
    expect(stats.fileCount).toBe(2);
    expect(stats.hasSkillMd).toBe(true);
    expect(findFile(bundle, "references/a.md")?.content).toEqual(bytes("abc"));
  });
});

describe("loadBundleFromZip", () => {
  it("loads a plain zip with SKILL.md at root", () => {
    const zip = zipSync({
      "SKILL.md": strToU8("---\nname: z\n---\nhi"),
      "references/x.md": strToU8("ref"),
    });
    const { bundle, strippedRoot } = loadBundleFromZip(zip);
    expect(strippedRoot).toBeNull();
    expect(bundle.files.map((f) => f.path).sort()).toEqual(["SKILL.md", "references/x.md"]);
  });

  it("strips a single common root directory", () => {
    const zip = zipSync({
      "my-skill-master/SKILL.md": strToU8("---\nname: z\n---\nhi"),
      "my-skill-master/assets/logo.txt": strToU8("img"),
    });
    const { bundle, strippedRoot } = loadBundleFromZip(zip);
    expect(strippedRoot).toBe("my-skill-master");
    expect(bundle.files.map((f) => f.path).sort()).toEqual(["SKILL.md", "assets/logo.txt"]);
  });

  it("rejects traversal entries inside the archive", () => {
    // Build a zip whose entry name contains a traversal path.
    const zip = zipSync({ "SKILL.md": strToU8("---\nname: z\n---\nhi") });
    const evil = new Uint8Array(zip);
    // fflate would not write such names normally; craft via zipSync with the name:
    const malicious = zipSync({ "../evil.md": strToU8("x") } as Record<string, Uint8Array>);
    void evil;
    expect(() => loadBundleFromZip(malicious)).toThrow(SkillDockError);
  });

  it("rejects oversized files and archives", () => {
    const big = "x".repeat(600 * 1024);
    const zip = zipSync({ "SKILL.md": strToU8("---\nname: z\n---\nhi"), "big.md": strToU8(big) });
    expect(() =>
      loadBundleFromZip(zip, { maxFileSizeBytes: 1024, maxTotalBytes: 1024 * 1024 }),
    ).toThrow(/per-file limit/);
  });

  it("rejects non-zip data", () => {
    expect(() => loadBundleFromZip(bytes("this is not a zip"))).toThrow(/not a valid zip/);
    expect(() => loadBundleFromZip(new Uint8Array(0))).toThrow(/empty/);
  });
});
