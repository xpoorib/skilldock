/**
 * MCP server entrypoint.
 */
import { loadConfig } from "./config.js";
import { buildDeps } from "./deps.js";
import { buildApp } from "./app.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const deps = await buildDeps(config);
  const { app } = await buildApp(deps);

  const shutdown = async (): Promise<void> => {
    app.log.info("Shutting down");
    await app.close();
    await deps.prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  await app.listen({ port: config.PORT, host: config.HOST });
  app.log.info(
    `SkillDock MCP server listening on ${config.HOST}:${config.PORT} — MCP endpoint: ${config.PUBLIC_URL}/mcp`,
  );
}

main().catch((error) => {
  console.error("Fatal: failed to start SkillDock MCP server:", error);
  process.exit(1);
});
