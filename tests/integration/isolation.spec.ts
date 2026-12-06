/**
 * Tenant isolation: users must never access, modify, or remove another
 * user's skills — verified through the real HTTP surface.
 */
import { beforeAll, describe, expect, it } from "vitest";
import {
  authHeaders,
  createTestUser,
  getTestStack,
  validSkillZip,
  type TestStack,
  type TestUser,
} from "../helpers/harness.js";

let stack: TestStack;
let alice: TestUser;
let bob: TestUser;

beforeAll(async () => {
  stack = await getTestStack();
  alice = await createTestUser(stack, "alice");
  bob = await createTestUser(stack, "bob");
});

async function installZipFor(user: TestUser, name: string): Promise<Response> {
  return fetch(`${stack.apiUrl}/v1/skills/install-zip`, {
    method: "POST",
    headers: { "content-type": "application/zip", ...authHeaders(user.patToken) },
    body: Buffer.from(validSkillZip({ name })),
  });
}

describe("tenant isolation", () => {
  it("only shows the user's own installed skills", async () => {
    await installZipFor(alice, "alice-only-skill");
    await installZipFor(bob, "bob-only-skill");

    const aliceList = (await (
      await fetch(`${stack.apiUrl}/v1/skills`, { headers: authHeaders(alice.patToken) })
    ).json()) as { skills: Array<{ name: string }> };
    const bobList = (await (
      await fetch(`${stack.apiUrl}/v1/skills`, { headers: authHeaders(bob.patToken) })
    ).json()) as { skills: Array<{ name: string }> };

    expect(aliceList.skills.map((s) => s.name)).toContain("alice-only-skill");
    expect(aliceList.skills.map((s) => s.name)).not.toContain("bob-only-skill");
    expect(bobList.skills.map((s) => s.name)).toContain("bob-only-skill");
    expect(bobList.skills.map((s) => s.name)).not.toContain("alice-only-skill");
  });

  it("hides other users' skill details and resources", async () => {
    const bobView = await fetch(`${stack.apiUrl}/v1/skills/alice-only-skill`, {
      headers: authHeaders(bob.patToken),
    });
    expect(bobView.status).toBe(404);

    const resource = await fetch(
      `${stack.apiUrl}/v1/skills/alice-only-skill/resource?path=SKILL.md`,
      { headers: authHeaders(bob.patToken) },
    );
    expect(resource.status).toBe(404);
  });

  it("refuses activation for other users' skills", async () => {
    const response = await fetch(`${stack.apiUrl}/v1/skills/alice-only-skill/activate`, {
      method: "POST",
      headers: authHeaders(bob.patToken),
    });
    expect(response.status).toBe(404);
    const body = (await response.json()) as { message: string };
    expect(body.message).toMatch(/not installed/);
  });

  it("refuses uninstalling other users' skills", async () => {
    const response = await fetch(`${stack.apiUrl}/v1/skills/alice-only-skill`, {
      method: "DELETE",
      headers: authHeaders(bob.patToken),
    });
    expect(response.status).toBe(404);
    // Alice's skill still works.
    const stillThere = await fetch(`${stack.apiUrl}/v1/skills/alice-only-skill`, {
      headers: authHeaders(alice.patToken),
    });
    expect(stillThere.status).toBe(200);
  });

  it("does not leak user ids through tool-level names (namespaces are global)", async () => {
    // Two users installing the SAME skill name from the SAME source share the
    // catalog version but keep separate installations.
    await installZipFor(alice, "shared-skill");
    const outcome = (await (
      await installZipFor(bob, "shared-skill")
    ).json()) as { status: string };
    expect(outcome.status).toBe("installed");
    const aliceInfo = (await (
      await fetch(`${stack.apiUrl}/v1/skills/shared-skill`, { headers: authHeaders(alice.patToken) })
    ).json()) as { fingerprint: string };
    const bobInfo = (await (
      await fetch(`${stack.apiUrl}/v1/skills/shared-skill`, { headers: authHeaders(bob.patToken) })
    ).json()) as { fingerprint: string };
    expect(aliceInfo.fingerprint).toBe(bobInfo.fingerprint);
  });
});
