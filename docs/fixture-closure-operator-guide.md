# Fixture Closure Operator Guide / Fixture 关闭操作指南

This runbook covers the isolated Mission 18 candidate only. The normal Gateway process remains unchanged and write-disabled. / 本指南只覆盖隔离的 Mission 18 candidate；正常 Gateway process 保持不变并维持 write-disabled。

## Safety posture / 安全姿态

- Start and finish with `GATEWAY_WRITE_MODE=disabled`, every domain write flag false, approval provider `LOCAL`, and Mobile delivery count zero.
- Use separate private database, plan, and ledger files outside the repository. The ledger must be an owner-only regular file with mode `0600`.
- Public wallet addresses, txIds, and AElfScan URLs are allowed in evidence. Credentials, signer material, private keys, mnemonic/keystore data, signed bytes, raw provider payloads, private paths, internal IDs, and stack traces are forbidden.
- Automated readiness, provider responses, preview, or configured flags never establish `PASS`. Only a confirmed public-chain effect may support live evidence.

## Fixed bounds / 固定边界

- AELF exposure cap: `4.75 ELF` (`475000000` raw).
- tDVV exposure cap: `0.25 ELF` (`25000000` raw).
- Seller and buyer are distinct disposable public wallet roles under the same reviewed owner.
- Approval is durable `LOCAL`; Mobile transport is absent.
- Preflight performs zero prepare, sign, send, and broadcast calls.

## Configuration / 配置

Candidate startup requires these disabled defaults:

```text
GATEWAY_WRITE_MODE=disabled
FIXTURE_DAO_CREATE_WRITE_ENABLED=false
FIXTURE_NFT_SEED_QUOTE_ENABLED=false
FIXTURE_NFT_SEED_WRITE_ENABLED=false
FIXTURE_AELF_CAP_RAW=475000000
FIXTURE_TDVV_CAP_RAW=25000000
GATEWAY_APPROVAL_PROVIDER=local
```

Production preflight additionally requires `TOKEN_BUDGET_AUTHORIZATION_FILE` and `FIXTURE_FEE_FACTS_FILE`. Both must be absolute paths outside the repository that resolve to owner-owned, non-symlink regular files with exact mode `0600`; inline JSON/content aliases are rejected. The fee document is a closed `schemaVersion: 1` object containing exactly one fact for each of the 18 plan steps. Every fact binds `runId`, `stepId`, `chainId`, `requestDigest`, and `contractSetHash`, then supplies `feeReserveRaw`, `observedAt`, `expiresAt`, and `proofKind`. A positive reserve requires `BOUNDED_RESERVE`; zero is accepted only with `ZERO_FEE`. Missing, unsafe, expired, future-observed, mismatched, duplicate, or incomplete facts stop as `ENDPOINT` before prepare.

Production preflight 还要求 `TOKEN_BUDGET_AUTHORIZATION_FILE` 与 `FIXTURE_FEE_FACTS_FILE`。两者必须使用 repository 外的 absolute path，并解析为当前 owner 持有、非 symlink、权限精确为 `0600` 的 regular file；禁止 inline JSON/content alias。Fee document 必须是 closed `schemaVersion: 1` object，且为 18 个 plan step 各提供唯一 fact。每个 fact 绑定 `runId`、`stepId`、`chainId`、`requestDigest` 与 `contractSetHash`，并提供 `feeReserveRaw`、`observedAt`、`expiresAt` 和 `proofKind`。正 reserve 只能使用 `BOUNDED_RESERVE`；零 reserve 只能使用 `ZERO_FEE`。缺失、不安全、过期、未来 observation、绑定漂移、重复或不完整 fact 都会在 prepare 前以 `ENDPOINT` 停止。

The reviewed DAO create path is `/dao/organizations/prepare` followed by `/dao/organizations/send`. NFT collection SEED uses `/nfts/collections/seeds/purchase/prepare` followed by `/nfts/collections/seeds/purchase/send`. All send requests remain `{prepareId}` only.

## Plan and preflight / Plan 与预检

Build the closed 18-step plan from explicit public/non-secret wallet identities, revision, expiries, contract hashes, and descriptor hashes. Keep signer and credential material outside the plan.

```bash
pnpm fixture:closure -- \
  --preflight-only \
  --plan /absolute/private/fixture-plan.json \
  --ledger /absolute/private/fixture-ledger.json
```

`READY_FOR_OPERATOR_REVIEW` is not a live `PASS` and is not authorization to write. Execution is reserved for WP06 and requires an explicit run-bound `--acknowledge-run` matching the reviewed plan.

The preflight app may enable only the read-only NFT SEED quote capability while it evaluates the two NFT SEED forecasts. Global write mode, NFT SEED write, DAO create write, provider writes, signing, sending, and broadcast remain disabled, and the isolated app is closed immediately after preflight.

Preflight app 在评估两个 NFT SEED forecast 时，只可临时启用 read-only NFT SEED quote capability。Global write mode、NFT SEED write、DAO create write、provider write、sign、send 与 broadcast 始终保持 disabled，隔离 app 在 preflight 后立即关闭。

## Evidence and exact-14 / Evidence 与 exact-14

Publish JSON and Markdown only from the same normalized positive-allowlist object. Publication is atomic, preserves compatible confirmed history, and rejects a different run/revision. A `COMPLETE` 18-step fixture with unique confirmed tx/effect identities may generate a fresh canonical exact-14 plan; the exact-14 catalog remains exactly 14 rows and existing `CORE-01` confirmed facts are not rewritten.

## Safe shutdown / 安全关闭

On completion, blocker, timeout, or error, disable the active domain and restore `GATEWAY_WRITE_MODE=disabled` plus every domain write flag false. Reconcile pending/unknown work without resending, retain confirmed public facts, remove no historical evidence, and verify Mobile delivery count remains zero.
