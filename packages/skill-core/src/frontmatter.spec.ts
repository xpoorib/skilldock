import { describe, expect, it } from "vitest";
import { parseSkillMd, requireSkillFrontmatter, skillNameSchema } from "./frontmatter.js";

const VALID = `---
name: frontend-design
description: Guidance for distinctive visual design when building UI.
license: Complete terms in LICENSE.txt
version: 1.2.0
---

# Frontend Design

Make deliberate, opinionated choices.
`;

describe("parseSkillMd", () => {
  it("parses valid frontmatter", () => {
    const { result } = parseSkillMd(VALID);
    expect(result!.frontmatter.name).toBe("frontend-design");
    expect(result!.frontmatter.description).toContain("distinctive");
    expect(result!.frontmatter.version).toBe("1.2.0");
    expect(result!.body).toContain("# Frontend Design");
    expect(result!.unknownKeys).toEqual([]);
  });

  it("reports unknown frontmatter keys", () => {
    const { result } = parseSkillMd(
      `---
name: skill
description: A skill.
future-field: something
---
body`,
    );
    expect(result!.unknownKeys).toEqual(["future-field"]);
  });

  it("rejects invalid names", () => {
    const bad = `---
name: Bad Name!
description: desc
---
body`;
    const { issues } = parseSkillMd(bad);
    expect(issues?.some((i) => i.field === "name")).toBe(true);
    expect(skillNameSchema.safeParse("UPPER").success).toBe(false);
    expect(skillNameSchema.safeParse("ok-name-2").success).toBe(true);
  });

  it("requires description", () => {
    const { issues } = parseSkillMd("---\nname: skill\n---\nbody");
    expect(issues?.some((i) => i.field === "description")).toBe(true);
  });

  it("throws on broken YAML", () => {
    expect(() => parseSkillMd("---\nname: [unclosed\n---\nbody")).toThrow(/YAML/);
  });

  it("requireSkillFrontmatter throws a typed validation error", () => {
    expect(() => requireSkillFrontmatter("---\nname: skill\n---\n")).toThrow(/description/);
  });
});
