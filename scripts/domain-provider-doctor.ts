import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { loadDomainProviderConfig, type DomainProviderConfig } from "../src/config/domain-providers.js";
import { loadProviderWorkerConfig } from "../src/config/provider-worker.js";
import { loadGatewayWriteMode } from "../src/config/write-mode.js";
import { workerDispatchOperationValues } from "../src/adapters/provider-worker-contract.js";
import {
  nyxIdV030RequiredCatalogOperations,
  nyxIdRequiredOperationIds,
  validateNyxIdCatalogContract
} from "../src/domain/nyxid-catalog-contract.js";

export type DoctorStatus = "PASS" | "BLOCKED_EXTERNAL" | "NOT_RUN";

export interface DoctorCheck {
  id: string;
  status: DoctorStatus;
  detail: string;
  prerequisite?: string;
}

export interface DomainPhaseDoctorReport {
  read: DoctorCheck;
  prepare: DoctorCheck;
  send: DoctorCheck;
}

export interface DomainProviderDoctorReport {
  readOnly: true;
  generatedAt: string;
  checks: DoctorCheck[];
  domains: Record<"awaken" | "tomorrowDao" | "eforest" | "token", DomainPhaseDoctorReport>;
}

export interface DoctorHttpRequest {
  method: "GET";
  authorization?: string;
}

export interface DomainProviderDoctorIo {
  readTextFile: (path: string) => Promise<string>;
  importModule: (path: string) => Promise<Record<string, unknown>>;
  requestJson: (url: URL, request: DoctorHttpRequest) => Promise<unknown>;
}

export interface DomainProviderDoctorOptions {
  rootDir?: string;
  env?: Record<string, string | undefined>;
  io?: DomainProviderDoctorIo;
  now?: () => Date;
}

interface RuntimeReadiness {
  status?: unknown;
  worker?: unknown;
  catalog?: unknown;
  dispatch?: unknown;
  domainProviders?: unknown;
  token?: unknown;
}

interface RuntimePhaseReadiness {
  configured?: unknown;
  status?: unknown;
}

interface RuntimeDomainReadiness {
  enabled?: unknown;
  read?: unknown;
  prepare?: unknown;
  send?: unknown;
}

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const requiredPins = {
  "@awaken-finance/agent-kit": "1.2.4",
  "@tomorrowdao/agent-skills": "0.2.0",
  "@eforest-finance/agent-skills": "0.4.3"
} as const;
const bundleContracts = [
  {
    file: "awaken-agent-kit.mjs",
    exports: ["getAwakenLiquidityPositions", "getAwakenPair", "getAwakenSwapQuote"]
  },
  {
    file: "tomorrowdao-agent-skills.mjs",
    exports: [
      "getTomorrowDaoProposalContext",
      "getTomorrowDaoNetworkProposal",
      "listTomorrowDaoNetworkProposals",
      "listTomorrowDaoProposalDiscussions"
    ]
  },
  {
    file: "eforest-agent-skills.mjs",
    exports: [
      "getEforestTokenSeedQuote",
      "getForestSchema",
      "getReadonlyForestNetworkConfig",
      "validateForestSchema"
    ]
  }
] as const;
const exactWorkerDispatchOperations = [
  "TRANSFER",
  "CONTRACT_WRITE",
  "CA_RECOVER",
  "CA_GUARDIAN_MUTATION",
  "AWAKEN_SWAP_APPROVE",
  "AWAKEN_SWAP",
  "DAO_PROPOSAL_CREATE",
  "DAO_VOTE",
  "NFT_COLLECTION_CREATE_APPROVE",
  "NFT_COLLECTION_CREATE",
  "NFT_ITEM_CREATE",
  "NFT_LIST_APPROVE",
  "NFT_LIST",
  "NFT_BUY_APPROVE",
  "NFT_BUY",
  "NFT_TRANSFER",
  "TOKEN_SEED_PAYMENT_APPROVE",
  "TOKEN_SEED_PURCHASE",
  "TOKEN_SEED_APPROVE",
  "TOKEN_CREATE",
  "TOKEN_ISSUE"
] as const;

export async function runDomainProviderDoctor(
  options: DomainProviderDoctorOptions = {}
): Promise<DomainProviderDoctorReport> {
  const rootDir = resolve(options.rootDir ?? repositoryRoot);
  const env = options.env ?? process.env;
  const io = options.io ?? defaultIo;
  const now = (options.now ?? (() => new Date()))();
  const checks: DoctorCheck[] = [];

  checks.push(await checkDependencyPins(rootDir, io));
  checks.push(await checkBundleImports(rootDir, io));

  const configuration = readConfiguration(env);
  checks.push(configuration.check);

  let catalogCheck = checkStaticCatalog();
  let endpointCheck = notRun(
    "gateway-read-endpoints",
    "Live Gateway reads were not configured",
    "Set DOMAIN_PROVIDER_DOCTOR_BASE_URL and, when required, DOMAIN_PROVIDER_DOCTOR_ADMIN_TOKEN"
  );
  let workerCheck = staticWorkerCheck(configuration.workerMode);
  const workerCapabilitiesCheck = checkWorkerCapabilities();
  let domains = staticDomainReadiness(configuration.domainConfig, configuration.writeMode, configuration.workerMode);
  let activationCheck = staticActivationCheck(configuration.domainConfig);

  if (configuration.gatewayBaseUrl !== undefined) {
    const runtime = await readRuntime(configuration.gatewayBaseUrl, configuration.adminToken, io);
    endpointCheck = runtime.endpointCheck;
    if (runtime.openApi !== undefined) {
      catalogCheck = checkRuntimeCatalog(runtime.openApi, runtime.readiness);
    } else {
      catalogCheck = blocked(
        "catalog-contract",
        "Runtime catalog could not be verified",
        "Restore read access to the Gateway OpenAPI endpoint and rerun the doctor"
      );
    }
    if (runtime.readiness !== undefined) {
      workerCheck = runtimeWorkerCheck(runtime.readiness);
      domains = {
        ...runtimeDomainReadiness(runtime.readiness, workerCheck.status === "PASS"),
        token: runtimeTokenReadiness(
          runtime.readiness,
          configuration.domainConfig,
          configuration.writeMode,
          configuration.workerMode,
          now
        )
      };
      activationCheck = runtimeActivationCheck(runtime.readiness, configuration.domainConfig);
    }
  }

  const tokenCheck = summarizeTokenReadiness(domains.token);
  const writesBlocked = [
    catalogCheck,
    endpointCheck,
    workerCapabilitiesCheck,
    workerCheck,
    activationCheck,
    tokenCheck
  ]
    .some((check) => check.status === "BLOCKED_EXTERNAL");
  if (writesBlocked) {
    domains = blockAllWritePhases(domains);
  }

  checks.push(
    catalogCheck,
    endpointCheck,
    workerCapabilitiesCheck,
    workerCheck,
    tokenCheck,
    activationCheck
  );

  return {
    readOnly: true,
    generatedAt: now.toISOString(),
    checks,
    domains
  };
}

export function hasBlockingDoctorCheck(report: DomainProviderDoctorReport): boolean {
  return (
    report.checks.some((check) => check.status === "BLOCKED_EXTERNAL") ||
    Object.values(report.domains).some((domain) =>
      [domain.read, domain.prepare, domain.send].some((phase) => phase.status === "BLOCKED_EXTERNAL")
    )
  );
}

export function formatDomainProviderDoctorReport(report: DomainProviderDoctorReport): string {
  const lines = [
    `domain-provider-doctor: read-only=${String(report.readOnly)}`,
    `domain-provider-doctor: generated-at=${report.generatedAt}`
  ];
  for (const check of report.checks) {
    lines.push(formatCheck(check));
  }
  for (const [domainName, domain] of Object.entries(report.domains)) {
    lines.push(formatCheck({ ...domain.read, id: `${domainName}.read` }));
    lines.push(formatCheck({ ...domain.prepare, id: `${domainName}.prepare` }));
    lines.push(formatCheck({ ...domain.send, id: `${domainName}.send` }));
  }
  return lines.join("\n");
}

async function checkDependencyPins(rootDir: string, io: DomainProviderDoctorIo): Promise<DoctorCheck> {
  try {
    const parsed = JSON.parse(await io.readTextFile(resolve(rootDir, "package.json"))) as unknown;
    const dependencies = readRecord(readRecord(parsed).dependencies);
    const drift = Object.entries(requiredPins).filter(([name, version]) => dependencies[name] !== version);
    if (drift.length > 0) {
      return blocked(
        "dependency-pins",
        "One or more reviewed provider dependency pins drifted",
        "Restore the exact reviewed provider versions in package.json and the lockfile"
      );
    }
    return pass("dependency-pins", `${Object.keys(requiredPins).length} reviewed provider dependencies are exactly pinned`);
  } catch {
    return blocked(
      "dependency-pins",
      "Provider dependency pins could not be read",
      "Restore a readable package.json with the reviewed exact provider versions"
    );
  }
}

async function checkBundleImports(rootDir: string, io: DomainProviderDoctorIo): Promise<DoctorCheck> {
  const failures: string[] = [];
  for (const contract of bundleContracts) {
    try {
      const imported = await io.importModule(resolve(rootDir, "dist/provider-skills", contract.file));
      const actualExports = Object.keys(imported).sort();
      const expectedExports = [...contract.exports].sort();
      if (JSON.stringify(actualExports) !== JSON.stringify(expectedExports)) {
        failures.push(`${contract.file}: export drift`);
        continue;
      }
      for (const exportName of contract.exports) {
        if (typeof imported[exportName] !== "function") {
          failures.push(`${contract.file}: non-function export`);
          break;
        }
      }
    } catch (error) {
      failures.push(`${contract.file}: import unavailable (${classifyError(error)})`);
    }
  }
  if (failures.length === 0) {
    return pass("bundle-imports", `${bundleContracts.length} curated read-only provider bundles import with exact exports`);
  }
  return blocked(
    "bundle-imports",
    `Curated provider bundle contract failed (${failures.join(", ")})`,
    "Run pnpm build:provider-skills and resolve any exact-export drift"
  );
}

function readConfiguration(env: Record<string, string | undefined>): {
  check: DoctorCheck;
  domainConfig?: DomainProviderConfig;
  writeMode?: "enabled" | "disabled";
  workerMode?: "disabled" | "managed" | "external";
  gatewayBaseUrl?: URL;
  adminToken?: string;
} {
  try {
    const domainConfig = loadDomainProviderConfig(env);
    const writeMode = loadGatewayWriteMode(env);
    const workerMode = loadProviderWorkerConfig(env).mode;
    const gatewayBaseUrl = readDoctorBaseUrl(env.DOMAIN_PROVIDER_DOCTOR_BASE_URL);
    const adminToken = readOptionalSecret(env.DOMAIN_PROVIDER_DOCTOR_ADMIN_TOKEN);
    return {
      check: pass("endpoint-config", "Provider and optional Gateway endpoint configuration is valid"),
      domainConfig,
      writeMode,
      workerMode,
      ...(gatewayBaseUrl === undefined ? {} : { gatewayBaseUrl }),
      ...(adminToken === undefined ? {} : { adminToken })
    };
  } catch {
    return {
      check: blocked(
        "endpoint-config",
        "Provider or Gateway endpoint configuration is invalid",
        "Correct endpoint, contract, cap, worker, and write-mode configuration before enabling a domain"
      )
    };
  }
}

function checkStaticCatalog(): DoctorCheck {
  const operationIds = nyxIdV030RequiredCatalogOperations.map((operation) => operation.operationId);
  const unique = new Set(operationIds);
  if (
    nyxIdV030RequiredCatalogOperations.length !== 72 ||
    nyxIdRequiredOperationIds.length !== 72 ||
    unique.size !== 72 ||
    operationIds.some((operationId, index) => nyxIdRequiredOperationIds[index] !== operationId)
  ) {
    return blocked(
      "catalog-contract",
      "The compiled v0.3 exact catalog is not the required 72-operation contract",
      "Restore the reviewed v0.3 catalog and regenerate the bilingual README sections"
    );
  }
  return pass("catalog-contract", "Compiled v0.3 catalog contains exactly 72 unique approved operations");
}

function checkRuntimeCatalog(openApi: unknown, readiness: RuntimeReadiness | undefined): DoctorCheck {
  const validation = validateNyxIdCatalogContract(openApi);
  const catalog = readiness === undefined ? undefined : readOptionalRecord(readiness.catalog);
  const readinessMatches =
    catalog !== undefined &&
    catalog.status === "ready" &&
    catalog.requiredOperationIds === 72 &&
    catalog.requiredOperationCount === 72 &&
    catalog.forbiddenOperationIdsPresent === 0;
  if (!validation.valid || !readinessMatches) {
    return blocked(
      "catalog-contract",
      "Runtime OpenAPI or readiness catalog drifted from the exact 72-operation contract",
      "Restore runtime/catalog agreement and rerun pnpm docs:api:check"
    );
  }
  return pass("catalog-contract", "Runtime OpenAPI and readiness match the exact 72-operation catalog");
}

function checkWorkerCapabilities(): DoctorCheck {
  const actual = [...workerDispatchOperationValues];
  const exact =
    actual.length === exactWorkerDispatchOperations.length &&
    new Set(actual).size === exactWorkerDispatchOperations.length &&
    actual.every((operation, index) => exactWorkerDispatchOperations[index] === operation);
  return exact
    ? pass(
        "worker-capabilities",
        "Compiled worker exposes the exact 21-operation one-effect dispatch contract"
      )
    : blocked(
        "worker-capabilities",
        "Compiled worker dispatch capabilities drifted",
        "Restore the reviewed one-effect worker operation set before any send"
      );
}

async function readRuntime(
  baseUrl: URL,
  adminToken: string | undefined,
  io: DomainProviderDoctorIo
): Promise<{
  endpointCheck: DoctorCheck;
  openApi?: unknown;
  readiness?: RuntimeReadiness;
}> {
  const request: DoctorHttpRequest = {
    method: "GET",
    ...(adminToken === undefined ? {} : { authorization: `Bearer ${adminToken}` })
  };
  try {
    const health = await io.requestJson(runtimeUrl(baseUrl, "/health"), request);
    const openApi = await io.requestJson(runtimeUrl(baseUrl, "/openapi.json"), request);
    const readiness = readRecord(
      await io.requestJson(runtimeUrl(baseUrl, "/admin/operator-readiness"), request)
    ) as RuntimeReadiness;
    if (readRecord(health).ok !== true) {
      throw new Error("health not ready");
    }
    return {
      endpointCheck: pass(
        "gateway-read-endpoints",
        "GET-only health, OpenAPI, and operator-readiness checks responded"
      ),
      openApi,
      readiness
    };
  } catch {
    return {
      endpointCheck: blocked(
        "gateway-read-endpoints",
        "One or more GET-only Gateway checks were unavailable",
        "Provide read access to health, OpenAPI, and admin operator readiness; do not enable writes for the doctor"
      )
    };
  }
}

function staticWorkerCheck(workerMode: "disabled" | "managed" | "external" | undefined): DoctorCheck {
  if (workerMode === undefined) {
    return blocked(
      "worker-readiness",
      "Worker configuration could not be evaluated",
      "Correct provider worker configuration and rerun the doctor"
    );
  }
  return notRun(
    "worker-readiness",
    workerMode === "disabled" ? "Provider worker is disabled" : "Worker health requires live Gateway readiness",
    workerMode === "disabled"
      ? "Configure the isolated provider worker only when governed sends are required"
      : "Set DOMAIN_PROVIDER_DOCTOR_BASE_URL to verify redacted worker health"
  );
}

function runtimeWorkerCheck(readiness: RuntimeReadiness): DoctorCheck {
  const worker = readOptionalRecord(readiness.worker);
  if (worker?.status === "ready" && worker.healthy === true) {
    return pass(
      "worker-readiness",
      "Runtime reports the isolated provider worker healthy with exact capability negotiation"
    );
  }
  if (worker?.status === "disabled" || worker?.mode === "disabled") {
    return notRun(
      "worker-readiness",
      "Runtime provider worker is disabled",
      "Configure the isolated worker only when governed sends are required"
    );
  }
  return blocked(
    "worker-readiness",
    "Runtime provider worker is not healthy",
    "Restore worker configuration, journal key source, socket connectivity, and health before send"
  );
}

function staticDomainReadiness(
  config: DomainProviderConfig | undefined,
  writeMode: "enabled" | "disabled" | undefined,
  workerMode: "disabled" | "managed" | "external" | undefined
): DomainProviderDoctorReport["domains"] {
  if (config === undefined) {
    return blockedDomains("Valid domain provider configuration is required");
  }
  return {
    awaken: staticDomain(
      "awaken",
      config.awaken.enabled,
      config.awaken.apiBaseUrl !== undefined,
      Object.values(config.awaken.chains).some((chain) => chain.writeEnabled && chain.contracts !== undefined),
      writeMode,
      workerMode
    ),
    tomorrowDao: staticDomain(
      "tomorrowDao",
      config.tomorrowDao.enabled,
      config.tomorrowDao.apiBaseUrl !== undefined,
      config.tomorrowDao.authBaseUrl !== undefined &&
        Object.values(config.tomorrowDao.chains).some(
          (chain) => chain.writeEnabled && chain.contracts !== undefined
        ),
      writeMode,
      workerMode
    ),
    eforest: staticDomain(
      "eforest",
      config.eforest.enabled,
      config.eforest.apiBaseUrl !== undefined,
      config.eforest.cmsBaseUrl !== undefined &&
        Object.values(config.eforest.chains).some(
          (chain) => chain.writeEnabled && chain.contracts !== undefined
        ),
      writeMode,
      workerMode
    ),
    token: staticTokenReadiness(config, writeMode, workerMode)
  };
}

function staticTokenReadiness(
  config: DomainProviderConfig | undefined,
  writeMode: "enabled" | "disabled" | undefined,
  workerMode: "disabled" | "managed" | "external" | undefined
): DomainPhaseDoctorReport {
  const token = config?.eforest.token;
  if (token === undefined || !token.quoteEnabled) {
    return notRunDomain("Token quote and lifecycle configuration are disabled");
  }
  if (token.contractSet === undefined) {
    return blockedDomain("The exact AELF/tDVV Token contract set is required");
  }
  const writeConfigured = Object.values(token.chains).some(
    (chain) => chain.writeEnabled && chain.contracts !== undefined
  );
  const read = pass(
    "token.read",
    "Curated read-only Token quote export and exact chain contract set are configured"
  );
  const prepare = writeConfigured
    ? pass("token.prepare", "Reviewed Token lifecycle contracts are configured")
    : notRun(
        "token.prepare",
        "Token prepare is disabled",
        "Enable one reviewed Token write chain only for a bounded acceptance case"
      );
  const send = writeConfigured && writeMode === "enabled" && workerMode !== undefined && workerMode !== "disabled"
    ? blocked(
        "token.send",
        "Token send lacks current run-bound independent cap evidence",
        "Record a newly explicit same-owner complete Token cap before any purchase"
      )
    : notRun(
        "token.send",
        "Token send is disabled",
        "A quote or configured contract set never authorizes Token spending"
      );
  return { read, prepare, send };
}

function runtimeTokenReadiness(
  readiness: RuntimeReadiness,
  config: DomainProviderConfig | undefined,
  writeMode: "enabled" | "disabled" | undefined,
  workerMode: "disabled" | "managed" | "external" | undefined,
  now: Date
): DomainPhaseDoctorReport {
  const configured = staticTokenReadiness(config, writeMode, workerMode);
  if (configured.read.status !== "PASS") {
    return configured;
  }
  const token = readOptionalRecord(readiness.token);
  const quote = readOptionalRecord(token?.quote);
  const contracts = readOptionalRecord(token?.contracts);
  const expiresAt = typeof quote?.expiresAt === "string" ? Date.parse(quote.expiresAt) : Number.NaN;
  const quoteFresh =
    quote?.status === "fresh" &&
    Number.isFinite(expiresAt) &&
    expiresAt > now.getTime();
  const contractsReady =
    contracts?.status === "ready" &&
    contracts.AELF === "ready" &&
    contracts.tDVV === "ready";
  if (!quoteFresh || !contractsReady) {
    return blockedDomain(
      "Runtime Token quote freshness and exact AELF/tDVV contract attestation are required"
    );
  }
  return configured;
}

function summarizeTokenReadiness(token: DomainPhaseDoctorReport): DoctorCheck {
  if (token.read.status === "PASS") {
    return pass("token-runtime-readiness", "Runtime Token quote and contract attestation are current");
  }
  if (token.read.status === "NOT_RUN") {
    return notRun(
      "token-runtime-readiness",
      "Runtime Token readiness was not required",
      token.read.prerequisite ?? "Token lifecycle is disabled"
    );
  }
  return blocked(
    "token-runtime-readiness",
    "Runtime Token readiness is stale, unknown, or incomplete",
    "Restore a current quote and exact chain contracts before any prepare or send"
  );
}

function staticDomain(
  domain: string,
  enabled: boolean,
  readConfigured: boolean,
  prepareConfigured: boolean,
  writeMode: "enabled" | "disabled" | undefined,
  workerMode: "disabled" | "managed" | "external" | undefined
): DomainPhaseDoctorReport {
  if (!enabled) {
    return notRunDomain("Provider is disabled by configuration");
  }
  const read = readConfigured
    ? pass(`${domain}.read`, "Read endpoint configuration is present")
    : blocked(`${domain}.read`, "Read endpoint configuration is missing", "Configure the reviewed provider endpoint");
  const prepare = prepareConfigured
    ? pass(`${domain}.prepare`, "Write contracts and bounded policy configuration are present")
    : notRun(
        `${domain}.prepare`,
        "Prepare is not enabled for a configured chain",
        "Configure reviewed chain contracts, fixture rights/assets, and bounded policy caps"
      );
  const send =
    prepareConfigured && writeMode === "enabled" && workerMode !== undefined && workerMode !== "disabled"
      ? notRun(
          `${domain}.send`,
          "Send configuration is present but live worker health was not checked",
          "Run the GET-only doctor against a live Gateway before any prepare -> approval -> send acceptance"
        )
      : notRun(
          `${domain}.send`,
          "Governed send is disabled",
          "Enable bounded writes and a healthy isolated worker only for an explicitly approved fixture"
        );
  return { read, prepare, send };
}

function runtimeDomainReadiness(
  readiness: RuntimeReadiness,
  workerReady: boolean
): Omit<DomainProviderDoctorReport["domains"], "token"> {
  const domains = readOptionalRecord(readiness.domainProviders);
  if (domains === undefined) {
    return blockedDomains("Runtime readiness must expose per-domain read, prepare, and send state");
  }
  return {
    awaken: mapRuntimeDomain("awaken", domains.awaken, workerReady),
    tomorrowDao: mapRuntimeDomain("tomorrowDao", domains.tomorrowDao, workerReady),
    eforest: mapRuntimeDomain("eforest", domains.eforest, workerReady)
  };
}

function mapRuntimeDomain(domain: string, value: unknown, workerReady: boolean): DomainPhaseDoctorReport {
  const runtime = readOptionalRecord(value) as RuntimeDomainReadiness | undefined;
  if (runtime === undefined) {
    return blockedDomain("Runtime did not report this provider");
  }
  return {
    read: mapRuntimePhase(`${domain}.read`, runtime.read, "Configure the provider endpoint and restore upstream read access"),
    prepare: mapRuntimePhase(
      `${domain}.prepare`,
      runtime.prepare,
      "Configure reviewed contracts, bounded policy caps, and required fixture rights/assets"
    ),
    send: mapRuntimeSendPhase(
      `${domain}.send`,
      runtime.send,
      workerReady,
      "Enable bounded writes and restore the isolated worker before prepare -> human approval -> send"
    )
  };
}

function mapRuntimeSendPhase(
  id: string,
  value: unknown,
  workerReady: boolean,
  prerequisite: string
): DoctorCheck {
  const phase = mapRuntimePhase(id, value, prerequisite);
  if (phase.status !== "PASS" || workerReady) {
    return phase;
  }
  return blocked(
    id,
    "Runtime send readiness contradicts worker health",
    "Restore a healthy isolated worker before any domain send can be ready"
  );
}

function mapRuntimePhase(id: string, value: unknown, prerequisite: string): DoctorCheck {
  const phase = readOptionalRecord(value) as RuntimePhaseReadiness | undefined;
  if (phase?.status === "ready" && phase.configured === true) {
    return pass(id, "Runtime readiness reports this phase ready");
  }
  if (phase?.status === "disabled") {
    return notRun(id, "Runtime readiness reports this phase disabled", prerequisite);
  }
  return blocked(id, "Runtime readiness reports this phase degraded or incomplete", prerequisite);
}

function blockedDomains(prerequisite: string): DomainProviderDoctorReport["domains"] {
  return {
    awaken: blockedDomain(prerequisite),
    tomorrowDao: blockedDomain(prerequisite),
    eforest: blockedDomain(prerequisite),
    token: blockedDomain(prerequisite)
  };
}

function staticActivationCheck(config: DomainProviderConfig | undefined): DoctorCheck {
  if (config === undefined) {
    return blocked(
      "activation-boundary",
      "Write-family activation could not be evaluated",
      "Restore valid provider configuration before any prepare or send"
    );
  }
  const activeFamilies = configuredWriteFamilies(config);
  if (activeFamilies.length > 1) {
    return blocked(
      "activation-boundary",
      "More than one write family is configured",
      "Disable every write family except the single reviewed acceptance family"
    );
  }
  return pass(
    "activation-boundary",
    `${activeFamilies.length} configured write family satisfies the single-family boundary`
  );
}

function runtimeActivationCheck(
  readiness: RuntimeReadiness,
  config: DomainProviderConfig | undefined
): DoctorCheck {
  const dispatch = readOptionalRecord(readiness.dispatch);
  if (
    readiness.status !== "ready" ||
    dispatch === undefined ||
    dispatch.status !== "ready" ||
    !Number.isSafeInteger(dispatch.unknownCount) ||
    Number(dispatch.unknownCount) < 0 ||
    Number(dispatch.unknownCount) > 0 ||
    dispatch.errorCode !== undefined
  ) {
    return blocked(
      "activation-boundary",
      "Runtime readiness or durable dispatch state is degraded",
      "Restore required readiness and reconcile every UNKNOWN dispatch before continuing"
    );
  }
  const domains = readOptionalRecord(readiness.domainProviders);
  if (domains === undefined) {
    return blocked(
      "activation-boundary",
      "Runtime write-family state is unavailable",
      "Restore sanitized per-domain readiness before any prepare or send"
    );
  }
  const runtimeFamilies = ["awaken", "tomorrowDao", "eforest"].filter((name) => {
    const domain = readOptionalRecord(domains[name]);
    const prepare = readOptionalRecord(domain?.prepare);
    const send = readOptionalRecord(domain?.send);
    return prepare?.status === "ready" || send?.status === "ready";
  });
  const tokenActive = config?.eforest.token === undefined
    ? false
    : Object.values(config.eforest.token.chains).some((chain) => chain.writeEnabled);
  const activeCount = runtimeFamilies.length + (tokenActive ? 1 : 0);
  if (activeCount > 1) {
    return blocked(
      "activation-boundary",
      "Runtime reports more than one active write family",
      "Disable every write family except the single reviewed acceptance family"
    );
  }
  return pass(
    "activation-boundary",
    `${activeCount} active write family satisfies the runtime boundary`
  );
}

function configuredWriteFamilies(config: DomainProviderConfig): string[] {
  const active: string[] = [];
  if (Object.values(config.awaken.chains).some((chain) => chain.writeEnabled)) active.push("awaken");
  if (Object.values(config.tomorrowDao.chains).some((chain) => chain.writeEnabled)) active.push("tomorrowDao");
  if (Object.values(config.eforest.chains).some((chain) => chain.writeEnabled)) active.push("eforest");
  if (
    config.eforest.token !== undefined &&
    Object.values(config.eforest.token.chains).some((chain) => chain.writeEnabled)
  ) {
    active.push("token");
  }
  return active;
}

function blockAllWritePhases(
  domains: DomainProviderDoctorReport["domains"]
): DomainProviderDoctorReport["domains"] {
  return Object.fromEntries(
    Object.entries(domains).map(([name, domain]) => [
      name,
      {
        ...domain,
        prepare: blocked(
          `${name}.prepare`,
          "Prepare is blocked by a required readiness gate",
          "Resolve every blocking catalog, worker, dispatch, Token, and activation check before prepare"
        ),
        send: blocked(
          `${name}.send`,
          "Send is blocked by a required readiness gate",
          "Resolve every blocking catalog, worker, dispatch, Token, and activation check before send"
        )
      }
    ])
  ) as unknown as DomainProviderDoctorReport["domains"];
}

function blockedDomain(prerequisite: string): DomainPhaseDoctorReport {
  return {
    read: blocked("domain.read", "Read readiness could not be evaluated", prerequisite),
    prepare: blocked("domain.prepare", "Prepare readiness could not be evaluated", prerequisite),
    send: blocked("domain.send", "Send readiness could not be evaluated", `${prerequisite}; verify worker readiness`)
  };
}

function notRunDomain(prerequisite: string): DomainPhaseDoctorReport {
  return {
    read: notRun("domain.read", "Read check was not run", prerequisite),
    prepare: notRun("domain.prepare", "Prepare check was not run", prerequisite),
    send: notRun("domain.send", "Send check was not run", prerequisite)
  };
}

function readDoctorBaseUrl(value: string | undefined): URL | undefined {
  const trimmed = value?.trim();
  if (trimmed === undefined || trimmed.length === 0) {
    return undefined;
  }
  const url = new URL(trimmed);
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.search.length > 0 ||
    url.hash.length > 0
  ) {
    throw new Error("Invalid doctor base URL");
  }
  url.pathname = `${url.pathname.replace(/\/+$/u, "")}/`;
  return url;
}

function runtimeUrl(baseUrl: URL, pathname: string): URL {
  return new URL(pathname.replace(/^\//u, ""), baseUrl);
}

function readOptionalSecret(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (trimmed === undefined || trimmed.length === 0) {
    return undefined;
  }
  if (/\r|\n|\u0000/u.test(trimmed)) {
    throw new Error("Invalid doctor token");
  }
  return trimmed;
}

function readRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Expected an object");
  }
  return value as Record<string, unknown>;
}

function readOptionalRecord(value: unknown): Record<string, unknown> | undefined {
  try {
    return readRecord(value);
  } catch {
    return undefined;
  }
}

function classifyError(error: unknown): string {
  if (!(error instanceof Error)) {
    return "unknown error";
  }
  const code = (error as Error & { code?: unknown }).code;
  return typeof code === "string" ? `${error.name}/${code}` : error.name;
}

function pass(id: string, detail: string): DoctorCheck {
  return { id, status: "PASS", detail };
}

function blocked(id: string, detail: string, prerequisite: string): DoctorCheck {
  return { id, status: "BLOCKED_EXTERNAL", detail, prerequisite };
}

function notRun(id: string, detail: string, prerequisite: string): DoctorCheck {
  return { id, status: "NOT_RUN", detail, prerequisite };
}

function formatCheck(check: DoctorCheck): string {
  const prerequisite = check.prerequisite === undefined ? "" : `; prerequisite=${check.prerequisite}`;
  return `domain-provider-doctor: ${check.id}: ${check.status}; ${check.detail}${prerequisite}`;
}

const defaultIo: DomainProviderDoctorIo = {
  readTextFile: async (path) => await readFile(path, "utf8"),
  importModule: async (path) => await inspectBundleInCleanNode(path),
  requestJson: async (url, request) => {
    const response = await fetch(url, {
      method: request.method,
      ...(request.authorization === undefined
        ? {}
        : { headers: { Authorization: request.authorization } }),
      redirect: "error"
    });
    if (!response.ok) {
      throw new Error("Doctor GET request failed");
    }
    return await response.json();
  }
};

async function inspectBundleInCleanNode(path: string): Promise<Record<string, unknown>> {
  const probe = [
    "import(process.argv[1]).then((module) => {",
    "  const exports = Object.fromEntries(Object.entries(module).map(([name, value]) => [name, typeof value]));",
    "  process.stdout.write(JSON.stringify(exports));",
    "}).catch(() => process.exit(1));"
  ].join("\n");
  const stdout = await new Promise<string>((resolvePromise, reject) => {
    execFile(
      process.execPath,
      ["--eval", probe, pathToFileURL(path).href],
      {
        encoding: "utf8",
        env: { NODE_ENV: "production" },
        maxBuffer: 32_768,
        timeout: 10_000,
        windowsHide: true
      },
      (error, output) => {
        if (error !== null) {
          reject(new Error("Clean Node bundle import failed"));
          return;
        }
        resolvePromise(output);
      }
    );
  });
  const exportTypes = readRecord(JSON.parse(stdout) as unknown);
  return Object.fromEntries(
    Object.entries(exportTypes).map(([name, type]) => [
      name,
      type === "function" ? () => undefined : null
    ])
  );
}

async function main(): Promise<void> {
  try {
    const report = await runDomainProviderDoctor();
    console.log(formatDomainProviderDoctorReport(report));
    if (hasBlockingDoctorCheck(report)) {
      process.exitCode = 1;
    }
  } catch {
    console.error("domain-provider-doctor: BLOCKED_EXTERNAL; doctor execution failed without exposing details");
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  void main();
}
