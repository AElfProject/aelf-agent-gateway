import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ChainId } from "../schemas/common.js";
import {
  DomainProviderExecutor,
  assertSafeProviderPayload,
  assignDefined,
  malformed,
  optionalProviderAddress,
  optionalProviderText,
  providerAddress,
  providerArray,
  providerBoolean,
  providerDecimal,
  providerInteger,
  providerRecord,
  requiredProviderText,
  unwrapTomorrowDaoResult,
  type DomainProviderExecutorOptions
} from "./domain-provider-types.js";

export interface TomorrowDaoReadContext {
  apiBaseUrl: string;
  authToken?: string;
  defaultDaoChain?: ChainId;
  defaultNetworkChain?: ChainId;
  timeoutMs?: number;
}

export interface TomorrowDaoReadSdk {
  listTomorrowDaoNetworkProposals(context: TomorrowDaoReadContext, params: Record<string, unknown>): Promise<unknown>;
  getTomorrowDaoNetworkProposal(context: TomorrowDaoReadContext, params: Record<string, unknown>): Promise<unknown>;
  getTomorrowDaoProposalContext(context: TomorrowDaoReadContext, params: Record<string, unknown>): Promise<unknown>;
  listTomorrowDaoProposalDiscussions(context: TomorrowDaoReadContext, params: Record<string, unknown>): Promise<unknown>;
}

export interface DaoNetworkProposalSummary {
  proposalId: string;
  title?: string;
  status?: string;
  proposer?: string;
  proposalType?: string;
  createdAt?: string;
  expiresAt?: string;
}

export interface DaoNetworkProposalDetail extends DaoNetworkProposalSummary {
  chainId: ChainId;
  description?: string;
  organizationAddress?: string;
  targetAddress?: string;
  methodName?: string;
  approvals?: string;
  rejections?: string;
  abstentions?: string;
}

export interface DaoNetworkProposalList {
  chainId: ChainId;
  offset: number;
  limit: number;
  total: number;
  items: DaoNetworkProposalSummary[];
}

export interface DaoProposalContext {
  chainId: ChainId;
  proposalId: string;
  daoId: string;
  address: string;
  canVote: boolean;
  hasVoted: boolean;
  voteOption?: string;
  votingPower?: string;
  balance?: string;
  allowance?: string;
}

export interface DaoDiscussion {
  id: string;
  proposalId: string;
  author?: string;
  alias?: string;
  content: string;
  parentId?: string;
  createdAt?: string;
}

export interface DaoDiscussionList {
  chainId: ChainId;
  proposalId: string;
  offset: number;
  limit: number;
  total: number;
  items: DaoDiscussion[];
}

export interface TomorrowDaoAdapterOptions extends DomainProviderExecutorOptions {
  apiBaseUrl: string;
  authToken?: string;
  sdk?: TomorrowDaoReadSdk;
}

let tomorrowDaoSdkPromise: Promise<TomorrowDaoReadSdk> | undefined;

export class TomorrowDaoAdapter {
  private readonly executor: DomainProviderExecutor;
  private readonly sdk: TomorrowDaoReadSdk;

  constructor(private readonly options: TomorrowDaoAdapterOptions) {
    this.executor = new DomainProviderExecutor("tomorrowdao", options);
    this.sdk = options.sdk ?? createRuntimeTomorrowDaoSdk();
  }

  async listNetworkProposals(input: {
    chainId: ChainId;
    offset: number;
    limit: number;
    proposalType?: number;
  }): Promise<DaoNetworkProposalList> {
    assertProposalPageLimit(input.limit);
    const data = await this.call("network-proposals", input.chainId, async (context) =>
      await this.sdk.listTomorrowDaoNetworkProposals(context, {
        chainId: input.chainId,
        skipCount: input.offset,
        maxResultCount: input.limit,
        ...(input.proposalType === undefined ? {} : { proposalType: input.proposalType })
      })
    );
    const record = providerRecord("tomorrowdao", data);
    const items = providerArray("tomorrowdao", record.items ?? [], "items", input.limit).map((item, index) =>
      mapProposalSummary(item, input.chainId, index)
    );
    return {
      chainId: input.chainId,
      offset: input.offset,
      limit: input.limit,
      total: providerInteger("tomorrowdao", record.totalCount ?? items.length, "totalCount", { minimum: 0 }) ?? items.length,
      items
    };
  }

  async getNetworkProposal(input: { chainId: ChainId; proposalId: string }): Promise<DaoNetworkProposalDetail> {
    const data = await this.call("network-proposal", input.chainId, async (context) =>
      await this.sdk.getTomorrowDaoNetworkProposal(context, {
        chainId: input.chainId,
        proposalId: input.proposalId
      })
    );
    const record = unwrapProposalDetail(data);
    const summary = mapProposalSummary(record, input.chainId);
    if (summary.proposalId !== input.proposalId) {
      throw malformed("tomorrowdao", "Proposal response does not match proposalId");
    }
    const detail: DaoNetworkProposalDetail = { chainId: input.chainId, ...summary };
    assignDefined(detail, "description", optionalProviderText("tomorrowdao", first(record, ["description"]), "description"));
    assignDefined(detail, "organizationAddress", optionalProviderAddress("tomorrowdao", first(record, ["organizationAddress", "orgAddress", "organization"]), "organizationAddress", input.chainId));
    assignDefined(detail, "targetAddress", optionalProviderAddress("tomorrowdao", first(record, ["targetAddress", "contractAddress", "toAddress"]), "targetAddress", input.chainId));
    assignDefined(detail, "methodName", optionalProviderText("tomorrowdao", first(record, ["methodName", "contractMethod", "contractMethodName"]), "methodName", 128));
    assignDefined(detail, "approvals", providerDecimal("tomorrowdao", first(record, ["approvals", "approvalCount"]), "approvals", { optional: true }));
    assignDefined(detail, "rejections", providerDecimal("tomorrowdao", first(record, ["rejections", "rejectionCount"]), "rejections", { optional: true }));
    assignDefined(detail, "abstentions", providerDecimal("tomorrowdao", first(record, ["abstentions", "abstentionCount"]), "abstentions", { optional: true }));
    return detail;
  }

  async getProposalContext(input: {
    chainId: ChainId;
    proposalId: string;
    daoId: string;
    address: string;
  }): Promise<DaoProposalContext> {
    const data = await this.call("proposal-context", input.chainId, async (context) => {
      if (context.authToken === undefined) {
        throw new Error("TomorrowDAO authenticated read context is unavailable");
      }
      return await this.sdk.getTomorrowDaoProposalContext(context, input);
    });
    const record = providerRecord("tomorrowdao", data);
    const proposalId = requiredProviderText("tomorrowdao", record.proposalId ?? input.proposalId, "proposalId", 128);
    const daoId = requiredProviderText("tomorrowdao", record.daoId ?? input.daoId, "daoId", 128);
    const address = providerAddress("tomorrowdao", record.address ?? input.address, "address", input.chainId);
    if (proposalId !== input.proposalId || daoId !== input.daoId || address !== input.address) {
      throw malformed("tomorrowdao", "Proposal context does not match the requested owner scope");
    }
    const result: DaoProposalContext = {
      chainId: input.chainId,
      proposalId,
      daoId,
      address,
      canVote: providerBoolean("tomorrowdao", first(record, ["canVote", "isCanVote"]), "canVote") ?? false,
      hasVoted: providerBoolean("tomorrowdao", first(record, ["hasVoted", "isVoted"]), "hasVoted") ?? false
    };
    assignDefined(result, "voteOption", optionalProviderText("tomorrowdao", first(record, ["voteOption", "votedOption"]), "voteOption", 32));
    assignDefined(result, "votingPower", providerDecimal("tomorrowdao", first(record, ["votingPower", "voteAmount"]), "votingPower", { optional: true }));
    assignDefined(result, "balance", providerDecimal("tomorrowdao", record.balance, "balance", { optional: true }));
    assignDefined(result, "allowance", providerDecimal("tomorrowdao", record.allowance, "allowance", { optional: true }));
    return result;
  }

  async listDiscussions(input: {
    chainId: ChainId;
    proposalId: string;
    offset: number;
    limit: number;
    alias?: string;
  }): Promise<DaoDiscussionList> {
    const data = await this.call("proposal-discussions", input.chainId, async (context) =>
      await this.sdk.listTomorrowDaoProposalDiscussions(context, {
        chainId: input.chainId,
        proposalId: input.proposalId,
        skipCount: input.offset,
        maxResultCount: input.limit,
        ...(input.alias === undefined ? {} : { alias: input.alias })
      })
    );
    const record = providerRecord("tomorrowdao", data);
    const items = providerArray("tomorrowdao", record.items ?? [], "items", 100).map((item, index) =>
      mapDiscussion(item, input, index)
    );
    return {
      chainId: input.chainId,
      proposalId: input.proposalId,
      offset: input.offset,
      limit: input.limit,
      total: providerInteger("tomorrowdao", record.totalCount ?? items.length, "totalCount", { minimum: 0 }) ?? items.length,
      items
    };
  }

  dispose(): void {
    this.executor.dispose();
  }

  private async call(capability: string, chainId: ChainId, operation: (context: TomorrowDaoReadContext) => Promise<unknown>): Promise<unknown> {
    return await this.executor.execute(capability, chainId, async (signal) => {
      signal.throwIfAborted();
      const raw = await operation({
        apiBaseUrl: this.options.apiBaseUrl,
        ...(this.options.authToken === undefined ? {} : { authToken: this.options.authToken }),
        defaultDaoChain: chainId,
        defaultNetworkChain: chainId
      });
      signal.throwIfAborted();
      assertSafeProviderPayload("tomorrowdao", raw);
      return unwrapTomorrowDaoResult(raw);
    });
  }
}

function mapProposalSummary(value: unknown, chainId: ChainId, index?: number): DaoNetworkProposalSummary {
  const record = providerRecord("tomorrowdao", value, index === undefined ? "proposal" : `items[${index}]`);
  const result: DaoNetworkProposalSummary = {
    proposalId: requiredProviderText("tomorrowdao", first(record, ["proposalId", "id"]), "proposalId", 128)
  };
  assignDefined(result, "title", optionalProviderText("tomorrowdao", record.title, "title", 512));
  assignDefined(result, "status", optionalProviderText("tomorrowdao", record.status, "status", 64));
  assignDefined(result, "proposer", optionalProviderAddress("tomorrowdao", first(record, ["proposer", "proposerAddress"]), "proposer", chainId));
  assignDefined(result, "proposalType", optionalStringish(first(record, ["proposalType", "type"]), "proposalType"));
  assignDefined(result, "createdAt", optionalProviderText("tomorrowdao", first(record, ["createdAt", "createAt", "createTime"]), "createdAt", 64));
  assignDefined(result, "expiresAt", optionalProviderText("tomorrowdao", first(record, ["expiresAt", "expiredTime", "expirationTime"]), "expiresAt", 64));
  return result;
}

function mapDiscussion(
  value: unknown,
  input: { chainId: ChainId; proposalId: string },
  index: number
): DaoDiscussion {
  const record = providerRecord("tomorrowdao", value, `items[${index}]`);
  const proposalId = requiredProviderText("tomorrowdao", record.proposalId ?? input.proposalId, "proposalId", 128);
  if (proposalId !== input.proposalId) {
    throw malformed("tomorrowdao", "Discussion response does not match proposalId");
  }
  const result: DaoDiscussion = {
    id: requiredProviderText("tomorrowdao", first(record, ["id", "commentId"]), "id", 128),
    proposalId,
    content: requiredProviderText("tomorrowdao", first(record, ["content", "comment"]), "content", 4_096)
  };
  assignDefined(result, "author", optionalProviderAddress("tomorrowdao", first(record, ["author", "authorAddress", "address"]), "author", input.chainId));
  assignDefined(result, "alias", optionalProviderText("tomorrowdao", record.alias, "alias", 128));
  assignDefined(result, "parentId", optionalProviderText("tomorrowdao", record.parentId, "parentId", 128));
  assignDefined(result, "createdAt", optionalProviderText("tomorrowdao", first(record, ["createdAt", "createTime"]), "createdAt", 64));
  return result;
}

function optionalStringish(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (typeof value === "number" && Number.isSafeInteger(value)) {
    return String(value);
  }
  return requiredProviderText("tomorrowdao", value, field, 64);
}

function first(record: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) {
      return record[key];
    }
  }
  return undefined;
}

function assertProposalPageLimit(limit: number): void {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 20) {
    throw malformed("tomorrowdao", "Proposal page limit must be between 1 and 20");
  }
}

function unwrapProposalDetail(value: unknown): Record<string, unknown> {
  const envelope = providerRecord("tomorrowdao", value, "proposal detail");
  if (!Object.hasOwn(envelope, "proposal") || countProposalCandidates(envelope) !== 1) {
    throw malformed("tomorrowdao", "Proposal detail must contain exactly one reviewed proposal object");
  }
  return providerRecord("tomorrowdao", envelope.proposal, "proposal detail.proposal");
}

function countProposalCandidates(value: unknown, depth = 0): number {
  if (depth > 4 || value === null || typeof value !== "object") {
    return 0;
  }
  if (Array.isArray(value)) {
    return value.reduce((total, entry) => total + countProposalCandidates(entry, depth + 1), 0);
  }
  let total = 0;
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (key === "proposal") {
      total += 1;
    }
    total += countProposalCandidates(entry, depth + 1);
  }
  return total;
}

function createRuntimeTomorrowDaoSdk(): TomorrowDaoReadSdk {
  const load = async () => {
    tomorrowDaoSdkPromise ??= import(resolveTomorrowDaoBundle().href).then((module: unknown) => {
      const record = providerRecord("tomorrowdao", module, "TomorrowDAO runtime");
      for (const method of [
        "listTomorrowDaoNetworkProposals",
        "getTomorrowDaoNetworkProposal",
        "getTomorrowDaoProposalContext",
        "listTomorrowDaoProposalDiscussions"
      ] as const) {
        if (typeof record[method] !== "function") {
          throw malformed("tomorrowdao", `TomorrowDAO runtime is missing ${method}`);
        }
      }
      return record as unknown as TomorrowDaoReadSdk;
    });
    return await tomorrowDaoSdkPromise;
  };
  return {
    listTomorrowDaoNetworkProposals: async (...args) => await (await load()).listTomorrowDaoNetworkProposals(...args),
    getTomorrowDaoNetworkProposal: async (...args) => await (await load()).getTomorrowDaoNetworkProposal(...args),
    getTomorrowDaoProposalContext: async (...args) => await (await load()).getTomorrowDaoProposalContext(...args),
    listTomorrowDaoProposalDiscussions: async (...args) => await (await load()).listTomorrowDaoProposalDiscussions(...args)
  };
}

function resolveTomorrowDaoBundle(): URL {
  const compiled = new URL("../../provider-skills/tomorrowdao-agent-skills.mjs", import.meta.url);
  if (existsSync(fileURLToPath(compiled))) {
    return compiled;
  }
  return new URL("../../dist/provider-skills/tomorrowdao-agent-skills.mjs", import.meta.url);
}
