/**
 * Session registry for stateful Streamable HTTP mode.
 *
 * Each session owns a dedicated McpServer + StreamableHTTPServerTransport
 * pair (the pattern recommended by the MCP SDK) and is bound to the verified
 * user id that created it. Every subsequent request on the session must
 * present a bearer token for the SAME user, so a stolen session id cannot be
 * used with a different account.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { randomUUID } from "node:crypto";

export interface McpSession {
  id: string;
  userId: string;
  server: McpServer;
  transport: StreamableHTTPServerTransport;
  createdAt: Date;
  lastActivityAt: Date;
}

export interface SessionRegistryOptions {
  stateless: boolean;
  enableJsonResponse: boolean;
  serverInfo: { name: string; version: string };
  /** Creates and configures an McpServer for the given verified user. */
  createServer: (userId: string) => McpServer;
  onSessionClose?: (sessionId: string) => void;
}

export class SessionRegistry {
  private readonly sessions = new Map<string, McpSession>();
  private readonly options: SessionRegistryOptions;

  constructor(options: SessionRegistryOptions) {
    this.options = options;
  }

  get stateless(): boolean {
    return this.options.stateless;
  }

  get(sessionId: string): McpSession | undefined {
    return this.sessions.get(sessionId);
  }

  /**
   * Creates a fresh transport+server pair for a stateless request. The
   * transport is returned without being stored — the caller is responsible
   * for handling exactly one request with it.
   */
  createStateless(userId: string): { server: McpServer; transport: StreamableHTTPServerTransport } {
    const server = this.options.createServer(userId);
    const transport = new StreamableHTTPServerTransport({
      enableJsonResponse: this.options.enableJsonResponse,
    });
    void server.connect(transport);
    return { server, transport };
  }

  create(userId: string): McpSession {
    const id = randomUUID();
    const server = this.options.createServer(userId);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => id,
      enableJsonResponse: this.options.enableJsonResponse,
      onsessioninitialized: (sessionId: string) => {
        // Store the session under the id the transport actually generated.
        this.sessions.set(sessionId, {
          id: sessionId,
          userId,
          server,
          transport,
          createdAt: new Date(),
          lastActivityAt: new Date(),
        });
      },
      onsessionclosed: (sessionId: string) => {
        this.sessions.delete(sessionId);
        this.options.onSessionClose?.(sessionId);
      },
    });
    void server.connect(transport);
    const session: McpSession = {
      id,
      userId,
      server,
      transport,
      createdAt: new Date(),
      lastActivityAt: new Date(),
    };
    // onsessioninitialized fires during initialize handling; keep the entry
    // under the generated id (which equals `id` here because the generator
    // closes over it).
    if (!this.sessions.has(id)) {
      this.sessions.set(id, session);
    }
    return session;
  }

  touch(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (session) {
      session.lastActivityAt = new Date();
    }
  }

  async close(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (session) {
      this.sessions.delete(sessionId);
      await session.transport.close().catch(() => undefined);
      this.options.onSessionClose?.(sessionId);
    }
  }

  get size(): number {
    return this.sessions.size;
  }

  /** Closes sessions idle for longer than maxIdleMs (housekeeping). */
  async closeIdle(maxIdleMs: number): Promise<number> {
    const cutoff = Date.now() - maxIdleMs;
    let closed = 0;
    for (const [id, session] of this.sessions) {
      if (session.lastActivityAt.getTime() < cutoff) {
        await this.close(id);
        closed++;
      }
    }
    return closed;
  }
}
