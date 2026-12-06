import { describe, expect, it } from "vitest";
import { findSkillDirs } from "./discover.js";
import type { TreeEntry } from "./client.js";

function entry(path: string, type: TreeEntry["type"] = "blob", mode = "100644"): TreeEntry {
  return { path, type, mode, sha: `sha-${path}` };
}

describe("findSkillDirs", () => {
  const tree: TreeEntry[] = [
    entry("SKILL.md"),
    entry("README.md"),
    entry("skills/frontend-design/SKILL.md"),
    entry("skills/frontend-design/references/style.md"),
    entry("skills/pdf/SKILL.md"),
    entry("skills/deep/nested/too-far/SKILL.md"),
    entry("not-a-skill/SKILL.md".replace("SKILL.md", "notes.md")),
    entry("symlink/SKILL.md", "blob", "120000"),
  ];

  it("an exact root SKILL.md wins over nested candidates", () => {
    const result = findSkillDirs(tree, { subpath: "" });
    expect(result.exactMatch).toBe(true);
    expect(result.skillDirs).toEqual([""]);
  });

  it("prefers the exact subpath match", () => {
    const result = findSkillDirs(tree, { subpath: "skills/pdf" });
    expect(result.exactMatch).toBe(true);
    expect(result.skillDirs).toEqual(["skills/pdf"]);
  });

  it("lists nested candidates when the subpath itself has no SKILL.md", () => {
    const result = findSkillDirs(
      [
        entry("outer/inner-one/SKILL.md"),
        entry("outer/inner-two/SKILL.md"),
        entry("outer/deep/a/b/too-far/SKILL.md"),
      ],
      { subpath: "outer" },
    );
    expect(result.exactMatch).toBe(false);
    expect(result.skillDirs).toEqual(["outer/inner-one", "outer/inner-two"]);
  });

  it("rejects symlinks as skill files", () => {
    expect(() => findSkillDirs([entry("symlink/SKILL.md", "blob", "120000")], { subpath: "" })).toThrow();
  });

  it("errors with guidance when nothing found", () => {
    expect(() => findSkillDirs([entry("README.md")], { subpath: "" })).toThrow(/No SKILL\.md found/);
    expect(() => findSkillDirs([entry("skills/x/SKILL.md")], { subpath: "skills/y" })).toThrow(
      /No SKILL\.md found under/,
    );
  });
});
