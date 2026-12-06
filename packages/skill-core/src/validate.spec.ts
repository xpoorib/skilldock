import { describe, expect, it } from "vitest";
import { createBundle } from "./bundle.js";
import { validateBundle } from "./validate.js";

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function skill(frontmatter: string, body = "Instructions here.") {
  return bytes(`---\n${frontmatter}\n---\n${body}`);
}

describe("validateBundle", () => {
  it("accepts a well-formed skill", () => {
    const bundle = createBundle([
      { path: "SKILL.md", content: skill("name: nice-skill\ndescription: A good skill.") },
      { path: "references/style.md", content: bytes("Style guide") },
      { path: "scripts/check.sh", content: bytes("#!/bin/sh\necho ok") },
      { path: "LICENSE", content: bytes("Apache-2.0") },
    ]);
    const validation = validateBundle(bundle);
    expect(validation.ok).toBe(true);
    expect(validation.errors).toHaveLength(0);
    expect(validation.metadata?.name).toBe("nice-skill");
    expect(validation.stats.fileCount).toBe(4);
  });

  it("fails when SKILL.md is missing", () => {
    const validation = validateBundle(
      createBundle([{ path: "README.md", content: bytes("no skill here") }]),
    );
    expect(validation.ok).toBe(false);
    expect(validation.errors[0]?.code).toBe("MISSING_SKILL_MD");
  });

  it("hints when only the case is wrong", () => {
    const validation = validateBundle(
      createBundle([{ path: "skill.md", content: skill("name: x\ndescription: d") }]),
    );
    expect(validation.ok).toBe(false);
    expect(validation.errors[0]?.message).toContain("exactly \"SKILL.md\"");
  });

  it("fails on invalid frontmatter fields", () => {
    const validation = validateBundle(
      createBundle([{ path: "SKILL.md", content: skill("name: Bad Name\ndescription: d") }]),
    );
    expect(validation.ok).toBe(false);
    expect(validation.errors.some((e) => e.code === "INVALID_FRONTMATTER")).toBe(true);
  });

  it("fails on unsafe paths", () => {
    const validation = validateBundle({
      files: [
        { path: "SKILL.md", content: skill("name: x\ndescription: d") },
        { path: "../escape.md", content: bytes("bad") },
      ],
    });
    expect(validation.ok).toBe(false);
    expect(validation.errors.some((e) => e.code === "UNSAFE_PATH")).toBe(true);
  });

  it("enforces file-count and size limits", () => {
    const files = [
      { path: "SKILL.md", content: skill("name: x\ndescription: d") },
      ...Array.from({ length: 15 }, (_, i) => ({
        path: `references/f${i}.md`,
        content: bytes("content"),
      })),
    ];
    const validation = validateBundle(createBundle(files), {
      limits: { maxFiles: 10, maxFileSizeBytes: 512 * 1024, maxTotalBytes: 5 * 1024 * 1024 },
    });
    expect(validation.errors.some((e) => e.code === "LIMIT_EXCEEDED")).toBe(true);
  });

  it("warns on unexpected top-level entries", () => {
    const validation = validateBundle(
      createBundle([
        { path: "SKILL.md", content: skill("name: x\ndescription: d") },
        { path: "weird.bin", content: bytes("\u0001\u0002\u0003") },
        { path: "custom-dir/thing.txt", content: bytes("thing") },
      ]),
    );
    expect(validation.ok).toBe(true);
    expect(validation.warnings.some((w) => w.code === "UNEXPECTED_ENTRY" && w.path === "weird.bin")).toBe(true);
    expect(validation.warnings.some((w) => w.code === "UNEXPECTED_ENTRY" && w.path?.startsWith("custom-dir/"))).toBe(true);
  });

  it("records unknown frontmatter keys as warnings", () => {
    const validation = validateBundle(
      createBundle([
        { path: "SKILL.md", content: skill("name: x\ndescription: d\nfuture-field: v2") },
      ]),
    );
    expect(validation.ok).toBe(true);
    expect(validation.warnings.some((w) => w.code === "UNKNOWN_FRONTMATTER_KEY")).toBe(true);
  });

  it("preserves metadata passthrough", () => {
    const validation = validateBundle(
      createBundle([
        {
          path: "SKILL.md",
          content: skill(
            "name: x\ndescription: d\nmetadata:\n  author: someone\n  model: sonnet",
          ),
        },
      ]),
    );
    expect(validation.metadata?.metadata).toEqual({ author: "someone", model: "sonnet" });
  });
});
