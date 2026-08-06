import { constants as fsConstants } from "node:fs";
import { lstat, open, realpath, rename, rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  LIVE_CASE_CATALOG,
  LiveAcceptanceError,
  assertCanonicalPublicTransactionReference,
  confirmNormalReservation,
  confirmTokenReservation,
  createInitialLiveLedger,
  parsePrivateLiveLedger,
  recordTokenQuoteObservation,
  reserveNormalBudget,
  reserveTokenBudget,
  revalidateTokenBudget,
  type ExternalPrerequisiteCode,
  type LiveChainId,
  type LiveDomain,
  type LiveStopReason,
  type PrivateLiveCase,
  type PrivateLiveLedger,
  type RollbackSnapshot,
  type TokenRevalidationInput
} from "../src/domain/live-acceptance.js";

const privateLedgerMode = 0o600;
const maxPrivateLedgerBytes = 1_048_576;
const maxPrivateLedgerDepth = 24;

export type LiveLedgerErrorCode =
  | "LIVE_LEDGER_PATH_INVALID"
  | "LIVE_LEDGER_PERMISSION_INVALID"
  | "LIVE_LEDGER_TYPE_INVALID"
  | "LIVE_LEDGER_FORMAT_INVALID"
  | "LIVE_LEDGER_IO";

export class LiveLedgerError extends Error {
  readonly code: LiveLedgerErrorCode;
  readonly traceId: string;

  constructor(code: LiveLedgerErrorCode, message: string, traceId: string) {
    super(message);
    this.name = "LiveLedgerError";
    this.code = code;
    this.traceId = traceId;
  }
}

export interface PrivateLedgerRepository {
  create(ledger: PrivateLiveLedger): Promise<void>;
  load(): Promise<PrivateLiveLedger>;
  save(ledger: PrivateLiveLedger): Promise<void>;
}

export interface LiveExecutionCase {
  readonly caseId: string;
  readonly chainId: LiveChainId;
  readonly domain: LiveDomain;
  readonly contract: string;
  readonly method: string;
  readonly valueRaw: string;
  readonly allowanceRaw: string;
  readonly feeCapRaw: string;
  readonly operatorCaseCapRaw: string;
  readonly publicValueCapRaw?: string | undefined;
  readonly publicValueSymbol?: string | undefined;
  readonly publicValueDecimals?: number | undefined;
  readonly expiresAt: string;
  readonly risk: string;
  readonly payloadHash: string;
  readonly verifyDuplicateSend?: boolean | undefined;
  readonly tokenQuote?: TokenRevalidationInput | undefined;
}

export interface LiveAcceptanceRequest {
  readonly execute: boolean;
  readonly runId?: string | undefined;
  readonly revision?: string | undefined;
  readonly targetChain?: "tDVV" | undefined;
  readonly rollbackSnapshot?: RollbackSnapshot | undefined;
  readonly normalCapRaw?: string | undefined;
  readonly localHumanAcknowledged?: boolean | undefined;
  readonly mobileDeliveryUnusedAcknowledged?: boolean | undefined;
  readonly approvalProvider?: "LOCAL" | "NYXID" | undefined;
  readonly decisionOwner?: string | undefined;
  readonly intentOwner?: string | undefined;
  readonly cases?: readonly LiveExecutionCase[] | undefined;
  readonly abortSignal?: AbortSignal | undefined;
}

export interface LiveImmutablePreview {
  readonly caseId: string;
  readonly chainId: LiveChainId;
  readonly domain: LiveDomain;
  readonly contract: string;
  readonly method: string;
  readonly valueRaw: string;
  readonly allowanceRaw: string;
  readonly feeCapRaw: string;
  readonly expiresAt: string;
  readonly risk: string;
  readonly payloadHash: string;
  readonly publicValueCapRaw?: string | undefined;
  readonly publicValueSymbol?: string | undefined;
  readonly publicValueDecimals?: number | undefined;
}

export interface LiveRuntimeBoundary {
  readPreflight(): Promise<{
    readonly readiness: "READY" | "DEGRADED";
    readonly unknownDispatchCount: number;
    readonly providerStable: boolean;
    readonly contractSetStable: boolean;
    readonly allowanceStable: boolean;
    readonly secretFindings: number;
  }>;
  readConfiguration(): Promise<{
    readonly gatewayWriteMode: "disabled" | "enabled";
    readonly enabledDomains: readonly LiveDomain[];
    readonly approvalProvider: "LOCAL" | "NYXID";
  }>;
  readCaseGate(caseId: string): Promise<
    | { readonly status: "READY" }
    | { readonly status: "BLOCKED_EXTERNAL"; readonly prerequisiteCode: ExternalPrerequisiteCode }
  >;
  setDomain(domain: LiveDomain, enabled: boolean): Promise<void>;
  prepare(input: LiveImmutablePreview): Promise<{
    readonly prepareId: string;
    readonly preview: LiveImmutablePreview;
  }>;
  requestLocalApproval(input: {
    readonly prepareId: string;
    readonly preview: LiveImmutablePreview;
    readonly intentOwner: string;
  }): Promise<{
    readonly approved: boolean;
    readonly decisionOwner: string;
    readonly provider: "LOCAL";
  }>;
  sendPrepared(body: { readonly prepareId: string }): Promise<{
    readonly prepareId: string;
    readonly status: "IN_PROGRESS" | "CONFIRMED";
    readonly duplicateEffectCount: number;
  }>;
  reconcile(input: { readonly prepareId: string }): Promise<
    | {
        readonly status: "CONFIRMED";
        readonly confirmationId: string;
        readonly transactionReference: string;
        readonly valueRaw: string;
        readonly allowanceRaw: string;
        readonly feeRaw: string;
        readonly effectCount: number;
        readonly publicValueRaw?: string | undefined;
        readonly publicValueSymbol?: string | undefined;
        readonly publicValueDecimals?: number | undefined;
      }
    | { readonly status: "FAILED" | "UNKNOWN" | "PENDING" }
  >;
  rollbackToSafeDefaults(): Promise<void>;
}

export interface LiveRunnerResult {
  readonly mode: "PREFLIGHT" | "STOPPED" | "COMPLETE";
  readonly exitCode: 0 | 1;
  readonly rollbackVerified: boolean;
}

interface PrivateLedgerRepositoryOptions {
  readonly ledgerPath: string;
  readonly repositoryRoot: string;
  readonly traceId?: string;
}

export function createPrivateLedgerRepository(
  options: PrivateLedgerRepositoryOptions
): PrivateLedgerRepository {
  const traceId = options.traceId ?? `live-ledger-${randomUUID()}`;
  if (!isAbsolute(options.ledgerPath) || !isAbsolute(options.repositoryRoot)) {
    throw ledgerError("LIVE_LEDGER_PATH_INVALID", "Private ledger requires absolute paths", traceId);
  }
  const ledgerPath = resolve(options.ledgerPath);
  const repositoryRoot = resolve(options.repositoryRoot);
  if (isWithin(repositoryRoot, ledgerPath)) {
    throw ledgerError(
      "LIVE_LEDGER_PATH_INVALID",
      "Private ledger must be outside the repository",
      traceId
    );
  }

  return {
    async create(ledger) {
      await assertCanonicalOutsidePath(ledgerPath, repositoryRoot, traceId);
      try {
        await lstat(ledgerPath);
        throw ledgerError("LIVE_LEDGER_TYPE_INVALID", "Private ledger target already exists", traceId);
      } catch (error) {
        if (error instanceof LiveLedgerError) throw error;
        if (!isNodeError(error) || error.code !== "ENOENT") throw ioError(error, traceId);
      }
      await atomicPersist(ledgerPath, parsePrivateLiveLedger(ledger), traceId);
      await assertSecureRegularFile(ledgerPath, traceId);
    },

    async load() {
      await assertCanonicalOutsidePath(ledgerPath, repositoryRoot, traceId);
      return readPrivateLedger(ledgerPath, traceId);
    },

    async save(ledger) {
      await assertCanonicalOutsidePath(ledgerPath, repositoryRoot, traceId);
      await assertSecureRegularFile(ledgerPath, traceId);
      const validated = parsePrivateLiveLedger(ledger);
      await atomicPersist(ledgerPath, validated, traceId);
      await assertSecureRegularFile(ledgerPath, traceId);
    }
  };
}

export function parseLiveAcceptanceArgs(args: readonly string[]): LiveAcceptanceRequest {
  if (args.length === 0) return { execute: false };
  const values = new Map<string, string>();
  const switches = new Set<string>();
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === "--execute" || argument === "--ack-local-owner" || argument === "--ack-no-mobile") {
      switches.add(argument);
      continue;
    }
    if (argument === undefined || !argument.startsWith("--")) {
      throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Live runner arguments are invalid", "live-cli");
    }
    const value = args[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Live runner argument value is missing", "live-cli");
    }
    values.set(argument, value);
    index += 1;
  }
  const allowed = new Set([
    "--run-id",
    "--revision",
    "--target-chain",
    "--normal-cap-raw",
    "--approval-provider",
    "--decision-owner",
    "--intent-owner",
    "--rollback-snapshot-json"
  ]);
  if ([...values.keys()].some((key) => !allowed.has(key))) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Live runner contains an unknown argument", "live-cli");
  }
  let rollbackSnapshot: RollbackSnapshot | undefined;
  const snapshotJson = values.get("--rollback-snapshot-json");
  if (snapshotJson !== undefined) {
    try {
      const parsed = JSON.parse(snapshotJson) as unknown;
      rollbackSnapshot = parsePrivateLiveLedger({
        ...createInitialLiveLedger({
          runId: "cli-snapshot-validation",
          revision: "abcdef1",
          timestamp: "2030-01-01T00:00:00.000Z",
          normalCapRaw: "1",
          rollbackSnapshot: parsed as RollbackSnapshot
        })
      }).rollbackSnapshot;
    } catch {
      throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Rollback snapshot is invalid", "live-cli");
    }
  }
  const provider = values.get("--approval-provider");
  const targetChain = values.get("--target-chain");
  return {
    execute: switches.has("--execute"),
    ...(values.get("--run-id") === undefined ? {} : { runId: values.get("--run-id") }),
    ...(values.get("--revision") === undefined ? {} : { revision: values.get("--revision") }),
    ...(targetChain === "tDVV" ? { targetChain } : {}),
    ...(values.get("--normal-cap-raw") === undefined ? {} : { normalCapRaw: values.get("--normal-cap-raw") }),
    ...(provider === "LOCAL" || provider === "NYXID" ? { approvalProvider: provider } : {}),
    ...(values.get("--decision-owner") === undefined ? {} : { decisionOwner: values.get("--decision-owner") }),
    ...(values.get("--intent-owner") === undefined ? {} : { intentOwner: values.get("--intent-owner") }),
    ...(rollbackSnapshot === undefined ? {} : { rollbackSnapshot }),
    localHumanAcknowledged: switches.has("--ack-local-owner"),
    mobileDeliveryUnusedAcknowledged: switches.has("--ack-no-mobile")
  };
}

export const LIVE_ACCEPTANCE_HELP = [
  "Live acceptance runner",
  "Read-only preflight is the default; it performs zero prepare/send/broadcast calls.",
  "--execute is an explicit write opt-in and still requires all current run acknowledgements/caps.",
  "The private ledger must use an absolute path outside the repository with exact Unix mode 0600.",
  "Mobile delivery remains unused; approval must be LOCAL and made by the same intent owner.",
  "Library execution additionally requires a reviewed closed case plan and injected Gateway runtime boundary."
].join("\n");

export async function runLiveAcceptanceCli(
  args: readonly string[],
  io: {
    readonly stdout: (message: string) => void;
    readonly stderr: (message: string) => void;
  }
): Promise<0 | 1> {
  if (args.length === 0 || args.includes("--help")) {
    io.stdout(LIVE_ACCEPTANCE_HELP);
    return 0;
  }
  try {
    const parsed = parseLiveAcceptanceArgs(args);
    io.stdout(LIVE_ACCEPTANCE_HELP);
    io.stdout(parsed.execute
      ? "PREFLIGHT: execution window is incomplete without the injected reviewed case/runtime boundary; zero writes performed."
      : "PREFLIGHT: zero writes performed.");
    return 0;
  } catch (error) {
    const code = error instanceof LiveLedgerError ? error.code : "LIVE_LEDGER_FORMAT_INVALID";
    const traceId = error instanceof LiveLedgerError ? error.traceId : "live-cli";
    io.stderr(`live-acceptance: failed code=${code} traceId=${traceId}`);
    return 1;
  }
}

export function installLiveSignalHandlers(
  controller: AbortController,
  target: {
    on(event: "SIGINT" | "SIGTERM", listener: () => void): unknown;
    off(event: "SIGINT" | "SIGTERM", listener: () => void): unknown;
  } = process
): () => void {
  const abort = () => controller.abort();
  target.on("SIGINT", abort);
  target.on("SIGTERM", abort);
  let cleaned = false;
  return () => {
    if (cleaned) return;
    cleaned = true;
    target.off("SIGINT", abort);
    target.off("SIGTERM", abort);
  };
}

export async function runLiveAcceptance(input: {
  readonly request: LiveAcceptanceRequest;
  readonly runtime: LiveRuntimeBoundary;
  readonly repository?: PrivateLedgerRepository;
}): Promise<LiveRunnerResult> {
  const { request, runtime, repository } = input;
  const [preflight, configuration] = await Promise.all([
    runtime.readPreflight(),
    runtime.readConfiguration()
  ]);
  if (!isCompleteExecutionRequest(request) || repository === undefined) {
    return { mode: "PREFLIGHT", exitCode: 0, rollbackVerified: false };
  }

  let ledger: PrivateLiveLedger;
  try {
    ledger = await repository.load();
  } catch (error) {
    if (!(error instanceof LiveLedgerError) || error.code !== "LIVE_LEDGER_IO") throw error;
    ledger = createInitialLiveLedger({
      runId: request.runId,
      revision: request.revision,
      timestamp: new Date().toISOString(),
      normalCapRaw: request.normalCapRaw,
      rollbackSnapshot: request.rollbackSnapshot
    });
    await repository.create(ledger);
  }

  let stopReason = initialStopReason(preflight, configuration);
  if (
    ledger.mode === "COMPLETE" &&
    ledger.rollbackVerified &&
    stopReason === undefined &&
    configuration.gatewayWriteMode === "disabled" &&
    configuration.enabledDomains.length === 0 &&
    configuration.approvalProvider === "NYXID"
  ) {
    return { mode: "COMPLETE", exitCode: 0, rollbackVerified: true };
  }
  if (ledger.cases.some(({ dispatchState }) =>
    dispatchState === "PREPARED" ||
    dispatchState === "APPROVED" ||
    dispatchState === "PENDING" ||
    dispatchState === "UNKNOWN"
  )) {
    stopReason = "UNKNOWN_DISPATCH";
  }
  if (
    ledger.runId !== request.runId ||
    ledger.revision !== request.revision ||
    ledger.normalBudget.capRaw !== request.normalCapRaw ||
    ledger.mode === "STOPPED" ||
    ledger.degraded
  ) {
    stopReason ??= "BUDGET_MISMATCH";
  }
  let encounteredException = false;

  if (stopReason === undefined) {
    ledger = await persist(repository, {
      ...ledger,
      mode: "EXECUTING",
      updatedAt: nextTimestamp(ledger),
      rollbackVerified: false
    });
    try {
      for (const executionCase of request.cases) {
        if (request.abortSignal?.aborted === true) {
          stopReason = "SIGNAL";
          break;
        }
        const currentPreflight = await runtime.readPreflight();
        const currentConfiguration = await runtime.readConfiguration();
        stopReason = initialStopReason(currentPreflight, currentConfiguration);
        if (stopReason !== undefined) break;

        const descriptor = LIVE_CASE_CATALOG.find(({ caseId }) => caseId === executionCase.caseId);
        if (
          descriptor === undefined ||
          descriptor.classification !== "WRITE" ||
          descriptor.domain !== executionCase.domain ||
          descriptor.chainId !== executionCase.chainId ||
          (descriptor.budgetClass === "NORMAL" && executionCase.chainId !== "tDVV")
        ) {
          stopReason = "CONTRACT_DRIFT";
          break;
        }
        if (!isSafeExecutionCase(executionCase, ledger.updatedAt)) {
          stopReason = "CONTRACT_DRIFT";
          break;
        }

        const gate = await runtime.readCaseGate(executionCase.caseId);
        if (gate.status === "BLOCKED_EXTERNAL") {
          ledger = await updateCaseAndPersist(repository, ledger, executionCase.caseId, {
            status: "BLOCKED_EXTERNAL",
            dispatchState: "NOT_STARTED",
            observationCode: "BLOCKED_BY_PREREQUISITE",
            prerequisiteCode: gate.prerequisiteCode
          });
          continue;
        }

        if (descriptor.budgetClass === "TOKEN") {
          if (ledger.tokenBudget.status !== "APPROVED") {
            if (executionCase.tokenQuote !== undefined) {
              ledger = await persist(repository, {
                ...ledger,
                tokenBudget: recordTokenQuoteObservation(ledger.tokenBudget, executionCase.tokenQuote),
                updatedAt: nextTimestamp(ledger)
              });
            }
            ledger = await updateCaseAndPersist(repository, ledger, executionCase.caseId, {
              status: "BLOCKED_EXTERNAL",
              dispatchState: "NOT_STARTED",
              observationCode: "BLOCKED_BY_PREREQUISITE",
              prerequisiteCode: "TOKEN_APPROVAL"
            });
            continue;
          }
          if (executionCase.tokenQuote === undefined) {
            ledger = await updateCaseAndPersist(repository, ledger, executionCase.caseId, {
              status: "BLOCKED_EXTERNAL",
              dispatchState: "NOT_STARTED",
              observationCode: "BLOCKED_BY_PREREQUISITE",
              prerequisiteCode: "TOKEN_APPROVAL"
            });
            continue;
          }
          const tokenBudget = revalidateTokenBudget(ledger.tokenBudget, executionCase.tokenQuote);
          if (tokenBudget.status !== "APPROVED") {
            ledger = await persist(repository, { ...ledger, tokenBudget });
            ledger = await updateCaseAndPersist(repository, ledger, executionCase.caseId, {
              status: "BLOCKED_EXTERNAL",
              dispatchState: "NOT_STARTED",
              observationCode: "BLOCKED_BY_PREREQUISITE",
              prerequisiteCode: "TOKEN_APPROVAL"
            });
            continue;
          }
          if (BigInt(executionCase.operatorCaseCapRaw) > BigInt(tokenBudget.approvedCapRaw)) {
            stopReason = "BUDGET_MISMATCH";
            break;
          }
        }

        ledger = await switchDomain(repository, ledger, executionCase.domain, runtime);
        const reservationId = `reservation-${executionCase.caseId.toLowerCase()}`;
        if (descriptor.budgetClass === "NORMAL") {
          ledger = await persist(repository, {
            ...ledger,
            normalBudget: reserveNormalBudget(ledger.normalBudget, {
              reservationId,
              caseId: executionCase.caseId,
              operatorCaseCapRaw: executionCase.operatorCaseCapRaw,
              valueRaw: executionCase.valueRaw,
              allowanceRaw: executionCase.allowanceRaw,
              feeRaw: executionCase.feeCapRaw,
              symbol: "ELF",
              decimals: 8
            }),
            updatedAt: nextTimestamp(ledger)
          });
        } else {
          if (ledger.tokenBudget.status !== "APPROVED") {
            stopReason = "BUDGET_MISMATCH";
            break;
          }
          ledger = await persist(repository, {
            ...ledger,
            tokenBudget: reserveTokenBudget(ledger.tokenBudget, {
              reservationId,
              caseId: executionCase.caseId,
              operatorCaseCapRaw: executionCase.operatorCaseCapRaw,
              valueRaw: executionCase.valueRaw,
              allowanceRaw: executionCase.allowanceRaw,
              feeRaw: executionCase.feeCapRaw,
              symbol: "ELF",
              decimals: 8
            }),
            updatedAt: nextTimestamp(ledger)
          });
        }

        const preview = immutablePreview(executionCase);
        const prepared = await runtime.prepare(preview);
        if (!samePreview(prepared.preview, preview) || !isOpaqueRuntimeId(prepared.prepareId)) {
          stopReason = "PROVIDER_DRIFT";
          break;
        }
        ledger = await updateCaseAndPersist(repository, ledger, executionCase.caseId, {
          status: "NOT_RUN",
          dispatchState: "PREPARED",
          observationCode: "NOT_EXECUTED",
          prepareId: prepared.prepareId
        });

        const decision = await runtime.requestLocalApproval({
          prepareId: prepared.prepareId,
          preview,
          intentOwner: request.intentOwner
        });
        if (
          !decision.approved ||
          decision.provider !== "LOCAL" ||
          decision.decisionOwner !== request.decisionOwner ||
          request.decisionOwner !== request.intentOwner
        ) {
          stopReason = "PROVIDER_DRIFT";
          break;
        }
        ledger = await updateCaseAndPersist(repository, ledger, executionCase.caseId, {
          status: "NOT_RUN",
          dispatchState: "APPROVED",
          observationCode: "NOT_EXECUTED",
          prepareId: prepared.prepareId
        });

        const firstSend = await runtime.sendPrepared({ prepareId: prepared.prepareId });
        if (firstSend.prepareId !== prepared.prepareId || firstSend.duplicateEffectCount !== 0) {
          stopReason = "UNKNOWN_DISPATCH";
          break;
        }
        if (executionCase.verifyDuplicateSend === true) {
          const duplicate = await runtime.sendPrepared({ prepareId: prepared.prepareId });
          if (duplicate.prepareId !== prepared.prepareId || duplicate.duplicateEffectCount !== 0) {
            stopReason = "UNKNOWN_DISPATCH";
            break;
          }
        }
        ledger = await updateCaseAndPersist(repository, ledger, executionCase.caseId, {
          status: "NOT_RUN",
          dispatchState: "PENDING",
          observationCode: "NOT_EXECUTED",
          prepareId: prepared.prepareId
        });

        const reconciled = await runtime.reconcile({ prepareId: prepared.prepareId });
        if (reconciled.status !== "CONFIRMED") {
          ledger = await updateCaseAndPersist(repository, ledger, executionCase.caseId, {
            status: "NOT_RUN",
            dispatchState: reconciled.status === "FAILED" ? "FAILED" : "UNKNOWN",
            observationCode: reconciled.status === "FAILED"
              ? "FAILED_ON_CHAIN"
              : "STOPPED_PENDING_RECONCILIATION",
            prepareId: prepared.prepareId
          });
          stopReason = "UNKNOWN_DISPATCH";
          break;
        }
        try {
          assertCanonicalPublicTransactionReference(reconciled.transactionReference);
        } catch {
          stopReason = "SECRET_FINDING";
          break;
        }
        if (!isSafeReconciledEffects(reconciled, executionCase)) {
          stopReason = "BUDGET_MISMATCH";
          break;
        }
        if (descriptor.budgetClass === "NORMAL") {
          ledger = await persist(repository, {
            ...ledger,
            normalBudget: confirmNormalReservation(ledger.normalBudget, {
              reservationId,
              confirmationId: reconciled.confirmationId,
              valueRaw: reconciled.valueRaw,
              allowanceRaw: reconciled.allowanceRaw,
              feeRaw: reconciled.feeRaw,
              symbol: "ELF",
              decimals: 8
            }),
            updatedAt: nextTimestamp(ledger)
          });
        } else {
          if (ledger.tokenBudget.status !== "APPROVED") {
            stopReason = "BUDGET_MISMATCH";
            break;
          }
          ledger = await persist(repository, {
            ...ledger,
            tokenBudget: confirmTokenReservation(ledger.tokenBudget, {
              reservationId,
              confirmationId: reconciled.confirmationId,
              valueRaw: reconciled.valueRaw,
              allowanceRaw: reconciled.allowanceRaw,
              feeRaw: reconciled.feeRaw,
              symbol: "ELF",
              decimals: 8
            }),
            updatedAt: nextTimestamp(ledger)
          });
        }
        ledger = await updateCaseAndPersist(repository, ledger, executionCase.caseId, {
          status: "PASS",
          dispatchState: "CONFIRMED",
          observationCode: "CONFIRMED_ON_CHAIN",
          prepareId: prepared.prepareId,
          transactionReference: reconciled.transactionReference,
          confirmedEffects: {
            confirmationId: reconciled.confirmationId,
            valueRaw: reconciled.valueRaw,
            allowanceRaw: reconciled.allowanceRaw,
            feeRaw: reconciled.feeRaw,
            effectCount: reconciled.effectCount,
            symbol: "ELF",
            decimals: 8,
            ...(reconciled.publicValueRaw === undefined ? {} : {
              publicValueRaw: reconciled.publicValueRaw,
              publicSymbol: reconciled.publicValueSymbol,
              publicDecimals: reconciled.publicValueDecimals
            })
          }
        });
      }
    } catch {
      encounteredException = true;
      stopReason = "EXCEPTION";
    }
  }

  if (stopReason !== undefined || encounteredException) {
    ledger = await persist(repository, {
      ...ledger,
      mode: "STOPPED",
      stopReason: stopReason ?? "EXCEPTION",
      updatedAt: nextTimestamp(ledger),
      rollbackVerified: false
    });
  }

  let rollbackVerified = false;
  try {
    await runtime.rollbackToSafeDefaults();
    const rolledBack = await runtime.readConfiguration();
    rollbackVerified =
      rolledBack.gatewayWriteMode === "disabled" &&
      rolledBack.enabledDomains.length === 0 &&
      rolledBack.approvalProvider === "NYXID";
  } catch {
    rollbackVerified = false;
  }

  if (!rollbackVerified) {
    ledger = await persist(repository, {
      ...ledger,
      mode: "STOPPED",
      stopReason: "ROLLBACK_FAILED",
      activeDomain: null,
      rollbackVerified: false,
      updatedAt: nextTimestamp(ledger)
    });
    return { mode: "STOPPED", exitCode: 1, rollbackVerified: false };
  }

  if (stopReason !== undefined || encounteredException) {
    await persist(repository, {
      ...ledger,
      activeDomain: null,
      rollbackVerified: true,
      updatedAt: nextTimestamp(ledger)
    });
    return { mode: "STOPPED", exitCode: 1, rollbackVerified: true };
  }

  await persist(repository, {
    ...ledger,
    mode: "COMPLETE",
    activeDomain: null,
    rollbackVerified: true,
    updatedAt: nextTimestamp(ledger)
  });
  return { mode: "COMPLETE", exitCode: 0, rollbackVerified: true };
}

function isCompleteExecutionRequest(request: LiveAcceptanceRequest): request is LiveAcceptanceRequest & {
  runId: string;
  revision: string;
  targetChain: "tDVV";
  rollbackSnapshot: RollbackSnapshot;
  normalCapRaw: string;
  decisionOwner: string;
  intentOwner: string;
  cases: readonly LiveExecutionCase[];
} {
  return request.execute &&
    typeof request.runId === "string" &&
    typeof request.revision === "string" &&
    request.targetChain === "tDVV" &&
    request.rollbackSnapshot !== undefined &&
    typeof request.normalCapRaw === "string" &&
    request.localHumanAcknowledged === true &&
    request.mobileDeliveryUnusedAcknowledged === true &&
    request.approvalProvider === "LOCAL" &&
    typeof request.decisionOwner === "string" &&
    request.decisionOwner.length > 0 &&
    request.decisionOwner === request.intentOwner &&
    Array.isArray(request.cases) && request.cases.length > 0 &&
    request.cases.every((entry) => typeof entry.operatorCaseCapRaw === "string");
}

function initialStopReason(
  preflight: Awaited<ReturnType<LiveRuntimeBoundary["readPreflight"]>>,
  configuration: Awaited<ReturnType<LiveRuntimeBoundary["readConfiguration"]>>
): LiveStopReason | undefined {
  if (preflight.readiness !== "READY") return "READINESS_DEGRADED";
  if (preflight.unknownDispatchCount !== 0) return "UNKNOWN_DISPATCH";
  if (!preflight.allowanceStable) return "ALLOWANCE_DRIFT";
  if (!preflight.providerStable) return "PROVIDER_DRIFT";
  if (!preflight.contractSetStable || configuration.enabledDomains.length > 1) return "CONTRACT_DRIFT";
  if (preflight.secretFindings !== 0) return "SECRET_FINDING";
  return undefined;
}

async function switchDomain(
  repository: PrivateLedgerRepository,
  ledger: PrivateLiveLedger,
  domain: LiveDomain,
  runtime: LiveRuntimeBoundary
): Promise<PrivateLiveLedger> {
  if (ledger.activeDomain === domain) return ledger;
  if (ledger.activeDomain !== null) {
    await runtime.setDomain(ledger.activeDomain, false);
    ledger = await persist(repository, { ...ledger, activeDomain: null, updatedAt: nextTimestamp(ledger) });
  }
  const configuration = await runtime.readConfiguration();
  if (configuration.enabledDomains.length > 0) {
    throw new LiveAcceptanceError("LIVE_LEDGER_FORMAT_INVALID", "Runtime domain state does not match the private ledger");
  }
  await runtime.setDomain(domain, true);
  return persist(repository, { ...ledger, activeDomain: domain, updatedAt: nextTimestamp(ledger) });
}

async function updateCaseAndPersist(
  repository: PrivateLedgerRepository,
  ledger: PrivateLiveLedger,
  caseId: string,
  replacement: Omit<PrivateLiveCase, "caseId" | "executedAt" | "chainId">
): Promise<PrivateLiveLedger> {
  const cases = ledger.cases.map((entry) => entry.caseId === caseId
    ? { ...replacement, caseId: entry.caseId, executedAt: nextTimestamp(ledger), chainId: entry.chainId }
    : entry);
  return persist(repository, { ...ledger, cases, updatedAt: nextTimestamp(ledger) });
}

async function persist(
  repository: PrivateLedgerRepository,
  ledger: PrivateLiveLedger
): Promise<PrivateLiveLedger> {
  await repository.save(ledger);
  return ledger;
}

function nextTimestamp(ledger: PrivateLiveLedger): string {
  return ledger.updatedAt;
}

function immutablePreview(entry: LiveExecutionCase): LiveImmutablePreview {
  return {
    caseId: entry.caseId,
    chainId: entry.chainId,
    domain: entry.domain,
    contract: entry.contract,
    method: entry.method,
    valueRaw: entry.valueRaw,
    allowanceRaw: entry.allowanceRaw,
    feeCapRaw: entry.feeCapRaw,
    expiresAt: entry.expiresAt,
    risk: entry.risk,
    payloadHash: entry.payloadHash,
    ...(entry.publicValueCapRaw === undefined ? {} : {
      publicValueCapRaw: entry.publicValueCapRaw,
      publicValueSymbol: entry.publicValueSymbol,
      publicValueDecimals: entry.publicValueDecimals
    })
  };
}

function samePreview(left: LiveImmutablePreview, right: LiveImmutablePreview): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function isOpaqueRuntimeId(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/u.test(value);
}

function isSafeExecutionCase(entry: LiveExecutionCase, checkedAt: string): boolean {
  if (
    !/^[A-Z]+-[0-9]{2}$/u.test(entry.caseId) ||
    !/^[A-Za-z][A-Za-z0-9._-]{2,127}$/u.test(entry.contract) ||
    !/^[A-Za-z][A-Za-z0-9_]{0,63}$/u.test(entry.method) ||
    !/^[a-z0-9][a-z0-9-]{2,63}$/u.test(entry.risk) ||
    !/^[0-9a-f]{64}$/u.test(entry.payloadHash)
  ) {
    return false;
  }
  const rawValues = [entry.valueRaw, entry.allowanceRaw, entry.feeCapRaw, entry.operatorCaseCapRaw];
  if (rawValues.some((value) => !/^(0|[1-9][0-9]*)$/u.test(value))) return false;
  const publicValueParts = [entry.publicValueCapRaw, entry.publicValueSymbol, entry.publicValueDecimals];
  const hasPublicValue = publicValueParts.some((value) => value !== undefined);
  if (
    (entry.caseId === "TOKEN-04" && !hasPublicValue) ||
    (hasPublicValue && (
      entry.publicValueCapRaw === undefined ||
      !/^(0|[1-9][0-9]*)$/u.test(entry.publicValueCapRaw) ||
      entry.publicValueSymbol === undefined ||
      !/^[A-Z][A-Z0-9]{1,15}$/u.test(entry.publicValueSymbol) ||
      entry.publicValueDecimals === undefined ||
      !Number.isInteger(entry.publicValueDecimals) ||
      entry.publicValueDecimals < 0 ||
      entry.publicValueDecimals > 18
    ))
  ) {
    return false;
  }
  try {
    const [value, allowance, fee, operatorCap] = rawValues.map((value) => BigInt(value));
    if (
      value === undefined || allowance === undefined || fee === undefined || operatorCap === undefined ||
      operatorCap <= 0n ||
      value + allowance + fee > operatorCap ||
      rawValues.some((raw) => BigInt(raw) > 9_223_372_036_854_775_807n)
    ) {
      return false;
    }
    const expiry = new Date(entry.expiresAt);
    const checked = new Date(checkedAt);
    return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[.]\d{3}Z$/u.test(entry.expiresAt) &&
      expiry.toISOString() === entry.expiresAt &&
      expiry.getTime() > checked.getTime();
  } catch {
    return false;
  }
}

function isSafeReconciledEffects(
  result: Extract<Awaited<ReturnType<LiveRuntimeBoundary["reconcile"]>>, { status: "CONFIRMED" }>,
  executionCase: LiveExecutionCase
): boolean {
  if (!isOpaqueRuntimeId(result.confirmationId) || !Number.isInteger(result.effectCount) || result.effectCount < 1 || result.effectCount > 16) {
    return false;
  }
  const values = [result.valueRaw, result.allowanceRaw, result.feeRaw, executionCase.operatorCaseCapRaw];
  if (values.some((value) => !/^(0|[1-9][0-9]*)$/u.test(value))) return false;
  try {
    const [value, allowance, fee, cap] = values.map((value) => BigInt(value));
    const budgetSafe = value !== undefined && allowance !== undefined && fee !== undefined && cap !== undefined &&
      values.every((raw) => BigInt(raw) <= 9_223_372_036_854_775_807n) &&
      value + allowance + fee <= cap;
    if (!budgetSafe) return false;
    const expectsPublicValue = executionCase.publicValueCapRaw !== undefined;
    const hasPublicValue = result.publicValueRaw !== undefined || result.publicValueSymbol !== undefined || result.publicValueDecimals !== undefined;
    if (!expectsPublicValue) return !hasPublicValue;
    return result.publicValueRaw !== undefined &&
      /^(0|[1-9][0-9]*)$/u.test(result.publicValueRaw) &&
      BigInt(result.publicValueRaw) <= BigInt(executionCase.publicValueCapRaw!) &&
      result.publicValueSymbol === executionCase.publicValueSymbol &&
      result.publicValueDecimals === executionCase.publicValueDecimals;
  } catch {
    return false;
  }
}

async function readPrivateLedger(path: string, traceId: string): Promise<PrivateLiveLedger> {
  const metadata = await assertSecureRegularFile(path, traceId);
  if (metadata.size > maxPrivateLedgerBytes) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Private ledger exceeds the size limit", traceId);
  }

  let handle;
  try {
    handle = await open(path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW);
    const opened = await handle.stat();
    assertSecureMetadata(opened, traceId);
    const content = await handle.readFile({ encoding: "utf8" });
    if (Buffer.byteLength(content, "utf8") > maxPrivateLedgerBytes) {
      throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Private ledger exceeds the size limit", traceId);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(content) as unknown;
    } catch {
      throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Private ledger JSON is malformed", traceId);
    }
    assertDepth(parsed, 0, new WeakSet<object>(), { remaining: 20_000 }, traceId);
    try {
      return parsePrivateLiveLedger(parsed);
    } catch (error) {
      if (error instanceof LiveAcceptanceError) {
        throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Private ledger failed validation", traceId);
      }
      throw error;
    }
  } catch (error) {
    if (error instanceof LiveLedgerError) throw error;
    throw ioError(error, traceId);
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function atomicPersist(
  targetPath: string,
  ledger: PrivateLiveLedger,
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
    if (error instanceof LiveLedgerError) throw error;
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
      throw ledgerError(
        "LIVE_LEDGER_PATH_INVALID",
        "Private ledger must be outside the repository",
        traceId
      );
    }
  } catch (error) {
    if (error instanceof LiveLedgerError) throw error;
    throw ledgerError("LIVE_LEDGER_PATH_INVALID", "Private ledger parent is unavailable", traceId);
  }
}

async function assertSecureRegularFile(path: string, traceId: string) {
  try {
    const metadata = await lstat(path);
    if (metadata.isSymbolicLink() || !metadata.isFile()) {
      throw ledgerError("LIVE_LEDGER_TYPE_INVALID", "Private ledger must be a regular file", traceId);
    }
    assertSecureMetadata(metadata, traceId);
    return metadata;
  } catch (error) {
    if (error instanceof LiveLedgerError) throw error;
    throw ioError(error, traceId);
  }
}

function assertSecureMetadata(
  metadata: { mode: number; uid: number; isFile(): boolean },
  traceId: string
): void {
  if (!metadata.isFile()) {
    throw ledgerError("LIVE_LEDGER_TYPE_INVALID", "Private ledger must be a regular file", traceId);
  }
  if ((metadata.mode & 0o777) !== privateLedgerMode) {
    throw ledgerError(
      "LIVE_LEDGER_PERMISSION_INVALID",
      "Private ledger permissions must be exactly 0600",
      traceId
    );
  }
  const uid = process.getuid?.();
  if (uid !== undefined && metadata.uid !== uid) {
    throw ledgerError(
      "LIVE_LEDGER_PERMISSION_INVALID",
      "Private ledger must be owned by the current user",
      traceId
    );
  }
}

function assertDepth(
  value: unknown,
  depth: number,
  seen: WeakSet<object>,
  budget: { remaining: number },
  traceId: string
): void {
  if (depth > maxPrivateLedgerDepth || budget.remaining <= 0) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Private ledger exceeds structural limits", traceId);
  }
  budget.remaining -= 1;
  if (value === null || typeof value !== "object") return;
  if (seen.has(value)) {
    throw ledgerError("LIVE_LEDGER_FORMAT_INVALID", "Private ledger contains a cycle", traceId);
  }
  seen.add(value);
  const entries = Array.isArray(value) ? value : Object.values(value as Record<string, unknown>);
  for (const entry of entries) assertDepth(entry, depth + 1, seen, budget, traceId);
  seen.delete(value);
}

function isWithin(root: string, candidate: string): boolean {
  const pathFromRoot = relative(root, candidate);
  return pathFromRoot === "" || (!pathFromRoot.startsWith(`..${sep}`) && pathFromRoot !== "..");
}

function ledgerError(code: LiveLedgerErrorCode, message: string, traceId: string): LiveLedgerError {
  return new LiveLedgerError(code, message, traceId);
}

function ioError(error: unknown, traceId: string): LiveLedgerError {
  if (isNodeError(error) && error.code === "ELOOP") {
    return ledgerError("LIVE_LEDGER_TYPE_INVALID", "Private ledger must not be a symbolic link", traceId);
  }
  return ledgerError("LIVE_LEDGER_IO", "Private ledger operation failed", traceId);
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && fileURLToPath(import.meta.url) === resolve(entry);
}

if (isMainModule()) {
  const exitCode = await runLiveAcceptanceCli(process.argv.slice(2), {
    stdout: (message) => process.stdout.write(`${message}\n`),
    stderr: (message) => process.stderr.write(`${message}\n`)
  });
  process.exitCode = exitCode;
}
