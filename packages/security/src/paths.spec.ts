import { describe, expect, it } from "vitest";
import { assertPathInside, isPathInside, validateRelativePath } from "./paths.js";
import { SkillDockError } from "./errors.js";

describe("validateRelativePath", () => {
  it("accepts and normalizes safe relative paths", () => {
    expect(validateRelativePath("SKILL.md")).toBe("SKILL.md");
    expect(validateRelativePath("references/design.md")).toBe("references/design.md");
    expect(validateRelativePath("scripts/a/b/c.sh")).toBe("scripts/a/b/c.sh");
  });

  it("rejects absolute paths", () => {
    expect(() => validateRelativePath("/etc/passwd")).toThrow(SkillDockError);
    expect(() => validateRelativePath("/etc/passwd")).toThrow(/relative/);
  });

  it("rejects traversal segments", () => {
    for (const p of ["../etc/passwd", "skills/../../etc/passwd", "a/..", "..", "."]) {
      expect(() => validateRelativePath(p), p).toThrow(SkillDockError);
    }
  });

  it("rejects backslashes and double slashes", () => {
    expect(() => validateRelativePath("a\\b.md")).toThrow(/backslash/);
    expect(() => validateRelativePath("a//b.md")).toThrow(/double slash/);
  });

  it("rejects drive letters and UNC paths", () => {
    expect(() => validateRelativePath("C:/secrets.md")).toThrow(/drive/);
    expect(() => validateRelativePath("\\\\server\\share")).toThrow(/backslash|UNC/);
  });

  it("rejects control characters and null bytes", () => {
    expect(() => validateRelativePath("a\u0000b.md")).toThrow(/control/);
    expect(() => validateRelativePath("a\nb.md")).toThrow(/control/);
  });

  it("rejects over-long paths", () => {
    expect(() => validateRelativePath("a".repeat(600))).toThrow(/maximum length/);
  });
});

describe("assertPathInside", () => {
  it("allows paths inside the base", () => {
    expect(assertPathInside("references", "references/design.md")).toBe("references/design.md");
  });

  it("rejects escaping paths", () => {
    expect(() => assertPathInside("references", "../secrets.md")).toThrow(SkillDockError);
    expect(isPathInside("references", "references/x.md")).toBe(true);
    expect(isPathInside("references", "other/x.md")).toBe(false);
  });
});
