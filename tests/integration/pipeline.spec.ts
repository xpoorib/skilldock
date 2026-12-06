/**
 * Install pipeline integration tests: validation, scanning, storage,
 * duplicate handling, uninstall — against real PostgreSQL + filesystem blob
 * storage through the real REST API.
 */
import { beforeAll, describe, expect, it } from "vitest";
import {
  authHeaders,
  createTestUser,
  getTestStack,
  maliciousSkillZip,
  traversalSkillZip,
  validSkillZip,
  zipWithRootDir,
  type TestStack,
  type TestUser,
} from "../helpers/harness.js";

let stack: TestStack;
let user: TestUser;

beforeAll(async () => {
  stack = await getTestStack();
  user = await createTestUser(stack, "pipeline");
});

async function installZip(zip: Uint8Array): Promise<Response> {
  return fetch(`${stack.apiUrl}/v1/skills/install-zip`, {
    method: "POST",
    headers: { "content-type": "application/zip", ...authHeaders(user.patToken) },
    body: Buffer.from(zip),
  });
}

describe("install pipeline", () => {
  it("installs a valid skill and persists all metadata", async () => {
    const response = await installZip(validSkillZip({ name: "greeter" }));
    expect(response.status).toBe(200);
    const outcome = (await response.json()) as {
      status: string;
      skill: { name: string; version: string | null; source: { type: string } };
      files: number;
      fingerprint: string;
      security: { findingCount: number };
    };
    expect(outcome.status).toBe("installed");
    expect(outcome.skill.name).toBe("greeter");
    expect(outcome.skill.version).toBe("1.0.0");
    expect(outcome.skill.source.type).toBe("upload");
    expect(outcome.files).toBe(3);
    expect(outcome.fingerprint).toHaveLength(64);
    expect(outcome.security.findingCount).toBe(0);

    // Database rows exist with proper attribution.
    const detailsResponse = await fetch(`${stack.apiUrl}/v1/skills/greeter`, {
      headers: authHeaders(user.patToken),
    });
    const details = (await detailsResponse.json()) as {
      fileCount: number;
      files: Array<{ path: string; isText: boolean }>;
    };
    expect(details.fileCount).toBe(3);
    const paths = details.files.map((f) => f.path).sort();
    expect(paths).toEqual(["SKILL.md", "references/etiquette.md", "scripts/greet.py"]);
  });

  it("handles duplicate installation idempotently", async () => {
    const first = await installZip(validSkillZip({ name: "greeter" }));
    const firstOutcome = (await first.json()) as { status: string };
    expect(firstOutcome.status).toBe("already_installed");

    // Identical content at a different path layout → same fingerprint → dedup.
    const withRoot = await installZip(zipWithRootDir("greeter2"));
    const withRootOutcome = (await withRoot.json()) as { status: string; skill: { name: string } };
    expect(withRootOutcome.status).toBe("installed");
    expect(withRootOutcome.skill.name).toBe("greeter2");
  });

  it("updates an install when content changes", async () => {
    await installZip(validSkillZip({ name: "updatable" }));
    const changed = await installZip(
      validSkillZip({ name: "updatable", body: "Greet even more warmly. v2 content." }),
    );
    const outcome = (await changed.json()) as { status: string };
    expect(outcome.status).toBe("updated");
  });

  it("rejects invalid skills (missing SKILL.md)", async () => {
    const zip = new Uint8Array(
      // zip with only a README
      (
        await import("fflate")
      ).zipSync({ "README.md": new TextEncoder().encode("not a skill") }),
    );
    const response = await installZip(zip);
    expect(response.status).toBe(422);
    const body = (await response.json()) as { message: string };
    expect(body.message).toMatch(/SKILL\.md/);
  });

  it("rejects skills with invalid frontmatter", async () => {
    const zip = (
      await import("fflate")
    ).zipSync({
      "SKILL.md": new TextEncoder().encode("---\nname: BAD NAME\ndescription: d\n---\nbody"),
    });
    const response = await installZip(zip);
    expect(response.status).toBe(422);
  });

  it("blocks prompt-injection content in strict mode", async () => {
    const response = await installZip(maliciousSkillZip());
    expect(response.status).toBe(422);
    const body = (await response.json()) as { error?: string; message: string };
    expect(body.error).toBe("SECURITY_SCAN_BLOCKED");
    expect(body.message).toMatch(/security policy/i);
  });

  it("rejects path traversal entries", async () => {
    const response = await installZip(traversalSkillZip());
    expect([400, 422]).toContain(response.status);
    const body = (await response.json()) as { error?: string; message: string };
    expect(body.error === "PATH_TRAVERSAL" || body.message.match(/traversal|path/i)).toBeTruthy();
  });

  it("reads skill resources safely after activation", async () => {
    await installZip(validSkillZip({ name: "readable" }));
    const activation = await fetch(`${stack.apiUrl}/v1/skills/readable/activate`, {
      method: "POST",
      headers: authHeaders(user.patToken),
    });
    expect(activation.status).toBe(200);
    const result = (await activation.json()) as {
      instructions: string;
      references: string[];
      scripts: string[];
    };
    expect(result.instructions).toContain("Greet the user warmly");
    expect(result.references).toContain("references/etiquette.md");
    expect(result.scripts).toContain("scripts/greet.py");

    const resource = await fetch(
      `${stack.apiUrl}/v1/skills/readable/resource?path=references/etiquette.md`,
      { headers: authHeaders(user.patToken) },
    );
    expect(resource.status).toBe(200);
    expect(await resource.text()).toContain("Always say hello first");

    // Path traversal in resource reads is rejected.
    const evil = await fetch(
      `${stack.apiUrl}/v1/skills/readable/resource?path=../greeter/SKILL.md`,
      { headers: authHeaders(user.patToken) },
    );
    expect([400, 404]).toContain(evil.status);
  });

  it("uninstalls a skill", async () => {
    await installZip(validSkillZip({ name: "removable" }));
    const response = await fetch(`${stack.apiUrl}/v1/skills/removable`, {
      method: "DELETE",
      headers: authHeaders(user.patToken),
    });
    expect(response.status).toBe(200);
    const gone = await fetch(`${stack.apiUrl}/v1/skills/removable`, {
      headers: authHeaders(user.patToken),
    });
    expect(gone.status).toBe(404);
    // Update on a removed (upload-sourced) skill explains itself.
    const update = await fetch(`${stack.apiUrl}/v1/skills/removable/update`, {
      method: "POST",
      headers: authHeaders(user.patToken),
    });
    expect(update.status).toBe(404);
  });

  it("records activation history", async () => {
    await installZip(validSkillZip({ name: "history" }));
    await fetch(`${stack.apiUrl}/v1/skills/history/activate`, {
      method: "POST",
      headers: authHeaders(user.patToken),
    });
    await fetch(`${stack.apiUrl}/v1/skills/history/activate`, {
      method: "POST",
      headers: authHeaders(user.patToken),
    });
    const info = (await (
      await fetch(`${stack.apiUrl}/v1/skills/history`, { headers: authHeaders(user.patToken) })
    ).json()) as { activationCount: number; lastActivatedAt: string | null };
    expect(info.activationCount).toBe(2);
    expect(info.lastActivatedAt).not.toBeNull();
  });
});
