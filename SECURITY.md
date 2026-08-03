# Security Policy

## Reporting A Vulnerability

Do not open a public issue for a suspected vulnerability, leaked credential, wallet material, or transaction-signing bypass.

Use the repository host's private security-advisory channel. Include the affected revision, impact, reproduction steps, and an operator-safe Trace ID when available. Do not include private keys, mnemonics, wallet passwords, keystores, raw signed transactions, bearer tokens, JWTs, verification codes, guardian proofs, or production database contents.

If a private advisory channel is not yet configured, contact the repository owner through a private channel and wait for a secure intake location before sending sensitive evidence.

## Supported Version

Security fixes currently target the latest `0.2.x` revision. Earlier prototype revisions are not supported for production use.

## Incident Boundary

For suspected duplicate dispatch, unknown transaction state, identity-validation failure, or secret exposure, disable writes with `GATEWAY_WRITE_MODE=disabled` before collecting evidence. Preserve the database, worker journal, audit events, and Trace IDs; do not retry with a new prepare intent or delete wallet state.

## v0.3.0 Domain Provider Boundary / v0.3.0 Domain Provider 安全边界

Awaken, TomorrowDAO, and eForest packages are pinned compatibility inputs behind curated Gateway adapters and read-only bundles. Provider-native generic dispatch, wallet/signer entrypoints, combined sign-and-broadcast helpers, and unbounded allowance helpers are not agent-facing capabilities.

Awaken、TomorrowDAO 与 eForest package 只作为固定版本的兼容输入，并由 Gateway curated adapter 与 read-only bundle 隔离。Provider-native generic dispatch、wallet/signer entrypoint、合并签名广播 helper 和 unlimited allowance helper 都不能成为 agent-facing capability。

Every domain write must persist one immutable preparation, receive explicit same-owner human approval, and send only by `prepareId` through durable dispatch. Awaken allowance uses only the exact configured/capped prerequisite amount. Disabling the Gateway does not revoke an allowance already confirmed on-chain. v0.3 exposes no standalone allowance-revoke operation in its 65-operation catalog; revocation is an out-of-band operator action through a separately approved wallet or tool.

每个 domain write 必须先持久化 immutable prepare，由同一 owner 明确人工审批，再仅凭 `prepareId` 进入 durable dispatch。Awaken allowance 只允许 exact 且不超过配置 cap 的 prerequisite amount。关闭 Gateway 不会撤销已经链上确认的 allowance。v0.3 的 65-operation catalog 不提供 standalone allowance-revoke operation；撤销是通过另行批准 wallet/tool 完成的 out-of-band operator action。

`pnpm doctor:domain-providers` is strictly read-only. Without an explicit live target it reads local package/configuration artifacts and imports built read-only bundles. With a live target it issues only GET requests to health, OpenAPI, and redacted operator readiness. It never creates wallets, intents, approvals, or transactions, and it never prints endpoint credentials or bearer material.

`pnpm doctor:domain-providers` 是严格只读工具。未显式配置 live target 时，它只读取本地 package/config artifact 并 import 已构建的 read-only bundle；配置 live target 后也只 GET health、OpenAPI 和脱敏 operator readiness。它不会创建 wallet、intent、approval 或 transaction，也不会输出 endpoint credential 或 bearer material。

DAO/NFT live evidence requires real, operator-confirmed tDVV rights and disposable assets. Missing proposer/voter/creator/owner rights must remain `BLOCKED_EXTERNAL`; no contributor may invent fixtures, claim external permission, or substitute an irreversible mainnet action.

DAO/NFT live evidence 必须使用 operator 确认的真实 tDVV 权限和可承受损失的资产。缺少 proposer/voter/creator/owner 权限时必须保持 `BLOCKED_EXTERNAL`；不得伪造 fixture、声称拥有外部权限或用不可逆 mainnet action 代替。
