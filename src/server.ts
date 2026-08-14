import { buildApp, buildLoggerOptions } from "./app.js";
import { loadRuntimeConfig } from "./config/env.js";
import { composeProductionDaoSources } from "./adapters/dao-production-sources.js";

const runtimeConfig = loadRuntimeConfig(process.env);
const config = runtimeConfig.gateway;
const productionDaoSources = composeProductionDaoSources(runtimeConfig, process.env);
const {
  daoCreateDescriptorSource,
  daoFixtureSource,
  contractViewProvider,
  aelfNodeAdapter
} = productionDaoSources;
const app = await buildApp({
  runtimeConfig,
  logger: buildLoggerOptions(config),
  ...(daoCreateDescriptorSource === undefined ? {} : { daoCreateDescriptorSource }),
  ...(daoFixtureSource === undefined ? {} : { daoFixtureSource }),
  ...(contractViewProvider === undefined ? {} : { contractViewProvider }),
  ...(aelfNodeAdapter === undefined ? {} : { aelfNodeAdapter })
});

const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
  app.log.info({ signal }, "Shutting down aelf agent gateway");
  await app.close();
  productionDaoSources.dispose();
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
  app.log.info({ address }, "aelf agent gateway listening");
} catch (error) {
  app.log.error({ error }, "Failed to start aelf agent gateway");
  process.exitCode = 1;
  await app.close();
  productionDaoSources.dispose();
}
