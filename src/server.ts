import { buildApp, buildLoggerOptions } from "./app.js";
import { loadRuntimeConfig } from "./config/env.js";

const runtimeConfig = loadRuntimeConfig(process.env);
const config = runtimeConfig.gateway;
const app = await buildApp({
  runtimeConfig,
  logger: buildLoggerOptions(config)
});

const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
  app.log.info({ signal }, "Shutting down aelf wallet gateway");
  await app.close();
};

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});

try {
  const address = await app.listen({
    host: config.host,
    port: config.port
  });
  app.log.info({ address }, "aelf wallet gateway listening");
} catch (error) {
  app.log.error({ error }, "Failed to start aelf wallet gateway");
  process.exitCode = 1;
  await app.close();
}
