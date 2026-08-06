# Quickstart: Mission 12 Safe Live Acceptance / 安全 Live 验收

This quickstart is a governance summary, not a copy-paste transaction script. Never place credentials, wallet paths, private addresses, or signed payloads in mission artifacts.

本文是治理摘要，不是可直接复制的交易脚本。不得把 credential、wallet path、私人地址或 signed payload 写入 Mission artifact。

## 1. Automated Preflight

Run build, lint, focused Token contracts, provider/security suites, exact catalog, documentation sync, release coverage, real PostgreSQL gates, dependency audit, and secret scan. The live runner must remain read-only.

## 2. Read-Only Discovery

Record the exact revision and UTC time. Verify AELF/tDVV nodes, provider contracts, worker readiness, funded tDVV balance, current quote/liquidity, DAO rights, NFT fixtures, and Token SEED quote. Public artifacts omit account identity and raw responses.

## 3. Freeze Budgets

- Normal tDVV maximum loss: 2 ELF including fees.
- Per transfer/contract/swap/payment value: 0.01 ELF unless the spec defines a smaller bound.
- Token budget: independent and initially unapproved. Present SEED price plus worst-case fees and reserve before approval.

## 4. Controlled Configuration

Back up durable state and record a rollback snapshot. Explicitly select local approval for the window, enable global writes, and enable exactly one per-chain domain write flag. A degraded doctor result prevents execution.

## 5. Execute One Case At A Time

For every write:

1. Create a unique owner-scoped preparation.
2. Review chain, contracts, method, amount, allowance, expiry, risk, and payload hash.
3. Approve locally as the same owner.
4. Send only the preparation reference.
5. Reconcile the public chain result.
6. Repeat send and prove no duplicate effect.
7. Update confirmed spend before the next case.

Run transfer and contract write first, then Awaken, DAO, NFT, and finally Token. Missing rights or fixtures become `BLOCKED_EXTERNAL`.

## 6. Token Lifecycle

Quote only first. SEED purchase occurs on AELF MainChain and requires separately approved funding. If allowance is insufficient, execute the exact approval prerequisite and re-prepare. Create targets tDVV for this acceptance. Initial issue begins only after confirmed creation and synchronization evidence.

## 7. Close And Publish

Disable all writes, restore NyxID approval, reconcile in-flight work, and rerun read-only doctors. Generate the public evidence through the allowlist sanitizer, manually inspect it, run the secret scan and full release gate, then request independent review.
