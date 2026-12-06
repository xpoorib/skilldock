/**
 * REST API entrypoint.
 */
import { loadApiConfig } from "./config.js";
import { buildApiDeps } from "./deps.js";
import { buildApiApp } from "./app.js";

async function main(): Promise<void> {
  const config = loadApiConfig();
  const deps = await buildApiDeps(config);
  const app = await buildApiApp(deps);

  const shutdown = async (): Promise<void> => {
    app.log.info("Shutting down");
    await app.close();
    await deps.prisma.$disconnect();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  await app.listen({ port: config.PORT, host: config.HOST });
  app.log.info(`SkillDock API listening on ${config.HOST}:${config.PORT}`);
}

main().catch((error) => {
  console.error("Fatal: failed to start SkillDock API:", error);
  process.exit(1);
});
