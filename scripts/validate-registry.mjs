#!/usr/bin/env node
/**
 * Registry validator: checks registry/index.json structure and the
 * Agent Skills frontmatter constraints for every entry.
 *
 * Usage: node scripts/validate-registry.mjs [path-to-index.json]
 * Exits 1 with a list of problems when invalid.
 */
import { readFile } from "node:fs/promises";
import process from "node:process";

const path = process.argv[2] ?? "registry/index.json";
const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;

function fail(problems) {
  for (const problem of problems) console.error(`✗ ${problem}`);
  console.error(`registry validation FAILED (${problems.length} problem(s))`);
  process.exit(1);
}

const raw = await readFile(path, "utf8");
let data;
try {
  data = JSON.parse(raw);
} catch (error) {
  fail([`invalid JSON: ${error.message}`]);
}

const skills = Array.isArray(data) ? data : data.skills;
if (!Array.isArray(skills) || skills.length === 0) {
  fail(["expected a top-level array of skills or an object with a skills array"]);
}

const problems = [];
const seen = new Set();
skills.forEach((skill, i) => {
  const label = `skills[${i}]`;
  if (typeof skill.name !== "string" || !NAME_RE.test(skill.name)) {
    problems.push(`${label}: name must match ${NAME_RE} (got ${JSON.stringify(skill.name)})`);
  }
  if (seen.has(skill.name)) problems.push(`${label}: duplicate name "${skill.name}"`);
  seen.add(skill.name);
  if (typeof skill.description !== "string" || skill.description.length === 0) {
    problems.push(`${label} (${skill.name}): description is required`);
  } else if (skill.description.length > 1024) {
    problems.push(`${label} (${skill.name}): description exceeds 1024 chars`);
  }
  if (skill.github_url !== undefined) {
    try {
      const url = new URL(skill.github_url);
      if (url.hostname !== "github.com" || url.protocol !== "https:") {
        problems.push(`${label} (${skill.name}): github_url must be an https github.com URL`);
      }
    } catch {
      problems.push(`${label} (${skill.name}): github_url is not a valid URL`);
    }
  }
  if (skill.tags !== undefined && !Array.isArray(skill.tags)) {
    problems.push(`${label} (${skill.name}): tags must be an array`);
  }
});

if (problems.length > 0) fail(problems);
console.log(`registry OK — ${skills.length} skills validated (${path})`);
