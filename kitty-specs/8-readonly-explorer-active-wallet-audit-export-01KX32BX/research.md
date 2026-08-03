# Research: Mission 8 Read-only Explorer, Active Wallet and Audit Export

## Research Goal

确认 Mission 8 的实现边界：补齐原始方案中仍缺的低风险 read-only / admin / preview 能力，同时不扩大 signer、private key、raw signed transaction、bridge/swap/DAO 等高风险资金路径。

## Decision Summary

| Decision | Selected Approach | Rationale | Evidence |
| --- | --- | --- | --- |
| Active wallet | Expose a Gateway-curated `setAelfActiveWallet` route over existing wallet repository semantics | 原始方案列出 active wallet 管理；当前 repository 已有 owner-scoped active 更新测试，应复用而非引入全局 signer context | `src/db/repositories/wallet-profile-repository.ts`, `tests/integration/repositories.test.ts`, source plan section 7.1 |
| Token list | Add explicit read-only token list operation, reusing portfolio normalization/provider patterns where possible | 原始 tool list 有 `getAelfTokenList`，当前 `getAelfPortfolio` 覆盖较宽但没有稳定 token-list operationId | `src/services/portfolio-service.ts`, `src/routes/portfolio.ts`, `docs/completion-audit.md` |
| Extended explorer | Extend existing `AelfScanAdapter`/`ExplorerService` instead of exposing raw AelfScan MCP tools | 保持 OpenAPI operationId、audit、redaction、bounds 一致；原始 AelfScan skill 是 read-only，可通过 Gateway curated route 收口 | `src/adapters/aelfscan-adapter.ts`, `src/services/explorer-service.ts`, source plan sections 1.3/2/7 |
| Audit export | Add admin-only bounded JSONL/CSV projection, not raw DB dump | Enterprise audit export 是 V2 需求，但安全边界要求只导出 curated public fields | `src/services/audit-service.ts`, `src/routes/admin.ts`, source plan section 15 |
| Preview evidence | Derive public preview from existing prepared intent summaries/payload hashes | 原始 V2 有 signed transaction preview，但 raw signed tx 不能暴露；Mission 8 实现 public preview readiness only | `src/services/transfer-service.ts`, `src/services/contract-write-service.ts`, `src/services/ca-operation-service.ts`, source plan sections 8/12/18 |
| Dependencies | No new runtime dependency by default | 现有 Fastify/Zod/adapter seams 足以实现；新增外部 SDK 会增加维护和安全审查成本 | `package.json`, project AGENTS no-hardcoding/config rules |

## Findings

### F-001: Active wallet is a product gap but not a signer gap

`WalletPublic` already includes `active`, and repository tests mention active wallet isolation. Missing piece is a public Gateway operationId and service/route layer. This can be implemented without touching keystore or signer runtime.

Implementation implication:

- Add route/schema/service only.
- Audit as MEDIUM risk because it changes local user workflow state.
- Do not add any `setActiveSigner` or external Portkey context mutation unless a future mission explicitly governs signer context sync.

### F-002: Token list should remain separate from portfolio

Portfolio is broader and already includes token/NFT holdings. The original plan lists `getAelfTokenList` separately, so a stable operationId is still useful for agents that only need fungible token metadata/holdings.

Implementation implication:

- Prefer extracting token normalization helper from `PortfolioService` if needed.
- Do not create swap, transfer, approve, NFT transfer, bridge, or tx intent behavior.

### F-003: Extended explorer must normalize provider variance

The current explorer adapter exposes search/address/transaction. AelfScan read-only categories in the source plan include block detail, statistics, token/NFT assets and contract events. Provider payloads can be sparse or vary by endpoint, so adapter output should expose stable public fields and put extra values behind redacted `rawDetails`.

Implementation implication:

- Add bounded query schemas.
- Keep `rawDetails` redacted.
- Add tests for invalid ranges and provider unavailable.

### F-004: Audit export is safer as explicit projection

Audit records contain public hashes and metadata, but an export route must not serialize full internal objects blindly. CSV and JSONL need escaping/parsing tests and redaction fixtures.

Implementation implication:

- Add `AuditExportRow` DTO.
- Enforce admin scope and bounded limit.
- Export only selected fields.

### F-005: Signed transaction preview must not be a signed transaction

The original V2 item is valuable for user trust, but exposing actual raw signed transaction or signature would violate the core wallet safety boundary. Mission 8 can implement public preview evidence that is visible in prepare responses and approval UI while send remains `prepareId` only.

Implementation implication:

- Name response field `preview`, `publicPreview`, or equivalent.
- Include payloadHash/risk/summary fields.
- Security tests must assert raw signed tx/signature/private/manager/guardian secret strings are absent.

## Rejected Alternatives

| Alternative | Reason Rejected |
| --- | --- |
| Expose raw `aelfscan-skill` MCP tools through NyxID | Would bypass Gateway audit, redaction, operation naming and bounds. |
| Add a new analytics service or queue for export | Current repository can support bounded export; extra infrastructure is unnecessary. |
| Implement eBridge/Awaken/DAO write operations in this mission | Requires high-risk provider/allowlist/approval/live-evidence work and real funds assumptions. |
| Persist raw preview payloads | Increases DB secret surface and creates confusion with signable material. |

## Open Questions

| Question | Working Answer | Follow-up |
| --- | --- | --- |
| Exact token list route path | Use the implementation path that best fits existing route style while locking operationId `getAelfTokenList`. | Resolve in WP01 implementation. |
| Exact AelfScan endpoint mapping | Adapter may use current configured base URL and deterministic tests; live endpoint details remain operator/provider specific. | Resolve in WP02 with provider seam methods. |
| Preview naming | Prefer `preview` if schema impact is small; otherwise `publicPreview`. | Resolve in WP03. |

## Research Conclusion

Mission 8 can be implemented without new dependencies and without touching wallet signing credentials. The selected path advances the product toward the original complete form by filling low-risk read-only/admin/preview gaps, while preserving explicit operator-gated boundaries for bridge, swap, DAO, hardware/MPC, raw signer and live external evidence.
