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

## NyxID Mobile Approval Boundary / NyxID Mobile Approval 安全边界

NyxID is a human decision channel only. A Mobile approval authorizes the persisted immutable intent; it does not sign, receive signed bytes, broadcast, or call a Gateway `*/send` route. The same verified owner must submit the original `prepareId`, and only the local Gateway signer may produce signed transaction bytes. The exact 65-operation agent catalog adds no Nyx approval-management, session, token, generic-tool, or signer operation.

NyxID 仅作为人工决定通道。Mobile approval 只授权已经持久化的 immutable intent；不会签名、接收 signed bytes、广播或调用 Gateway `*/send`。同一 verified owner 仍必须提交原始 `prepareId`，只有 Gateway 本地 signer 可以生成 signed transaction bytes。Exact 65-operation agent catalog 不增加 Nyx approval-management、session、token、generic-tool 或 signer operation。

The dedicated human profile is sensitive local state. Its directory must be same-owner and owner-only, token/metadata entries must be regular non-symlink files with `0600` or stricter permissions, and no token/profile content may be supplied through environment aliases, checked into the repository, or copied into evidence. Public workflow responses retain the required `approvalId` and `prepareId`; authorized audit records may retain bounded local/external approval correlation. API responses must omit owner/session/external-request identifiers and secrets, while logs, metrics, checked-in docs, screenshots, and live evidence must also omit actual approval/prepare identifier values, wallet or recipient addresses, DSNs, profile/home paths, tokens, authorization headers, device metadata, raw request/response JSON, provider payloads/projections, signatures, and signed bytes.

专用 human profile 是敏感本地状态：目录必须属于同一 owner 且仅 owner 可访问；token/metadata entry 必须是非 symlink regular file，权限为 `0600` 或更严格。不得通过 env alias 提供 token/profile 内容、提交到仓库或复制到 evidence。Public workflow response 保留必需的 `approvalId` 与 `prepareId`，已授权 audit 可保留有界的本地/外部 approval correlation；API response 必须省略 owner/session/external-request ID 与 secret，而 log、metric、checked-in doc、screenshot 和 live evidence 还必须省略真实 approval/prepare ID 值、wallet/recipient address、DSN、profile/home path、token、Authorization header、device metadata、raw request/response JSON、provider payload/projection、signature 或 signed bytes。

The read-only doctor accepts either one exact authenticated edge URL ending in `/admin/operator-readiness` or one legacy root URL, never both, plus a secret-managed edge bearer. It rejects redirects, credentials, query, fragment, template/braces, malformed paths, and non-loopback HTTP. Bearer-only traffic does not satisfy a direct JWT/trusted-header Gateway's verified admin identity boundary; production must use an authenticated edge that injects the required identity/delegation, while the doctor never reads or exposes those JWTs.

Read-only doctor 只能接收一个以 `/admin/operator-readiness` 结尾的 exact authenticated edge URL，或一个 legacy root URL，不能同时设置，并要求由 secret management 提供 edge bearer。它拒绝 redirect、credential、query、fragment、template/brace、malformed path 与非 loopback HTTP。Bearer-only traffic 无法满足 direct JWT/trusted-header Gateway 的 verified admin identity boundary；生产环境必须由 authenticated edge 注入所需 identity/delegation，而 doctor 不读取或暴露这些 JWT。

If session validity, owner binding, Push, provider status, expiry, or correlation is uncertain, disable writes, preserve database/audit/Trace evidence, and keep the approval quarantined. Never guess, recreate, locally approve, or silently fall back for a Nyx-bound approval. Read-only routes remain available. Provider changes apply only to approvals created afterward; rollback must preserve expand-only rows and must not run an old binary concurrently after Nyx-bound rows exist.

当 session validity、owner binding、Push、provider status、expiry 或 correlation 不确定时，必须禁用 writes、保留 database/audit/Trace evidence，并 quarantine 该 approval。不得猜测、重建、本地批准 Nyx-bound approval，也不得静默 fallback；read-only routes 保持可用。Provider 变更只影响之后创建的 approval；rollback 必须保留 expand-only row，并禁止在出现 Nyx-bound row 后并发运行旧 binary。
