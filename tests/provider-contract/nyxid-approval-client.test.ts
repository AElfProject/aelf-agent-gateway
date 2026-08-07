import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  HttpNyxApprovalClient,
  nyxApprovalStatuses,
  type NyxFetch
} from "../../src/adapters/nyxid-approval-client.js";
import { ApprovalProviderError } from "../../src/domain/approval-provider.js";
import {
  canonicalizeApprovalProjection,
  projectionLimits
} from "../../src/domain/approval-projection.js";

const baseUrl = "https://nyx.example.test";
const accessToken = () => `access-${crypto.randomUUID()}`;
const refreshToken = () => `refresh-${crypto.randomUUID()}`;
const transferProjection = () => canonicalizeApprovalProjection({
  version: 1,
  operation: "TRANSFER",
  chainId: "AELF",
  riskLevel: "HIGH",
  expiresAt: "2031-01-01T00:00:00.000Z",
  payloadHash: "1".repeat(64),
  summary: "Transfer",
  details: {
    from: "ELF_sender_AELF",
    to: "ELF_recipient_AELF",
    symbol: "ELF",
    humanAmount: "1",
    estimatedFee: "0.01"
  }
});
const sha256 = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

interface CapturedRequest {
  readonly url: string;
  readonly init: RequestInit;
}

function capturingFetch(
  responseFor: (request: CapturedRequest) => Response | Promise<Response>
): { readonly fetchFn: NyxFetch; readonly requests: CapturedRequest[] } {
  const requests: CapturedRequest[] = [];
  const fetchFn: NyxFetch = async (input, init = {}) => {
    const request = { url: input.toString(), init };
    requests.push(request);
    return await responseFor(request);
  };
  return { fetchFn, requests };
}

describe("HttpNyxApprovalClient pinned contract", () => {
  it("exports the exact frozen human approval status set", () => {
    expect(nyxApprovalStatuses).toEqual(["pending", "approved", "rejected", "expired"]);
  });

  it("uses the exact current-user and notification-settings routes", async () => {
    const token = accessToken();
    const { fetchFn, requests } = capturingFetch(({ url }) =>
      url.endsWith("/users/me")
        ? Response.json({ id: "owner-verified" })
        : Response.json({ push_enabled: true, push_device_count: 2 })
    );
    const client = new HttpNyxApprovalClient({ baseUrl, fetchFn });

    await expect(client.getCurrentUser(token)).resolves.toEqual({ id: "owner-verified" });
    await expect(client.getNotificationSettings(token)).resolves.toEqual({
      pushEnabled: true,
      pushDeviceCount: 2
    });

    expect(requests.map(({ url, init }) => [init.method, url])).toEqual([
      ["GET", `${baseUrl}/api/v1/users/me`],
      ["GET", `${baseUrl}/api/v1/notifications/settings`]
    ]);
    for (const request of requests) {
      expect(new Headers(request.init.headers).get("authorization")).toBe(`Bearer ${token}`);
    }
    expect(requests.some(({ url }) => url.includes("/notifications/devices"))).toBe(false);
  });

  it("refreshes with only the refresh token and returns one bounded rotated pair", async () => {
    const oldRefresh = refreshToken();
    const nextAccess = accessToken();
    const nextRefresh = refreshToken();
    const { fetchFn, requests } = capturingFetch(() =>
      Response.json({ access_token: nextAccess, refresh_token: nextRefresh, expires_in: 900 })
    );
    const client = new HttpNyxApprovalClient({ baseUrl, fetchFn });

    await expect(client.refreshTokens(oldRefresh)).resolves.toEqual({
      accessToken: nextAccess,
      refreshToken: nextRefresh,
      expiresInSeconds: 900
    });

    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe(`${baseUrl}/api/v1/auth/refresh`);
    expect(requests[0]?.init.method).toBe("POST");
    expect(new Headers(requests[0]?.init.headers).has("authorization")).toBe(false);
    expect(JSON.parse(String(requests[0]?.init.body))).toEqual({ refresh_token: oldRefresh });
  });

  it("creates an exact destructive per-request approval without extra authority", async () => {
    const token = accessToken();
    const { fetchFn, requests } = capturingFetch(() =>
      Response.json(
        { id: "request-1", status: "pending", expires_at: "2031-01-01T00:00:00.000Z" },
        { status: 201 }
      )
    );
    const client = new HttpNyxApprovalClient({ baseUrl, fetchFn });

    await expect(
      client.createApproval(token, {
        toolName: "aelf.transfer",
        toolCallId: "manifest-subject-without-prefix",
        arguments: "{\"projectionVersion\":1}",
        isDestructive: true,
        approvalMode: "per_request"
      })
    ).resolves.toEqual({
      id: "request-1",
      status: "pending",
      expiresAt: "2031-01-01T00:00:00.000Z"
    });

    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe(`${baseUrl}/api/v1/approvals/requests`);
    const headers = new Headers(requests[0]?.init.headers);
    expect(headers.get("authorization")).toBe(`Bearer ${token}`);
    expect(headers.has("idempotency-key")).toBe(false);
    expect(JSON.parse(String(requests[0]?.init.body))).toEqual({
      tool_name: "aelf.transfer",
      tool_call_id: "manifest-subject-without-prefix",
      arguments: "{\"projectionVersion\":1}",
      is_destructive: true,
      approval_mode: "per_request"
    });
    expect(String(requests[0]?.init.body)).not.toMatch(/owner|callback|grant|raw_intent|send_payload/iu);
  });

  it("uses realistic Nyx fields and retains only a canonical projection digest", async () => {
    const token = accessToken();
    const toolArguments = transferProjection();
    const { fetchFn, requests } = capturingFetch(() =>
      Response.json({
        requests: [
          {
            id: "request-1",
            service_name: "Agent tool approval",
            service_slug: "tool-approval",
            requester_type: "user",
            tool_call_id: "subject-1",
            tool_name: "aelf.transfer",
            status: "pending",
            created_at: "2030-12-31T23:59:00.000Z",
            expires_at: "2031-01-01T00:00:00.000Z",
            tool_arguments: toolArguments,
            is_destructive: true,
            approval_mode: "per_request",
            requester_label: "private-owner-label",
            device_metadata: { token: "private-device-token" }
          }
        ],
        total: 1,
        page: 2,
        per_page: 25
      })
    );
    const client = new HttpNyxApprovalClient({ baseUrl, fetchFn });

    const result = await client.listApprovalRequests(token, {
      status: "pending",
      page: 2,
      perPage: 25
    });
    expect(result).toEqual({
      requests: [
        {
          id: "request-1",
          toolCallId: "subject-1",
          toolName: "aelf.transfer",
          projectionHash: sha256(toolArguments),
          status: "pending",
          createdAt: "2030-12-31T23:59:00.000Z",
          expiresAt: "2031-01-01T00:00:00.000Z"
        }
      ],
      total: 1,
      page: 2,
      perPage: 25
    });

    expect(requests[0]?.url).toBe(
      `${baseUrl}/api/v1/approvals/requests?status=pending&page=2&per_page=25`
    );
    expect(requests[0]?.url).not.toContain("tool_call_id");
    const serialized = JSON.stringify(result);
    expect(result.requests[0]?.projectionHash).toMatch(/^[0-9a-f]{64}$/u);
    expect(serialized).not.toContain(toolArguments);
    expect(serialized).not.toMatch(/private-owner-label|private-device-token|device_metadata/iu);
  });

  it("distinguishes same-subject and same-tool recovery candidates by projection digest", async () => {
    const firstProjection = transferProjection();
    const changed = JSON.parse(firstProjection) as Record<string, unknown>;
    changed.details = {
      ...(changed.details as Record<string, unknown>),
      humanAmount: "2"
    };
    const secondProjection = canonicalizeApprovalProjection(changed);
    const { fetchFn } = capturingFetch(() => Response.json({
      requests: [firstProjection, secondProjection].map((toolArguments, index) => ({
        id: `request-${index + 1}`,
        tool_call_id: "subject-1",
        tool_name: "aelf.transfer",
        tool_arguments: toolArguments,
        status: "pending",
        created_at: "2030-12-31T23:59:00.000Z",
        expires_at: "2031-01-01T00:00:00.000Z"
      })),
      total: 2,
      page: 1,
      per_page: 2
    }));
    const client = new HttpNyxApprovalClient({ baseUrl, fetchFn });

    const result = await client.listApprovalRequests(accessToken(), {
      status: "pending",
      page: 1,
      perPage: 2
    });

    expect(result.requests.map(({ projectionHash }) => projectionHash)).toEqual([
      sha256(firstProjection),
      sha256(secondProjection)
    ]);
    expect(result.requests[0]?.projectionHash).not.toBe(result.requests[1]?.projectionHash);
  });

  it.each([
    ["missing", undefined],
    ["wrong type", { version: 1 }],
    ["invalid JSON", "{"],
    ["non-object JSON", "null"],
    ["non-canonical JSON", JSON.stringify(JSON.parse(transferProjection()), null, 2)],
    ["unsafe prototype key", '{"__proto__":{"polluted":true}}'],
    ["unsafe number", '{"unsafe":1.5}'],
    ["too deep", '{"a":{"b":{"c":{"d":{"e":"too-deep"}}}}}'],
    ["too many array entries", JSON.stringify({ items: Array.from({ length: projectionLimits.maxArrayLength + 1 }, () => "x") })],
    ["too many object keys", JSON.stringify(Object.fromEntries(Array.from({ length: projectionLimits.maxObjectKeys + 1 }, (_, index) => [`k${index}`, "x"])))],
    ["overlong string", JSON.stringify({ value: "x".repeat(projectionLimits.maxStringLength + 1) })],
    ["oversized UTF-8", JSON.stringify({ value: "测".repeat(projectionLimits.maxBytes) })]
  ] as const)("fails closed when recovery tool_arguments are %s", async (_case, toolArguments) => {
    const client = new HttpNyxApprovalClient({
      baseUrl,
      fetchFn: vi.fn(async () => Response.json({
        requests: [
          {
            id: "request-1",
            tool_call_id: "subject-1",
            tool_name: "aelf.transfer",
            status: "pending",
            created_at: "2030-12-31T23:59:00.000Z",
            expires_at: "2031-01-01T00:00:00.000Z",
            ...(toolArguments === undefined ? {} : { tool_arguments: toolArguments })
          }
        ],
        total: 1,
        page: 1,
        per_page: 25
      }))
    });

    await expect(
      client.listApprovalRequests(accessToken(), { status: "pending", page: 1, perPage: 25 })
    ).rejects.toMatchObject({ code: "APPROVAL_PROVIDER_PROTOCOL_ERROR" });
  });

  it.each(["pending", "approved", "rejected", "expired"] as const)(
    "accepts the pinned %s status from the human request-detail route",
    async (status) => {
      const terminal = status === "approved" || status === "rejected";
      const { fetchFn, requests } = capturingFetch(() =>
        Response.json({
          id: "request%2Fopaque",
          status,
          expires_at: "2031-01-01T00:00:00.000+00:00",
          decided_at: terminal ? "2030-12-31T23:59:30.000+00:00" : null,
          decision_channel: terminal ? "web" : null,
          tool_arguments: "must-not-cross-the-client",
          requester_label: "private-owner-label"
        })
      );
      const client = new HttpNyxApprovalClient({ baseUrl, fetchFn });

      await expect(client.getApprovalStatus(accessToken(), "request%2Fopaque")).resolves.toEqual({
        status,
        expiresAt: "2031-01-01T00:00:00.000Z",
        decidedAt: terminal ? "2030-12-31T23:59:30.000Z" : null,
        decisionChannel: terminal ? "web" : "unknown"
      });
      expect(requests[0]?.url).toBe(`${baseUrl}/api/v1/approvals/requests/request%252Fopaque`);
      expect(requests[0]?.url).not.toMatch(/[/]status$/u);
    }
  );

  it.each([
    { id: "request-1", status: "approved", expires_at: "2031-01-01T00:00:00.000Z" },
    { id: "request-1", status: "approved", expires_at: "2031-01-01T00:00:00.000Z", decided_at: "not-a-date", decision_channel: "web" },
    { id: "request-1", status: "approved", expires_at: "2031-01-01T00:00:00.000Z", decided_at: "2030-12-31T23:59:30.000Z", decision_channel: "push" }
  ])("fails closed when terminal decision evidence is incomplete", async (payload) => {
    const client = new HttpNyxApprovalClient({
      baseUrl,
      fetchFn: vi.fn(async () => Response.json(payload))
    });

    await expect(client.getApprovalStatus(accessToken(), "request-1")).rejects.toMatchObject({
      code: "APPROVAL_PROVIDER_PROTOCOL_ERROR"
    });
  });

  it.each([
    [401, "APPROVAL_SESSION_REQUIRED", false],
    [403, "APPROVAL_SESSION_REQUIRED", false],
    [404, "APPROVAL_PROVIDER_PROTOCOL_ERROR", false],
    [409, "APPROVAL_PROVIDER_PROTOCOL_ERROR", false],
    [429, "APPROVAL_PROVIDER_UNAVAILABLE", true],
    [500, "APPROVAL_PROVIDER_UNAVAILABLE", true],
    [503, "APPROVAL_PROVIDER_UNAVAILABLE", true]
  ] as const)("maps HTTP %i to a sanitized %s failure", async (status, code, retriable) => {
    const upstreamBody = `private-upstream-${crypto.randomUUID()}`;
    const client = new HttpNyxApprovalClient({
      baseUrl,
      fetchFn: vi.fn(async () => new Response(upstreamBody, { status }))
    });

    const error = await client.getCurrentUser(accessToken()).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code, retriable });
    expect(JSON.stringify(error)).not.toContain(upstreamBody);
    expect(String(error)).not.toContain(upstreamBody);
  });

  it.each([
    Response.json({ id: "request-1", status: "unknown", expires_at: "2031-01-01T00:00:00.000Z" }),
    Response.json({ id: "request-1", status: "approved", expires_at: "not-a-date" }),
    Response.json({ status: "pending", expires_at: "2031-01-01T00:00:00.000Z" }),
    Response.json({ id: "request-other", status: "pending", expires_at: "2031-01-01T00:00:00.000Z" }),
    new Response("not-json", { status: 200 }),
  ])("fails closed on status schema or success-code drift", async (response) => {
    const client = new HttpNyxApprovalClient({
      baseUrl,
      fetchFn: vi.fn(async () => response.clone())
    });

    await expect(client.getApprovalStatus(accessToken(), "request-1")).rejects.toMatchObject({
      code: "APPROVAL_PROVIDER_PROTOCOL_ERROR"
    });
  });

  it("bounds response bytes and aborts an unresponsive transport", async () => {
    const oversized = new HttpNyxApprovalClient({
      baseUrl,
      maxResponseBytes: 64,
      fetchFn: vi.fn(async () => Response.json({ id: "x".repeat(256) }))
    });
    await expect(oversized.getCurrentUser(accessToken())).rejects.toMatchObject({
      code: "APPROVAL_PROVIDER_PROTOCOL_ERROR"
    });

    const oversizedDetail = new HttpNyxApprovalClient({
      baseUrl,
      maxResponseBytes: 64,
      fetchFn: vi.fn(async () =>
        Response.json({
          id: "request-1",
          status: "pending",
          expires_at: "2031-01-01T00:00:00.000Z",
          operation_summary: "x".repeat(256)
        })
      )
    });
    await expect(oversizedDetail.getApprovalStatus(accessToken(), "request-1")).rejects.toMatchObject({
      code: "APPROVAL_PROVIDER_PROTOCOL_ERROR"
    });

    const abortObserved = vi.fn();
    const hangingFetch: NyxFetch = async (_input, init) =>
      await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          abortObserved();
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    const timed = new HttpNyxApprovalClient({ baseUrl, timeoutMs: 10, fetchFn: hangingFetch });

    await expect(timed.getCurrentUser(accessToken())).rejects.toMatchObject({
      code: "APPROVAL_PROVIDER_UNAVAILABLE",
      retriable: true
    });
    expect(abortObserved).toHaveBeenCalledOnce();
  });

  it("rejects malformed settings, create authority, list bounds, tokens, and constructor values", async () => {
    const malformedSettings = new HttpNyxApprovalClient({
      baseUrl,
      fetchFn: vi.fn(async () => Response.json({ push_enabled: "true", push_device_count: 1 }))
    });
    await expect(malformedSettings.getNotificationSettings(accessToken())).rejects.toMatchObject({
      code: "APPROVAL_PROVIDER_PROTOCOL_ERROR"
    });

    const client = new HttpNyxApprovalClient({ baseUrl, fetchFn: vi.fn(async () => Response.json({})) });
    await expect(
      client.createApproval(accessToken(), {
        toolName: "aelf.transfer",
        toolCallId: "subject",
        arguments: "{}",
        isDestructive: false,
        approvalMode: "grant"
      } as unknown as Parameters<HttpNyxApprovalClient["createApproval"]>[1])
    ).rejects.toMatchObject({ code: "APPROVAL_PROVIDER_PROTOCOL_ERROR" });
    await expect(
      client.listApprovalRequests(accessToken(), { status: "pending", page: 0, perPage: 101 })
    ).rejects.toMatchObject({ code: "APPROVAL_PROVIDER_PROTOCOL_ERROR" });
    await expect(client.getCurrentUser("token with whitespace")).rejects.toMatchObject({
      code: "APPROVAL_PROVIDER_PROTOCOL_ERROR"
    });

    for (const options of [
      { baseUrl: "not-a-url" },
      { baseUrl: "http://remote.example" },
      { baseUrl: "https://u:p@nyx.example" },
      { baseUrl, timeoutMs: 0 },
      { baseUrl, maxResponseBytes: 2 }
    ]) {
      expect(() => new HttpNyxApprovalClient(options)).toThrow();
    }
  });

  it("rejects non-records, invalid UTF-8, transport failures, and oversized list pages safely", async () => {
    for (const body of [null, [], "text"] as const) {
      const client = new HttpNyxApprovalClient({
        baseUrl,
        fetchFn: vi.fn(async () => Response.json(body))
      });
      await expect(client.getCurrentUser(accessToken())).rejects.toMatchObject({
        code: "APPROVAL_PROVIDER_PROTOCOL_ERROR"
      });
    }

    const invalidUtf8 = new HttpNyxApprovalClient({
      baseUrl,
      fetchFn: vi.fn(async () => new Response(Uint8Array.from([0xc3, 0x28]), { status: 200 }))
    });
    await expect(invalidUtf8.getCurrentUser(accessToken())).rejects.toMatchObject({
      code: "APPROVAL_PROVIDER_PROTOCOL_ERROR"
    });

    const transport = new HttpNyxApprovalClient({
      baseUrl,
      fetchFn: vi.fn(async () => {
        throw new TypeError("private socket detail");
      })
    });
    await expect(transport.getCurrentUser(accessToken())).rejects.toMatchObject({
      code: "APPROVAL_PROVIDER_UNAVAILABLE"
    });

    const tooMany = new HttpNyxApprovalClient({
      baseUrl,
      fetchFn: vi.fn(async () => Response.json({
        requests: [{}, {}], total: 2, page: 1, per_page: 1
      }))
    });
    await expect(
      tooMany.listApprovalRequests(accessToken(), { status: "pending", page: 1, perPage: 1 })
    ).rejects.toMatchObject({ code: "APPROVAL_PROVIDER_PROTOCOL_ERROR" });
  });

  it("preserves stable adapter errors and rejects empty bodies and invalid response fields", async () => {
    const stable = new ApprovalProviderError("APPROVAL_PROVIDER_PROTOCOL_ERROR");
    const stableClient = new HttpNyxApprovalClient({
      baseUrl,
      fetchFn: vi.fn(async () => {
        throw stable;
      })
    });
    await expect(stableClient.getCurrentUser(accessToken())).rejects.toBe(stable);

    const empty = new HttpNyxApprovalClient({
      baseUrl,
      fetchFn: vi.fn(async () => new Response(null, { status: 200 }))
    });
    await expect(empty.getCurrentUser(accessToken())).rejects.toMatchObject({
      code: "APPROVAL_PROVIDER_PROTOCOL_ERROR"
    });

    for (const payload of [
      { id: "" },
      { id: "owner\ncontrol" },
      { id: "x".repeat(257) }
    ]) {
      const invalid = new HttpNyxApprovalClient({
        baseUrl,
        fetchFn: vi.fn(async () => Response.json(payload))
      });
      await expect(invalid.getCurrentUser(accessToken())).rejects.toMatchObject({
        code: "APPROVAL_PROVIDER_PROTOCOL_ERROR"
      });
    }
  });
});
