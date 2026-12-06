/**
 * End-to-end MCP tests over real HTTP: OAuth discovery + authorization code
 * flow (PKCE), token exchange, MCP session lifecycle, tool calls, structured
 * output, and session/user binding.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { generatePkceVerifier, pkceS256Challenge } from "@skilldock/security";
import {
  authHeaders,
  createTestUser,
  getTestStack,
  validSkillZip,
  type TestStack,
  type TestUser,
} from "../helpers/harness.js";

let stack: TestStack;
let user: TestUser;
let secondUser: TestUser;

beforeAll(async () => {
  stack = await getTestStack();
  user = await createTestUser(stack, "mcp-user");
  secondUser = await createTestUser(stack, "mcp-other");
});

function connectWithToken(token: string): Promise<{ client: Client; close(): Promise<void> }> {
  return (async () => {
    const transport = new StreamableHTTPClientTransport(new URL(stack.mcpUrl), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    });
    const client = new Client({ name: "skilldock-e2e-client", version: "0.1.0" });
    await client.connect(transport);
    return {
      client,
      close: async () => {
        await client.close();
      },
    };
  })();
}

describe("MCP auth and discovery", () => {
  it("serves protected-resource and authorization-server metadata", async () => {
    const resource = (await (
      await fetch(`${stack.apiMcpUrl}/.well-known/oauth-protected-resource/mcp`)
    ).json()) as { resource: string; authorization_servers: string[] };
    expect(resource.resource).toBe(`${stack.apiMcpUrl}/mcp`);
    expect(resource.authorization_servers).toContain(stack.apiMcpUrl);

    const server = (await (
      await fetch(`${stack.apiMcpUrl}/.well-known/oauth-authorization-server/mcp`)
    ).json()) as {
      issuer: string;
      authorization_endpoint: string;
      token_endpoint: string;
      registration_endpoint: string;
      code_challenge_methods: string[];
    };
    expect(server.issuer).toBe(stack.apiMcpUrl);
    expect(server.code_challenge_methods).toContain("S256");
  });

  it("rejects unauthenticated MCP requests with a WWW-Authenticate hint", async () => {
    const response = await fetch(stack.mcpUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    expect(response.status).toBe(401);
    const wwwAuth = response.headers.get("www-authenticate");
    expect(wwwAuth).toContain("resource_metadata=");
  });

  it("runs the full OAuth authorization-code flow with PKCE", async () => {
    // 1. Dynamic client registration.
    const registerResponse = await fetch(`${stack.apiMcpUrl}/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "E2E Test Client",
        redirect_uris: ["http://127.0.0.1:1455/callback"],
      }),
    });
    expect(registerResponse.status).toBe(201);
    const client = (await registerResponse.json()) as { client_id: string };

    // 2. GET /authorize renders the login form.
    const verifier = generatePkceVerifier();
    const challenge = pkceS256Challenge(verifier);
    const authorizeUrl = new URL(`${stack.apiMcpUrl}/authorize`);
    authorizeUrl.searchParams.set("response_type", "code");
    authorizeUrl.searchParams.set("client_id", client.client_id);
    authorizeUrl.searchParams.set("redirect_uri", "http://127.0.0.1:1455/callback");
    authorizeUrl.searchParams.set("scope", "skills");
    authorizeUrl.searchParams.set("state", "state-xyz");
    authorizeUrl.searchParams.set("code_challenge", challenge);
    authorizeUrl.searchParams.set("code_challenge_method", "S256");
    authorizeUrl.searchParams.set("resource", `${stack.apiMcpUrl}/mcp`);
    const formResponse = await fetch(authorizeUrl, { redirect: "manual" });
    expect(formResponse.status).toBe(200);
    expect(await formResponse.text()).toContain("Sign in");

    // 3. POST /authorize with credentials → 302 with code + state.
    const loginResponse = await fetch(`${stack.apiMcpUrl}/authorize`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        response_type: "code",
        client_id: client.client_id,
        redirect_uri: "http://127.0.0.1:1455/callback",
        scope: "skills",
        state: "state-xyz",
        code_challenge: challenge,
        code_challenge_method: "S256",
        resource: `${stack.apiMcpUrl}/mcp`,
        email: user.email,
        password: user.password,
      }).toString(),
      redirect: "manual",
    });
    expect(loginResponse.status).toBe(302);
    const location = new URL(loginResponse.headers.get("location")!);
    const code = location.searchParams.get("code");
    expect(location.searchParams.get("state")).toBe("state-xyz");
    expect(code).toBeTruthy();

    // 4. Exchange the code (PKCE).
    const tokenResponse = await fetch(`${stack.apiMcpUrl}/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: code!,
        client_id: client.client_id,
        redirect_uri: "http://127.0.0.1:1455/callback",
        code_verifier: verifier,
      }).toString(),
    });
    expect(tokenResponse.status).toBe(200);
    const tokens = (await tokenResponse.json()) as {
      access_token: string;
      refresh_token: string;
      token_type: string;
      scope: string;
    };
    expect(tokens.token_type).toBe("Bearer");
    expect(tokens.scope).toBe("skills");

    // 5. The access token works against the MCP endpoint.
    const connect = await connectWithToken(tokens.access_token);
    await connect.close();

    // 6. Wrong PKCE verifier is rejected.
    const badVerifierResponse = await fetch(`${stack.apiMcpUrl}/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: code!,
        client_id: client.client_id,
        redirect_uri: "http://127.0.0.1:1455/callback",
        code_verifier: generatePkceVerifier(),
      }).toString(),
    });
    expect(badVerifierResponse.status).toBe(400);
    const badBody = (await badVerifierResponse.json()) as { error: string };
    expect(badBody.error).toMatch(/invalid_grant|invalid_request/);
  });
});

describe("MCP tools", () => {
  it("exposes exactly the SkillDock tool set", async () => {
    const connection = await connectWithToken(user.patToken);
    try {
      const { tools } = await connection.client.listTools();
      const names = tools.map((t) => t.name).sort();
      expect(names).toEqual([
        "activate_skill",
        "get_skill_info",
        "get_skill_resource",
        "install_github_skill",
        "install_skill",
        "list_installed_skills",
        "list_skills",
        "search_skills",
        "uninstall_skill",
        "update_skill",
      ]);
      const annotationsOf = (name: string) => tools.find((t) => t.name === name)?.annotations;
      expect(annotationsOf("list_skills")?.readOnlyHint).toBe(true);
      expect(annotationsOf("uninstall_skill")?.destructiveHint).toBe(true);
    } finally {
      await connection.close();
    }
  });

  it("lists and searches the registry with structured output", async () => {
    const connection = await connectWithToken(user.patToken);
    try {
      const listResult = await connection.client.callTool({ name: "list_skills", arguments: {} });
      expect(listResult.isError).not.toBe(true);
      const structured = listResult.structuredContent as { total: number; skills: Array<{ name: string }> };
      expect(structured.total).toBeGreaterThan(5);
      expect(structured.skills.some((s) => s.name === "frontend-design")).toBe(true);
      expect((listResult.content as Array<{ text: string }>)[0]?.text).toContain("frontend-design");

      const searchResult = await connection.client.callTool({
        name: "search_skills",
        arguments: { query: "design" },
      });
      const searchStructured = searchResult.structuredContent as { skills: Array<{ name: string }> };
      expect(searchStructured.skills.length).toBeGreaterThan(0);
      expect(searchStructured.skills.some((s) => s.name.includes("design") || s.name.includes("canvas"))).toBe(true);
    } finally {
      await connection.close();
    }
  });

  it("installs, activates, inspects, reads and uninstalls a skill end-to-end", async () => {
    // Install via the REST API (zip upload), then drive everything through MCP.
    const install = await fetch(`${stack.apiUrl}/v1/skills/install-zip`, {
      method: "POST",
      headers: { "content-type": "application/zip", ...authHeaders(user.patToken) },
      body: Buffer.from(validSkillZip({ name: "mcp-flow-skill" })),
    });
    expect(install.status).toBe(200);

    const connection = await connectWithToken(user.patToken);
    try {
      const installed = await connection.client.callTool({
        name: "list_installed_skills",
        arguments: {},
      });
      const installedStructured = installed.structuredContent as { skills: Array<{ name: string }> };
      expect(installedStructured.skills.map((s) => s.name)).toContain("mcp-flow-skill");

      const activation = await connection.client.callTool({
        name: "activate_skill",
        arguments: { skill_name: "mcp-flow-skill" },
      });
      const activationText = (activation.content as Array<{ text: string }>)[0]?.text ?? "";
      expect(activationText).toContain("SKILL INSTRUCTIONS");
      expect(activationText).toContain("Greet the user warmly");
      expect(activationText).toContain("untrusted contextual content");

      const info = await connection.client.callTool({
        name: "get_skill_info",
        arguments: { skill_name: "mcp-flow-skill" },
      });
      const infoStructured = info.structuredContent as { name: string; fileCount: number };
      expect(infoStructured.name).toBe("mcp-flow-skill");
      expect(infoStructured.fileCount).toBe(3);

      const resource = await connection.client.callTool({
        name: "get_skill_resource",
        arguments: { skill_name: "mcp-flow-skill", resource_path: "references/etiquette.md" },
      });
      const resourceText = (resource.content as Array<{ text: string }>)[0]?.text ?? "";
      expect(resourceText).toContain("Always say hello first");

      // Unknown resource → error result, not a crash.
      const badResource = await connection.client.callTool({
        name: "get_skill_resource",
        arguments: { skill_name: "mcp-flow-skill", resource_path: "references/missing.md" },
      });
      expect(badResource.isError).toBe(true);

      const uninstall = await connection.client.callTool({
        name: "uninstall_skill",
        arguments: { skill_name: "mcp-flow-skill" },
      });
      expect(uninstall.isError).not.toBe(true);
      expect((uninstall.content as Array<{ text: string }>)[0]?.text).toContain("Uninstalled");
    } finally {
      await connection.close();
    }
  });

  it("explains why an uninstalled skill cannot activate", async () => {
    const connection = await connectWithToken(user.patToken);
    try {
      const result = await connection.client.callTool({
        name: "activate_skill",
        arguments: { skill_name: "never-installed" },
      });
      expect(result.isError).toBe(true);
      expect((result.content as Array<{ text: string }>)[0]?.text).toMatch(/install_skill|not installed/i);
    } finally {
      await connection.close();
    }
  });

  it("binds sessions to the authenticated user", async () => {
    // User A installs a skill and establishes a session.
    await fetch(`${stack.apiUrl}/v1/skills/install-zip`, {
      method: "POST",
      headers: { "content-type": "application/zip", ...authHeaders(user.patToken) },
      body: Buffer.from(validSkillZip({ name: "session-bound" })),
    });
    const transportA = new StreamableHTTPClientTransport(new URL(stack.mcpUrl), {
      requestInit: { headers: { authorization: `Bearer ${user.patToken}` } },
    });
    const clientA = new Client({ name: "a", version: "0.0.1" });
    await clientA.connect(transportA);
    const sessionId = transportA.sessionId;
    expect(sessionId).toBeTruthy();

    // User B reuses A's session id with B's own valid token → 403.
    const response = await fetch(stack.mcpUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "mcp-session-id": sessionId!,
        ...authHeaders(secondUser.patToken),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_installed_skills", arguments: {} },
      }),
    });
    expect(response.status).toBe(403);

    // A can still use the session.
    const ok = await clientA.callTool({ name: "list_installed_skills", arguments: {} });
    expect((ok.structuredContent as { skills: Array<{ name: string }> }).skills.map((s) => s.name)).toContain(
      "session-bound",
    );
    await clientA.close();
  });

  it("keeps user collections isolated through MCP", async () => {
    const connectionB = await connectWithToken(secondUser.patToken);
    try {
      const result = await connectionB.client.callTool({
        name: "activate_skill",
        arguments: { skill_name: "session-bound" },
      });
      expect(result.isError).toBe(true);
      expect((result.content as Array<{ text: string }>)[0]?.text).toMatch(/not installed/);
    } finally {
      await connectionB.close();
    }
  });
});
