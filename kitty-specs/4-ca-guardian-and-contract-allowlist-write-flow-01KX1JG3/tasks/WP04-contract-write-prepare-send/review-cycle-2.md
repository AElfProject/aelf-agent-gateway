---
affected_files: []
cycle_number: 2
mission_slug: 4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3
reproduction_command:
reviewed_at: '2026-07-08T20:21:39Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP04
---

**Issue 1 (BLOCKER): `paramsSchema` is parsed but not enforced before prepare creates a contract write intent.**

Spec evidence: `spec.md` requires contract write policy to validate `chainId`, contract, method, `params schema`, risk, approve cap, owner, idempotency, and fee estimate before creating the `CONTRACT_WRITE` intent/approval. FR-005 says a write request must match `chainId + contract + method + params schema + risk policy`, and non-matches must fail closed.

Implementation evidence: `src/domain/contract-allowlist.ts` stores `paramsSchema` on the allowlist entry, but `assertContractAllowlistRequest()` only checks for an entry and approve cap before returning success. There is no validation of `input.params` against `entry.paramsSchema`.

Reproduction run during review:

```bash
PATH="/Users/project-owner/.local/bin:/Users/project-owner/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin:/Users/project-owner/.cache/codex-runtimes/codex-primary-runtime/dependencies/bin:$PATH" pnpm exec tsx -e 'import { loadGatewayPolicyConfig, assertPolicyContractAllowlistRequest } from "./src/config/policy.ts"; const policy = loadGatewayPolicyConfig({ CONTRACT_ALLOWLIST_JSON: JSON.stringify([{ chainId: "AELF", contractAddress: "ELF_CONTRACT_ALLOWED_AELF", methodName: "Transfer", methodType: "write", riskLevel: "HIGH", paramsSchema: { type: "object", required: ["amount"], properties: { amount: { type: "string" } }, additionalProperties: false } }]) }); try { const result = assertPolicyContractAllowlistRequest(policy, { chainId: "AELF", contractAddress: "ELF_CONTRACT_ALLOWED_AELF", methodName: "Transfer", methodType: "write", params: { attackerField: true } }); console.log(JSON.stringify({ accepted: true, result })); } catch (error) { console.log(JSON.stringify({ accepted: false, code: error?.code, message: error?.message })); }'
```

Observed output:

```json
{"accepted":true,"result":{"chainId":"AELF","contractAddress":"ELF_CONTRACT_ALLOWED_AELF","methodName":"Transfer","methodType":"write","riskLevel":"HIGH","paramsSchema":{"type":"object","required":["amount"],"properties":{"amount":{"type":"string"}},"additionalProperties":false}}}
```

Required fix: enforce `paramsSchema` in the structured allowlist gate before any provider/adapter access and before any `tx_intents` or `approval_events` row is created. Map schema mismatch to `CONTRACT_PARAMS_INVALID` or an equivalent fail-closed policy error. Add unit and HTTP integration coverage proving mismatched params do not call `contractWriteProvider.prepareContractWrite`, do not create an intent/approval, and return the expected safe error.

**Issue 2 (BLOCKER): contract write approvals still expose a transfer-shaped approval summary instead of a contract write risk summary.**

Spec evidence: contract write prepare must create an approval event and return a human-readable summary, and the human approval gate must bind the approved contract target/method/params. The contract artifact also requires prepare to return a human-readable risk summary.

Implementation evidence: `src/services/approval-service.ts` defines `ApprovalSummary.summary` as `TransferIntentPublic` and always builds it with `toTransferIntentPublic(intent, ...)`, regardless of `intent.operation`. `src/schemas/approval.ts` also defines `summary` as `transferIntentResponseSchema`. For a `CONTRACT_WRITE` intent, `/approvals/:approvalId` therefore cannot present a contract write summary with `operation: "CONTRACT_WRITE"`, `contractAddress`, `methodName`, `paramsHash`, and `payloadHash`; it presents the stored contract fields through transfer names instead.

Required fix: make approval summaries operation-aware. For `TRANSFER`, keep the current transfer summary. For `CONTRACT_WRITE`, return a contract write summary using the same immutable fields as `toContractWriteIntentPublic()` or an equivalent approval-safe shape. Update the approval response schema/OpenAPI to accept the discriminated contract write summary, and add integration tests that fetch and decide a contract write approval while asserting the summary shows the contract address, method, params hash/payload hash, risk level, wallet, and chain.

**Downstream note:** WP05 depends on WP04. After these fixes land, downstream WP05 agents should rebase or re-run their catalog/security/docs checks against the corrected approval and allowlist behavior.
