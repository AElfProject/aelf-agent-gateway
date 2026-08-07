import { createHash } from "node:crypto";
import { ApprovalProviderError } from "../domain/approval-provider.js";
import {
  canonicalizeApprovalProjection,
  projectionLimits
} from "../domain/approval-projection.js";

export type NyxFetch = (input: string | URL, init?: RequestInit) => Promise<Response>;
export const nyxApprovalStatuses = ["pending", "approved", "rejected", "expired"] as const;
export type NyxApprovalStatus = (typeof nyxApprovalStatuses)[number];
export const nyxApprovalDecisionChannels = ["mobile", "web", "telegram", "unknown"] as const;
export type NyxApprovalDecisionChannel = (typeof nyxApprovalDecisionChannels)[number];

export interface NyxApprovalDecisionSnapshot {
  readonly status: NyxApprovalStatus;
  readonly expiresAt: string;
  readonly decidedAt: string | null;
  readonly decisionChannel: NyxApprovalDecisionChannel;
}

export interface NyxApprovalCreateInput {
  readonly toolName: string;
  readonly toolCallId: string;
  readonly arguments: string;
  readonly isDestructive: true;
  readonly approvalMode: "per_request";
}

export interface NyxApprovalListInput {
  readonly status: NyxApprovalStatus;
  readonly page: number;
  readonly perPage: number;
}

export interface NyxApprovalRequestSnapshot {
  readonly id: string;
  readonly toolCallId: string;
  readonly toolName: string;
  readonly projectionHash: string;
  readonly status: NyxApprovalStatus;
  readonly createdAt: string;
  readonly expiresAt: string;
}

export interface NyxApprovalClient {
  getCurrentUser(accessToken: string): Promise<Readonly<{ id: string }>>;
  refreshTokens(refreshToken: string): Promise<Readonly<{
    accessToken: string;
    refreshToken: string;
    expiresInSeconds: number;
  }>>;
  getNotificationSettings(accessToken: string): Promise<Readonly<{
    pushEnabled: boolean;
    pushDeviceCount: number;
  }>>;
  createApproval(accessToken: string, input: NyxApprovalCreateInput): Promise<Readonly<{
    id: string;
    status: NyxApprovalStatus;
    expiresAt: string;
  }>>;
  listApprovalRequests(accessToken: string, input: NyxApprovalListInput): Promise<Readonly<{
    requests: readonly NyxApprovalRequestSnapshot[];
    total: number;
    page: number;
    perPage: number;
  }>>;
  getApprovalStatus(accessToken: string, requestId: string): Promise<NyxApprovalDecisionSnapshot>;
}

export interface HttpNyxApprovalClientOptions {
  readonly baseUrl: string;
  readonly fetchFn?: NyxFetch;
  readonly timeoutMs?: number;
  readonly maxResponseBytes?: number;
}

export class NyxApprovalUnauthorizedError extends ApprovalProviderError {
  constructor() {
    super("APPROVAL_SESSION_REQUIRED");
    this.name = "NyxApprovalUnauthorizedError";
  }
}

const knownStatuses = new Set<string>(nyxApprovalStatuses);
const apiPrefix = "/api/v1";

export class HttpNyxApprovalClient implements NyxApprovalClient {
  private readonly baseUrl: string;
  private readonly fetchFn: NyxFetch;
  private readonly timeoutMs: number;
  private readonly maxResponseBytes: number;

  constructor(options: HttpNyxApprovalClientOptions) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.fetchFn = options.fetchFn ?? fetch;
    this.timeoutMs = boundedInteger(options.timeoutMs ?? 5_000, 1, 30_000);
    this.maxResponseBytes = boundedInteger(options.maxResponseBytes ?? 128 * 1024, 32, 1024 * 1024);
  }

  async getCurrentUser(accessToken: string): Promise<Readonly<{ id: string }>> {
    const payload = await this.authenticatedJson("GET", "/users/me", accessToken, 200);
    return { id: boundedText(requireRecord(payload).id, 1, 256) };
  }

  async refreshTokens(refreshToken: string): Promise<Readonly<{
    accessToken: string;
    refreshToken: string;
    expiresInSeconds: number;
  }>> {
    const token = boundedToken(refreshToken);
    const payload = requireRecord(
      await this.requestJson("/auth/refresh", {
        method: "POST",
        headers: jsonHeaders(),
        body: JSON.stringify({ refresh_token: token })
      }, 200)
    );
    return {
      accessToken: boundedToken(payload.access_token),
      refreshToken: boundedToken(payload.refresh_token),
      expiresInSeconds: boundedInteger(payload.expires_in, 1, 86_400)
    };
  }

  async getNotificationSettings(accessToken: string): Promise<Readonly<{
    pushEnabled: boolean;
    pushDeviceCount: number;
  }>> {
    const payload = requireRecord(
      await this.authenticatedJson("GET", "/notifications/settings", accessToken, 200)
    );
    if (typeof payload.push_enabled !== "boolean") {
      throw protocolError();
    }
    return {
      pushEnabled: payload.push_enabled,
      pushDeviceCount: boundedInteger(payload.push_device_count, 0, 10_000)
    };
  }

  async createApproval(
    accessToken: string,
    input: NyxApprovalCreateInput
  ): Promise<Readonly<{ id: string; status: NyxApprovalStatus; expiresAt: string }>> {
    if (input.isDestructive !== true || input.approvalMode !== "per_request") {
      throw protocolError();
    }
    const body = {
      tool_name: boundedText(input.toolName, 1, 256),
      tool_call_id: boundedText(input.toolCallId, 1, 256),
      arguments: boundedText(input.arguments, 1, 65_536),
      is_destructive: true,
      approval_mode: "per_request"
    } as const;
    const payload = requireRecord(
      await this.authenticatedJson("POST", "/approvals/requests", accessToken, 201, JSON.stringify(body))
    );
    return {
      id: boundedText(payload.id, 1, 256),
      status: approvalStatus(payload.status),
      expiresAt: validTimestamp(payload.expires_at)
    };
  }

  async listApprovalRequests(
    accessToken: string,
    input: NyxApprovalListInput
  ): Promise<Readonly<{
    requests: readonly NyxApprovalRequestSnapshot[];
    total: number;
    page: number;
    perPage: number;
  }>> {
    const status = approvalStatus(input.status);
    const page = boundedInteger(input.page, 1, 10_000);
    const perPage = boundedInteger(input.perPage, 1, 100);
    const query = new URLSearchParams({ status, page: String(page), per_page: String(perPage) });
    const payload = requireRecord(
      await this.authenticatedJson("GET", `/approvals/requests?${query.toString()}`, accessToken, 200)
    );
    if (!Array.isArray(payload.requests) || payload.requests.length > perPage) {
      throw protocolError();
    }
    const requests = payload.requests.map((candidate) => {
      const row = requireRecord(candidate);
      return {
        id: boundedText(row.id, 1, 256),
        toolCallId: boundedText(row.tool_call_id, 1, 256),
        toolName: boundedText(row.tool_name, 1, 256),
        projectionHash: canonicalProjectionHash(row.tool_arguments),
        status: approvalStatus(row.status),
        createdAt: validTimestamp(row.created_at),
        expiresAt: validTimestamp(row.expires_at)
      } satisfies NyxApprovalRequestSnapshot;
    });
    return {
      requests,
      total: boundedInteger(payload.total, 0, Number.MAX_SAFE_INTEGER),
      page: boundedInteger(payload.page, 1, 10_000),
      perPage: boundedInteger(payload.per_page, 1, 100)
    };
  }

  async getApprovalStatus(
    accessToken: string,
    requestId: string
  ): Promise<NyxApprovalDecisionSnapshot> {
    const id = boundedText(requestId, 1, 256);
    const payload = requireRecord(
      await this.authenticatedJson(
        "GET",
        `/approvals/requests/${encodeURIComponent(id)}`,
        accessToken,
        200
      )
    );
    if (boundedText(payload.id, 1, 256) !== id) {
      throw protocolError();
    }
    const status = approvalStatus(payload.status);
    const evidence = decisionEvidence(payload, status);
    return {
      status,
      expiresAt: validTimestamp(payload.expires_at),
      ...evidence
    };
  }

  private async authenticatedJson(
    method: "GET" | "POST",
    path: string,
    accessToken: string,
    expectedStatus: number,
    body?: string
  ): Promise<unknown> {
    const token = boundedToken(accessToken);
    const headers = jsonHeaders(`Bearer ${token}`);
    const init: RequestInit = body === undefined ? { method, headers } : { method, headers, body };
    return await this.requestJson(path, init, expectedStatus);
  }

  private async requestJson(path: string, init: RequestInit, expectedStatus: number): Promise<unknown> {
    const controller = new AbortController();
    const request = async (): Promise<unknown> => {
      let response: Response;
      try {
        response = await this.fetchFn(`${this.baseUrl}${apiPrefix}${path}`, {
          ...init,
          signal: controller.signal
        });
      } catch (error) {
        if (error instanceof ApprovalProviderError) throw error;
        throw unavailableError();
      }
      if (response.status !== expectedStatus) {
        await response.body?.cancel().catch(() => undefined);
        throw mapHttpFailure(response.status);
      }
      return await readBoundedJson(response, this.maxResponseBytes);
    };

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await new Promise<unknown>((resolve, reject) => {
        let settled = false;
        const finish = (callback: () => void) => {
          if (settled) return;
          settled = true;
          if (timer !== undefined) clearTimeout(timer);
          callback();
        };
        timer = setTimeout(() => {
          controller.abort();
          finish(() => reject(unavailableError()));
        }, this.timeoutMs);
        void request().then(
          (value) => finish(() => resolve(value)),
          (error: unknown) => finish(() => reject(sanitizeFailure(error)))
        );
      });
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
}

function jsonHeaders(authorization?: string): Headers {
  const headers = new Headers({ accept: "application/json", "content-type": "application/json" });
  if (authorization !== undefined) headers.set("authorization", authorization);
  return headers;
}

async function readBoundedJson(response: Response, maxBytes: number): Promise<unknown> {
  if (response.body === null) throw protocolError();
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let total = 0;
  let text = "";
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      total += result.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw protocolError();
      }
      text += decoder.decode(result.value, { stream: true });
    }
    text += decoder.decode();
  } catch (error) {
    if (error instanceof ApprovalProviderError) throw error;
    throw protocolError();
  } finally {
    reader.releaseLock();
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw protocolError();
  }
}

function normalizeBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw protocolError();
  }
  const loopback = url.hostname === "localhost" || url.hostname === "::1" || /^127(?:[.][0-9]{1,3}){3}$/u.test(url.hostname);
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw protocolError();
  }
  url.pathname = url.pathname.replace(/\/+$/u, "");
  return url.toString().replace(/\/$/u, "");
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw protocolError();
  return value as Record<string, unknown>;
}

function boundedText(value: unknown, min: number, max: number): string {
  if (
    typeof value !== "string" ||
    value.length < min ||
    value.length > max ||
    /[\u0000-\u001f\u007f]/u.test(value)
  ) {
    throw protocolError();
  }
  return value;
}

function boundedToken(value: unknown): string {
  const token = boundedText(value, 1, 16_384);
  if (/\s/u.test(token)) throw protocolError();
  return token;
}

function boundedInteger(value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw protocolError();
  }
  return value;
}

function approvalStatus(value: unknown): NyxApprovalStatus {
  if (typeof value !== "string" || !knownStatuses.has(value)) throw protocolError();
  return value as NyxApprovalStatus;
}

function validTimestamp(value: unknown): string {
  const timestamp = boundedText(value, 20, 64);
  const parsed = Date.parse(timestamp);
  if (!Number.isFinite(parsed)) throw protocolError();
  return new Date(parsed).toISOString();
}

function decisionEvidence(
  payload: Record<string, unknown>,
  status: NyxApprovalStatus
): Pick<NyxApprovalDecisionSnapshot, "decidedAt" | "decisionChannel"> {
  const terminal = status === "approved" || status === "rejected";
  const decidedAt = payload.decided_at === null || payload.decided_at === undefined
    ? null
    : validTimestamp(payload.decided_at);
  if (terminal && decidedAt === null) {
    throw protocolError();
  }
  return {
    decidedAt,
    decisionChannel: readDecisionChannel(payload.decision_channel, terminal)
  };
}

function readDecisionChannel(value: unknown, required: boolean): NyxApprovalDecisionChannel {
  if (value === null || value === undefined) {
    if (required) throw protocolError();
    return "unknown";
  }
  if (
    typeof value !== "string" ||
    !nyxApprovalDecisionChannels.includes(value as NyxApprovalDecisionChannel)
  ) {
    throw protocolError();
  }
  return value as NyxApprovalDecisionChannel;
}

function canonicalProjectionHash(value: unknown): string {
  if (
    typeof value !== "string" ||
    Buffer.byteLength(value, "utf8") > projectionLimits.maxBytes
  ) {
    throw protocolError();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(value) as unknown;
  } catch {
    throw protocolError();
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw protocolError();
  }

  let canonical: string;
  try {
    canonical = canonicalizeApprovalProjection(parsed);
  } catch {
    throw protocolError();
  }
  if (canonical !== value) {
    throw protocolError();
  }
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

function mapHttpFailure(status: number): ApprovalProviderError {
  if (status === 401) return new NyxApprovalUnauthorizedError();
  if (status === 403) return new ApprovalProviderError("APPROVAL_SESSION_REQUIRED");
  if (status === 429 || status >= 500) return unavailableError();
  return protocolError();
}

function sanitizeFailure(error: unknown): ApprovalProviderError {
  if (error instanceof ApprovalProviderError) return error;
  return unavailableError();
}

function unavailableError(): ApprovalProviderError {
  return new ApprovalProviderError("APPROVAL_PROVIDER_UNAVAILABLE");
}

function protocolError(): ApprovalProviderError {
  return new ApprovalProviderError("APPROVAL_PROVIDER_PROTOCOL_ERROR");
}
