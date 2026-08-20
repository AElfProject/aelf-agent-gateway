import { constants as fsConstants } from "node:fs";
import { lstat, open, readFile, realpath, rename, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createInitialFixtureLedger,
  fixtureDigest,
  parsePrivateFixtureLedger,
  parseReviewedFixturePlan,
  updateFixtureLedger,
  type PrivateFixtureLedger,
  type ReviewedFixturePlan
} from "../src/domain/fixture-closure.js";
import {
  type FixtureLedgerRepository,
  type FixtureRunnerResult
} from "../src/services/fixture-runner-service.js";
import type { FixtureGatewayBoundary } from "../src/adapters/fixture-gateway-client.js";
import type { FixtureConfirmedPublicReadbackReader } from "../src/adapters/fixture-observation-projector.js";
import { createHttpAelfNodeAdapterFromEnv } from "../src/adapters/aelf-node-adapter.js";
import {
  createProductionFixtureReaders,
  injectFixtureReaderRoute,
  ProductionFixtureReaderConfigurationError,
  productionFixtureReaderHeaders,
  type ProductionFixtureReaderCapability,
  type ProductionFixtureReaders
} from "../src/adapters/production-fixture-readers.js";
import {
  createProductionFixtureRuntimeSession,
  type FixtureExecutionCounters,
  type ProductionFixtureRuntimeSession
} from "../src/adapters/production-fixture-gateway.js";
import { buildApp, composeFixtureCandidateRuntime, type BuildAppOptions } from "../src/app.js";
import { createDisabledFixtureCandidateConfig } from "../src/config/fixture-closure.js";
import { loadRuntimeConfig, type RuntimeConfig } from "../src/config/env.js";
import type { RepositoryBundle } from "../src/db/client.js";
import { bootstrapRepositoryBundle } from "../src/db/migrate.js";
import type {
  FixtureExposureForecastBoundary,
  FixtureExposureForecastReader,
  FixtureReadinessBoundary,
  FixtureReadinessReader
} from "../src/services/fixture-readiness-service.js";
import {
  FixtureExposureForecastService,
  FixtureReadinessService
} from "../src/services/fixture-readiness-service.js";
import {
  runFixtureCandidatePreflight,
  type FixtureCandidatePreflightReport,
  type FixturePreflightChainExposure
} from "./fixture-plan-builder.js";

const privateLedgerMode = 0o600;
const maximumLedgerBytes = 1_048_576;
const maximumLedgerDepth = 24;

export type FixtureLedgerFileErrorCode =
  | "FIXTURE_LEDGER_PATH_INVALID"
  | "FIXTURE_LEDGER_PERMISSION_INVALID"
  | "FIXTURE_LEDGER_TYPE_INVALID"
  | "FIXTURE_LEDGER_FORMAT_INVALID"
  | "FIXTURE_LEDGER_IO";

export class FixtureLedgerFileError extends Error {
  constructor(
    readonly code: FixtureLedgerFileErrorCode,
    message: string,
    readonly traceId = `fixture-ledger-${randomUUID()}`
  ) {
    super(message);
    this.name = "FixtureLedgerFileError";
  }
}

export function createFixtureLedgerRepository(options: {
  readonly ledgerPath: string;
  readonly repositoryRoot: string;
  readonly traceId?: string;
}): FixtureLedgerRepository {
  const traceId = options.traceId ?? `fixture-ledger-${randomUUID()}`;
  if (!isAbsolute(options.ledgerPath) || !isAbsolute(options.repositoryRoot)) {
    throw fileError("FIXTURE_LEDGER_PATH_INVALID", "Fixture ledger requires absolute paths", traceId);
  }
  const ledgerPath = resolve(options.ledgerPath);
  const repositoryRoot = resolve(options.repositoryRoot);
  if (isWithin(repositoryRoot, ledgerPath)) {
    throw fileError("FIXTURE_LEDGER_PATH_INVALID", "Fixture ledger must be outside the repository", traceId);
  }
  const repository: FixtureLedgerRepository = {
    async load() {
      await assertCanonicalOutsidePath(ledgerPath, repositoryRoot, traceId);
      try {
        await lstat(ledgerPath);
      } catch (error) {
        if (isNodeError(error) && error.code === "ENOENT") return undefined;
        throw ioError(error, traceId);
      }
      return await readLedger(ledgerPath, traceId);
    },
    async create(ledger) {
      await assertCanonicalOutsidePath(ledgerPath, repositoryRoot, traceId);
      try {
        await lstat(ledgerPath);
        throw fileError("FIXTURE_LEDGER_TYPE_INVALID", "Fixture ledger target already exists", traceId);
      } catch (error) {
        if (error instanceof FixtureLedgerFileError) throw error;
        if (!isNodeError(error) || error.code !== "ENOENT") throw ioError(error, traceId);
      }
      await atomicPersist(ledgerPath, parsePrivateFixtureLedger(ledger), traceId);
      await assertSecureRegularFile(ledgerPath, traceId);
    },
    async save(ledger) {
      await assertCanonicalOutsidePath(ledgerPath, repositoryRoot, traceId);
      await assertSecureRegularFile(ledgerPath, traceId);
      await atomicPersist(ledgerPath, parsePrivateFixtureLedger(ledger), traceId);
      await assertSecureRegularFile(ledgerPath, traceId);
    }
  };
  return Object.freeze(repository);
}

export async function loadReviewedFixturePlan(path: string): Promise<ReviewedFixturePlan> {
  if (!isAbsolute(path)) {
    throw fileError("FIXTURE_LEDGER_PATH_INVALID", "Reviewed fixture plan path must be absolute", "fixture-plan");
  }
  const metadata = await lstat(path).catch(() => undefined);
  if (
    metadata === undefined || !metadata.isFile() || metadata.isSymbolicLink() ||
    metadata.size > maximumLedgerBytes
  ) {
    throw fileError("FIXTURE_LEDGER_TYPE_INVALID", "Reviewed fixture plan must be a bounded regular file", "fixture-plan");
  }
  try {
    return parseReviewedFixturePlan(JSON.parse(await readFile(path, "utf8")) as unknown);
  } catch (error) {
    if (error instanceof FixtureLedgerFileError) throw error;
    throw fileError("FIXTURE_LEDGER_FORMAT_INVALID", "Reviewed fixture plan failed validation", "fixture-plan");
  }
}

export interface FixtureClosureCliComposition {
  readonly repositoryRoot: string;
  loadPlan(path: string): Promise<ReviewedFixturePlan>;
  preflight?(input: {
    readonly plan: ReviewedFixturePlan;
    readonly repository: FixtureLedgerRepository;
  }): Promise<FixtureCandidatePreflightReport>;
  compose?(input: {
    readonly plan: ReviewedFixturePlan;
    readonly repository: FixtureLedgerRepository;
  }): Promise<ProductionFixtureRuntimeSession>;
}

export interface ProductionFixtureClosureDependencies {
  readonly openRepositoryBundle?: (
    environment: Record<string, string | undefined>
  ) => Promise<RepositoryBundle>;
  readonly fixtureReadiness?: FixtureReadinessBoundary;
  readonly fixtureReadinessReader?: FixtureReadinessReader;
  readonly fixtureExposureForecast?: FixtureExposureForecastBoundary;
  readonly fixtureExposureForecastReader?: FixtureExposureForecastReader;
  readonly fixtureConfirmedPublicReadbackReader?: FixtureConfirmedPublicReadbackReader;
  readonly appOptions?: Omit<
    BuildAppOptions,
    "runtimeConfig" | "repositoryBundle" | "fixtureGateway" | "fixtureReadiness" | "fixtureExposureForecast"
  >;
  readonly now?: () => Date;
  readonly tokenBudgetAuthorizationId?: string;
}

export function createProductionFixtureClosureComposition(
  environment: Record<string, string | undefined> = process.env,
  dependencies: ProductionFixtureClosureDependencies = {}
): FixtureClosureCliComposition {
  const candidateConfig = createDisabledFixtureCandidateConfig();
  return Object.freeze({
    repositoryRoot: fileURLToPath(new URL("..", import.meta.url)),
    loadPlan: loadReviewedFixturePlan,
    preflight: async ({ plan, repository }: {
      readonly plan: ReviewedFixturePlan;
      readonly repository: FixtureLedgerRepository;
    }) => {
      const counters = { prepare: 0, sign: 0, send: 0, broadcast: 0 };
      const isolatedRuntime = composeFixtureCandidateRuntime(loadRuntimeConfig(environment), candidateConfig);
      const readerHeaders = productionFixtureReaderHeaders(isolatedRuntime.runtimeConfig, plan, environment);
      let app: Awaited<ReturnType<typeof buildApp>> | undefined;
      const requiredCapabilities = requiredProductionReaderCapabilities(dependencies);
      let productionReaders: ProductionFixtureReaders | undefined;
      try {
        productionReaders = requiredCapabilities.length === 0
          ? undefined
          : createProductionFixtureReaders({
              plan,
              runtimeConfig: isolatedRuntime.runtimeConfig,
              tokenBudgetAuthorizationId: productionTokenBudgetAuthorizationId(environment, dependencies),
              requiredCapabilities,
              injectGateway: async (method, url, payload, signal) => {
                if (app === undefined) throw new Error("Fixture production reader Gateway is unavailable");
                return await injectFixtureReaderRoute(app, readerHeaders, method, url, payload, signal);
              }
            });
      } catch (error) {
        if (error instanceof ProductionFixtureReaderConfigurationError) {
          return blockedProductionReaderPreflight(plan);
        }
        throw error;
      }
      await repository.load();
      const fixtureReadiness = dependencies.fixtureReadiness ?? new FixtureReadinessService(
        requireProductionReadinessReader(dependencies.fixtureReadinessReader, productionReaders)
      );
      const fixtureExposureForecast = dependencies.fixtureExposureForecast ?? new FixtureExposureForecastService(
        requireProductionExposureForecastReader(dependencies.fixtureExposureForecastReader, productionReaders)
      );
      app = await buildApp({
        ...dependencies.appOptions,
        runtimeConfig: readOnlyPreflightRuntime(isolatedRuntime.runtimeConfig),
        fixtureGateway: createIsolatedPreflightGateway(counters),
        fixtureReadiness,
        fixtureExposureForecast,
        fixtureNow: dependencies.now ?? (() => new Date())
      });
      try {
        const seam = app.extensionSeams.fixtureCandidate;
        if (seam.status !== "READY") {
          throw fileError("FIXTURE_LEDGER_FORMAT_INVALID", seam.blockerCode, "fixture-cli");
        }
        const report = await runFixtureCandidatePreflight({
          plan,
          config: candidateConfig,
          boundary: {
            readPosture: seam.preflight.readPosture,
            readStepReadiness: async (step) => await seam.preflight.readStepReadiness(plan, step),
            readStepExposureForecast: async (step) =>
              await seam.preflight.readStepExposureForecast(plan, step)
          }
        });
        if (Object.values(counters).some((count) => count !== 0)) {
          throw fileError("FIXTURE_LEDGER_FORMAT_INVALID", "Fixture preflight attempted a write-side call", "fixture-cli");
        }
        return report;
      } finally {
        await app.close();
      }
    },
    compose: async ({ plan, repository }: {
      readonly plan: ReviewedFixturePlan;
      readonly repository: FixtureLedgerRepository;
    }) => {
      const isolatedRuntime = composeFixtureCandidateRuntime(
        loadRuntimeConfig(environment),
        candidateConfig
      );
      const readerHeaders = productionFixtureReaderHeaders(isolatedRuntime.runtimeConfig, plan, environment);
      let runtimeApp: Awaited<ReturnType<typeof buildApp>> | undefined;
      const requiredCapabilities = requiredProductionReaderCapabilities(dependencies);
      const productionReaders = requiredCapabilities.length === 0
        ? undefined
        : createProductionFixtureReaders({
            plan,
            runtimeConfig: isolatedRuntime.runtimeConfig,
            tokenBudgetAuthorizationId: productionTokenBudgetAuthorizationId(environment, dependencies),
            requiredCapabilities,
            injectGateway: async (method, url, payload, signal) => {
              if (runtimeApp === undefined) throw new Error("Fixture production reader Gateway is unavailable");
              return await injectFixtureReaderRoute(runtimeApp, readerHeaders, method, url, payload, signal);
            }
          });
      const confirmedPublicReadbackReader = requireProductionConfirmedReader(
        dependencies.fixtureConfirmedPublicReadbackReader,
        productionReaders
      );
      const repositoryBundle = await (dependencies.openRepositoryBundle ?? ((env) =>
        bootstrapRepositoryBundle({ env })))(environment);
      let aelfNodeAdapter = dependencies.appOptions?.aelfNodeAdapter;
      let ownsAelfNodeAdapter = false;
      try {
        if (aelfNodeAdapter === undefined) {
          aelfNodeAdapter = createHttpAelfNodeAdapterFromEnv(environment);
          ownsAelfNodeAdapter = true;
        }
      } catch (error) {
        await repositoryBundle.close().catch(() => undefined);
        throw error;
      }
      return await createProductionFixtureRuntimeSession({
        plan,
        baseRuntimeConfig: isolatedRuntime.runtimeConfig,
        repositoryBundle,
        ledgerRepository: repository,
        ...(dependencies.fixtureReadiness === undefined
          ? {}
          : { readiness: dependencies.fixtureReadiness }),
        ...(dependencies.fixtureReadinessReader === undefined
          ? (dependencies.fixtureReadiness === undefined
              ? { readinessReader: requireProductionReadinessReader(undefined, productionReaders) }
              : {})
          : { readinessReader: dependencies.fixtureReadinessReader }),
        ...(dependencies.fixtureExposureForecast === undefined
          ? {}
          : { exposureForecast: dependencies.fixtureExposureForecast }),
        ...(dependencies.fixtureExposureForecastReader === undefined
          ? (dependencies.fixtureExposureForecast === undefined
              ? { exposureForecastReader: requireProductionExposureForecastReader(undefined, productionReaders) }
              : {})
          : { exposureForecastReader: dependencies.fixtureExposureForecastReader }),
        confirmedPublicReadbackReader,
        appOptions: {
          ...dependencies.appOptions,
          aelfNodeAdapter,
          fixtureNow: dependencies.now ?? (() => new Date())
        },
        buildGatewayApp: async (options) => {
          const built = await buildApp(options);
          runtimeApp = built;
          return built;
        },
        dispose: () => ownsAelfNodeAdapter ? aelfNodeAdapter.dispose?.() : undefined,
        ...productionIdentityTokens(environment)
      });
    }
  });
}

function readOnlyPreflightRuntime(runtimeConfig: RuntimeConfig): RuntimeConfig {
  if (
    runtimeConfig.writeMode !== "disabled" ||
    runtimeConfig.fixtureOperations.daoCreateWriteEnabled ||
    runtimeConfig.fixtureOperations.nftSeedWriteEnabled
  ) {
    throw new Error("Fixture read-only preflight runtime must keep every write path disabled");
  }
  return {
    ...runtimeConfig,
    fixtureOperations: {
      ...runtimeConfig.fixtureOperations,
      nftSeedQuoteEnabled: true,
      nftSeedWriteEnabled: false,
      daoCreateWriteEnabled: false
    }
  };
}

export interface FixtureClosureCliArguments {
  readonly execute: boolean;
  readonly planPath: string;
  readonly ledgerPath: string;
  readonly runAcknowledgement?: string;
}

export function parseFixtureClosureArgs(args: readonly string[]): FixtureClosureCliArguments {
  const normalizedArgs = args[0] === "--" ? args.slice(1) : args;
  const values = new Map<string, string>();
  let execute = false;
  let preflightOnly = false;
  for (let index = 0; index < normalizedArgs.length; index += 1) {
    const argument = normalizedArgs[index];
    if (argument === "--execute") {
      execute = true;
      continue;
    }
    if (argument === "--preflight-only") {
      preflightOnly = true;
      continue;
    }
    if (argument !== "--plan" && argument !== "--ledger" && argument !== "--acknowledge-run") {
      throw fileError("FIXTURE_LEDGER_FORMAT_INVALID", "Fixture runner argument is unsupported", "fixture-cli");
    }
    const value = normalizedArgs[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw fileError("FIXTURE_LEDGER_FORMAT_INVALID", "Fixture runner argument value is missing", "fixture-cli");
    }
    values.set(argument, value);
    index += 1;
  }
  if (execute === preflightOnly) {
    throw fileError(
      "FIXTURE_LEDGER_FORMAT_INVALID",
      "Fixture runner requires exactly one of --preflight-only or --execute",
      "fixture-cli"
    );
  }
  const runAcknowledgement = values.get("--acknowledge-run");
  if (execute && runAcknowledgement === undefined) {
    throw fileError(
      "FIXTURE_LEDGER_FORMAT_INVALID",
      "Fixture execution requires an explicit run-bound --acknowledge-run value",
      "fixture-cli"
    );
  }
  if (!execute && runAcknowledgement !== undefined) {
    throw fileError(
      "FIXTURE_LEDGER_FORMAT_INVALID",
      "Fixture preflight does not accept an execution acknowledgement",
      "fixture-cli"
    );
  }
  const planPath = values.get("--plan");
  const ledgerPath = values.get("--ledger");
  if (planPath === undefined || ledgerPath === undefined || !isAbsolute(planPath) || !isAbsolute(ledgerPath)) {
    throw fileError("FIXTURE_LEDGER_PATH_INVALID", "Fixture runner requires absolute plan and ledger paths", "fixture-cli");
  }
  return Object.freeze({
    execute,
    planPath,
    ledgerPath,
    ...(runAcknowledgement === undefined ? {} : { runAcknowledgement })
  });
}

export const FIXTURE_CLOSURE_HELP = [
  "Bounded fixture closure runner",
  "Requires --plan ABSOLUTE_REVIEWED_PLAN and --ledger ABSOLUTE_PRIVATE_LEDGER.",
  "Choose exactly one mode: --preflight-only or explicitly authorized --execute.",
  "The WP04 entrypoint has no production Gateway, network, signer, or broadcast composition."
].join("\n");

export async function runFixtureClosureCli(
  args: readonly string[],
  io: {
    readonly stdout: (message: string) => void;
    readonly stderr: (message: string) => void;
  },
  composition?: FixtureClosureCliComposition
): Promise<0 | 1> {
  const normalizedArgs = args[0] === "--" ? args.slice(1) : args;
  if (normalizedArgs.length === 0 || normalizedArgs.includes("--help")) {
    io.stdout(FIXTURE_CLOSURE_HELP);
    return 0;
  }
  if (composition === undefined) {
    io.stderr("fixture-closure: production composition unavailable; zero Gateway/network/signer/broadcast calls performed");
    return 1;
  }
  try {
    const parsed = parseFixtureClosureArgs(normalizedArgs);
    const plan = await composition.loadPlan(parsed.planPath);
    if (parsed.execute && parsed.runAcknowledgement !== plan.runId) {
      throw fileError(
        "FIXTURE_LEDGER_FORMAT_INVALID",
        "Fixture execution acknowledgement does not match the reviewed run",
        "fixture-cli"
      );
    }
    const repository = createFixtureLedgerRepository({
      ledgerPath: parsed.ledgerPath,
      repositoryRoot: composition.repositoryRoot
    });
    if (!parsed.execute && composition.preflight !== undefined) {
      const report = await composition.preflight({ plan, repository });
      io.stdout(
        `fixture-closure: mode=${report.mode} status=${report.status}` +
        ` checkedStepCount=${report.checkedStepCount}` +
        ` forecastStepCount=${report.forecastStepCount}` +
        ` blockers=${report.blockerCodes.join(",") || "none"}` +
        formatPreflightExposure(report.projectedExposure) +
        " prepare=0 sign=0 send=0 broadcast=0"
      );
      return report.status === "READY_FOR_OPERATOR_REVIEW" ? 0 : 1;
    }
    if (composition.compose === undefined) {
      throw fileError(
        "FIXTURE_LEDGER_FORMAT_INVALID",
        "Fixture execution composition is unavailable in preflight-only candidate",
        "fixture-cli"
      );
    }
    let session: ProductionFixtureRuntimeSession | undefined;
    try {
      try {
        session = await composition.compose({ plan, repository });
      } catch (error) {
        if (error instanceof ProductionFixtureReaderConfigurationError) {
          await persistProductionReaderStop(plan, repository, error.blockerCode);
          io.stdout(
            `fixture-closure: mode=STOPPED exitCode=1 stopCode=${error.blockerCode}` +
            " prepare=0 sign=0 send=0 broadcast=0"
          );
          return 1;
        }
        throw error;
      }
      const result: FixtureRunnerResult = await session.runner.run({ plan, execute: parsed.execute });
      io.stdout(
        `fixture-closure: mode=${result.mode} exitCode=${result.exitCode}` +
        (result.stopCode === undefined ? "" : ` stopCode=${result.stopCode}`) +
        formatExecutionCounters(session.counters())
      );
      return result.exitCode;
    } finally {
      await session?.close();
    }
  } catch (error) {
    const code = error instanceof FixtureLedgerFileError ? error.code : "FIXTURE_LEDGER_FORMAT_INVALID";
    const traceId = error instanceof FixtureLedgerFileError ? error.traceId : "fixture-cli";
    io.stderr(`fixture-closure: failed code=${code} traceId=${traceId}`);
    return 1;
  }
}

async function persistProductionReaderStop(
  plan: ReviewedFixturePlan,
  repository: FixtureLedgerRepository,
  stopCode: string
): Promise<void> {
  const existing = await repository.load();
  const ledger = existing ?? createInitialFixtureLedger(plan, new Date().toISOString());
  if (
    ledger.runId !== plan.runId || ledger.revision !== plan.revision ||
    ledger.planDigest !== fixtureDigest(plan) || ledger.mobileDeliveryCount !== 0
  ) {
    throw fileError(
      "FIXTURE_LEDGER_FORMAT_INVALID",
      "Fixture ledger does not match the reviewed plan",
      "fixture-cli"
    );
  }
  const stoppedAt = new Date(Math.max(Date.now(), Date.parse(ledger.updatedAt))).toISOString();
  const stopped = updateFixtureLedger(ledger, {
    mode: "STOPPED",
    activeDomain: null,
    stopCode,
    updatedAt: stoppedAt
  });
  if (existing === undefined) {
    await repository.create(stopped);
    return;
  }
  await repository.save(stopped);
}

function productionTokenBudgetAuthorizationId(
  environment: Record<string, string | undefined>,
  dependencies: ProductionFixtureClosureDependencies
): string | undefined {
  return dependencies.tokenBudgetAuthorizationId ??
    environment.FIXTURE_CLOSURE_TOKEN_BUDGET_AUTHORIZATION_ID?.trim();
}

function requiredProductionReaderCapabilities(
  dependencies: ProductionFixtureClosureDependencies
): readonly ProductionFixtureReaderCapability[] {
  const capabilities: ProductionFixtureReaderCapability[] = [];
  if (dependencies.fixtureReadiness === undefined && dependencies.fixtureReadinessReader === undefined) {
    capabilities.push("readiness");
  }
  if (
    dependencies.fixtureExposureForecast === undefined &&
    dependencies.fixtureExposureForecastReader === undefined
  ) {
    capabilities.push("exposureForecast");
  }
  if (dependencies.fixtureConfirmedPublicReadbackReader === undefined) {
    capabilities.push("confirmedPublicReadback");
  }
  return Object.freeze(capabilities);
}

function blockedProductionReaderPreflight(plan: ReviewedFixturePlan): FixtureCandidatePreflightReport {
  const zeroExposure = (capRaw: string): FixturePreflightChainExposure => Object.freeze({
    valueRaw: "0",
    newAllowanceRaw: "0",
    feeReserveRaw: "0",
    projectedRaw: "0",
    capRaw,
    remainingRaw: capRaw
  });
  return Object.freeze({
    mode: "PREFLIGHT_ONLY",
    status: "BLOCKED",
    approvalProvider: "LOCAL",
    mobileDeliveryCount: 0,
    checkedStepCount: plan.steps.length,
    forecastStepCount: plan.steps.length,
    blockerCodes: Object.freeze(["ENDPOINT"]),
    projectedExposure: Object.freeze({
      AELF: zeroExposure(plan.caps.AELF),
      tDVV: zeroExposure(plan.caps.tDVV)
    }),
    sideEffectCounters: Object.freeze({ prepare: 0, sign: 0, send: 0, broadcast: 0 })
  });
}

function formatPreflightExposure(
  exposure: FixtureCandidatePreflightReport["projectedExposure"]
): string {
  return (["AELF", "tDVV"] as const).map((chainId) => {
    const chain = exposure[chainId];
    return ` ${chainId}.valueRaw=${chain.valueRaw}` +
      ` ${chainId}.newAllowanceRaw=${chain.newAllowanceRaw}` +
      ` ${chainId}.feeReserveRaw=${chain.feeReserveRaw}` +
      ` ${chainId}.projectedRaw=${chain.projectedRaw}` +
      ` ${chainId}.capRaw=${chain.capRaw}` +
      ` ${chainId}.remainingRaw=${chain.remainingRaw}`;
  }).join("");
}

function requireProductionReadinessReader(
  reader: FixtureReadinessReader | undefined,
  productionReaders: ProductionFixtureReaders | undefined
): FixtureReadinessReader {
  const resolved = reader ?? productionReaders?.readinessReader;
  if (resolved === undefined) throw new Error("Fixture production readiness reader is unavailable");
  return resolved;
}

function requireProductionExposureForecastReader(
  reader: FixtureExposureForecastReader | undefined,
  productionReaders: ProductionFixtureReaders | undefined
): FixtureExposureForecastReader {
  const resolved = reader ?? productionReaders?.exposureForecastReader;
  if (resolved === undefined) throw new Error("Fixture production exposure forecast reader is unavailable");
  return resolved;
}

function requireProductionConfirmedReader(
  reader: FixtureConfirmedPublicReadbackReader | undefined,
  productionReaders: ProductionFixtureReaders | undefined
): FixtureConfirmedPublicReadbackReader {
  const resolved = reader ?? productionReaders?.confirmedPublicReadbackReader;
  if (resolved === undefined) throw new Error("Fixture production confirmed reader is unavailable");
  return resolved;
}

function createIsolatedPreflightGateway(counters: {
  prepare: number;
  sign: number;
  send: number;
  broadcast: number;
}): FixtureGatewayBoundary {
  const forbidden = (counter: "prepare" | "sign" | "send" | "broadcast"): never => {
    counters[counter] += 1;
    throw new Error("Write-side fixture operation is forbidden during isolated preflight");
  };
  const gateway: FixtureGatewayBoundary = {
    readPosture: async () => ({
      writeMode: "disabled" as const,
      enabledDomains: [] as const,
      approvalProvider: "LOCAL" as const,
      mobileDeliveryCount: 0
    }),
    setActiveDomain: async (domain) => {
      if (domain !== null) forbidden("prepare");
    },
    findIntent: async () => ({ status: "NOT_FOUND" }),
    prepare: async () => forbidden("prepare"),
    approveLocal: async () => forbidden("sign"),
    send: async () => forbidden("send"),
    reconcile: async () => forbidden("broadcast"),
    observeConfirmedEffect: async () => {
      throw new Error("Confirmed fixture observation is unavailable during isolated preflight");
    }
  };
  return Object.freeze(gateway);
}

function productionIdentityTokens(
  environment: Record<string, string | undefined>
): { readonly identityTokens?: { readonly identityToken: string; readonly delegationToken: string } } {
  const identityToken = environment.FIXTURE_CLOSURE_NYXID_IDENTITY_TOKEN;
  const delegationToken = environment.FIXTURE_CLOSURE_NYXID_DELEGATION_TOKEN;
  return identityToken === undefined || delegationToken === undefined
    ? {}
    : { identityTokens: { identityToken, delegationToken } };
}

function formatExecutionCounters(counters: FixtureExecutionCounters): string {
  return ` prepare=${counters.prepare} sign=${counters.sign}` +
    ` send=${counters.send} broadcast=${counters.broadcast}`;
}

async function readLedger(path: string, traceId: string): Promise<PrivateFixtureLedger> {
  const metadata = await assertSecureRegularFile(path, traceId);
  if (metadata.size > maximumLedgerBytes) {
    throw fileError("FIXTURE_LEDGER_FORMAT_INVALID", "Fixture ledger exceeds its size bound", traceId);
  }
  let handle;
  try {
    handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
    const opened = await handle.stat();
    assertSecureMetadata(opened, traceId);
    const content = await handle.readFile({ encoding: "utf8" });
    if (Buffer.byteLength(content, "utf8") > maximumLedgerBytes) {
      throw fileError("FIXTURE_LEDGER_FORMAT_INVALID", "Fixture ledger exceeds its size bound", traceId);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(content) as unknown;
    } catch {
      throw fileError("FIXTURE_LEDGER_FORMAT_INVALID", "Fixture ledger JSON is malformed", traceId);
    }
    assertDepth(parsed, 0, { remaining: 20_000 }, traceId);
    try {
      return parsePrivateFixtureLedger(parsed);
    } catch {
      throw fileError("FIXTURE_LEDGER_FORMAT_INVALID", "Fixture ledger failed validation", traceId);
    }
  } catch (error) {
    if (error instanceof FixtureLedgerFileError) throw error;
    throw ioError(error, traceId);
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function atomicPersist(
  targetPath: string,
  ledger: PrivateFixtureLedger,
  traceId: string
): Promise<void> {
  const temporaryPath = `${targetPath}.tmp-${randomUUID()}`;
  let handle;
  try {
    handle = await open(
      temporaryPath,
      fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY | fsConstants.O_NOFOLLOW,
      privateLedgerMode
    );
    await handle.writeFile(`${JSON.stringify(ledger, null, 2)}\n`, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await assertSecureRegularFile(temporaryPath, traceId);
    await rename(temporaryPath, targetPath);
    const directory = await open(dirname(targetPath), fsConstants.O_RDONLY);
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  } catch (error) {
    if (error instanceof FixtureLedgerFileError) throw error;
    throw ioError(error, traceId);
  } finally {
    await handle?.close().catch(() => undefined);
    await rm(temporaryPath, { force: true }).catch(() => undefined);
  }
}

async function assertCanonicalOutsidePath(
  ledgerPath: string,
  repositoryRoot: string,
  traceId: string
): Promise<void> {
  try {
    const [canonicalParent, canonicalRepository] = await Promise.all([
      realpath(dirname(ledgerPath)),
      realpath(repositoryRoot)
    ]);
    const canonicalTarget = resolve(canonicalParent, basename(ledgerPath));
    if (isWithin(canonicalRepository, canonicalTarget)) {
      throw fileError("FIXTURE_LEDGER_PATH_INVALID", "Fixture ledger must be outside the repository", traceId);
    }
  } catch (error) {
    if (error instanceof FixtureLedgerFileError) throw error;
    throw fileError("FIXTURE_LEDGER_PATH_INVALID", "Fixture ledger parent is unavailable", traceId);
  }
}

async function assertSecureRegularFile(path: string, traceId: string) {
  try {
    const metadata = await lstat(path);
    if (metadata.isSymbolicLink() || !metadata.isFile()) {
      throw fileError("FIXTURE_LEDGER_TYPE_INVALID", "Fixture ledger must be a regular file", traceId);
    }
    assertSecureMetadata(metadata, traceId);
    return metadata;
  } catch (error) {
    if (error instanceof FixtureLedgerFileError) throw error;
    throw ioError(error, traceId);
  }
}

function assertSecureMetadata(
  metadata: { readonly mode: number; readonly uid: number; isFile(): boolean },
  traceId: string
): void {
  if (!metadata.isFile()) {
    throw fileError("FIXTURE_LEDGER_TYPE_INVALID", "Fixture ledger must be a regular file", traceId);
  }
  if ((metadata.mode & 0o777) !== privateLedgerMode) {
    throw fileError("FIXTURE_LEDGER_PERMISSION_INVALID", "Fixture ledger permissions must be exactly 0600", traceId);
  }
  const uid = process.getuid?.();
  if (uid !== undefined && metadata.uid !== uid) {
    throw fileError("FIXTURE_LEDGER_PERMISSION_INVALID", "Fixture ledger must be owned by the current user", traceId);
  }
}

function assertDepth(
  value: unknown,
  depth: number,
  budget: { remaining: number },
  traceId: string
): void {
  if (depth > maximumLedgerDepth || budget.remaining <= 0) {
    throw fileError("FIXTURE_LEDGER_FORMAT_INVALID", "Fixture ledger exceeds structural bounds", traceId);
  }
  budget.remaining -= 1;
  if (value === null || typeof value !== "object") return;
  const entries = Array.isArray(value) ? value : Object.values(value as Record<string, unknown>);
  entries.forEach((entry) => assertDepth(entry, depth + 1, budget, traceId));
}

function isWithin(root: string, candidate: string): boolean {
  const pathFromRoot = relative(root, candidate);
  return pathFromRoot === "" || (!pathFromRoot.startsWith(`..${sep}`) && pathFromRoot !== "..");
}

function fileError(
  code: FixtureLedgerFileErrorCode,
  message: string,
  traceId: string
): FixtureLedgerFileError {
  return new FixtureLedgerFileError(code, message, traceId);
}

function ioError(error: unknown, traceId: string): FixtureLedgerFileError {
  if (isNodeError(error) && error.code === "ELOOP") {
    return fileError("FIXTURE_LEDGER_TYPE_INVALID", "Fixture ledger must not be a symbolic link", traceId);
  }
  return fileError("FIXTURE_LEDGER_IO", "Fixture ledger operation failed", traceId);
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && fileURLToPath(import.meta.url) === resolve(entry);
}

/* v8 ignore next 7 -- exercised through the process-level CLI contract */
if (isMainModule()) {
  const exitCode = await runFixtureClosureCli(process.argv.slice(2), {
    stdout: (message) => process.stdout.write(`${message}\n`),
    stderr: (message) => process.stderr.write(`${message}\n`)
  }, createProductionFixtureClosureComposition());
  process.exitCode = exitCode;
}
