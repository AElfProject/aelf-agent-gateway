# Research: Production Persistence and Operator Readiness

## Source Baseline

- Local source plan: `/Users/project-owner/Downloads/NyxID+本地aelfWalletGateway方案.md`
- Current completion gap: `docs/completion-audit.md` lists Postgres migration, audit UI/operator surface, tx poller workers, load tests, portfolio, and advanced approvals as Mission 5 follow-up work.
- Current code state: SQLite is the only storage backend; audit service is in-memory at app layer; tx result query exists but no background poller reconciles intents; no portfolio route exists; transfer/contract write policy has base risk/allowlist but no address book or daily/weekly caps.

## Options Considered

### Storage backend

| Option | Verdict | Rationale |
| --- | --- | --- |
| Keep SQLite only and update docs | Rejected | The source plan explicitly calls out Postgres production path as a remaining gap. |
| Rewrite all repositories for Postgres first | Rejected | Too much blast radius; would risk Mission 1-4 behavior. |
| Introduce a backend-agnostic repository bundle and Postgres client seam | Selected | Preserves services and lets tests cover config/schema/repository semantics deterministically. |

Decision: SQLite stays default. Postgres mode is optional, config-gated, and fail-closed when connection config is missing or invalid. Services continue depending on repository interfaces, not drivers.

### Postgres test strategy

| Option | Verdict | Rationale |
| --- | --- | --- |
| Require live Postgres in CI | Rejected | Adds external infra and credentials; violates deterministic CI constraint. |
| Skip automated Postgres tests | Rejected | Would leave production path unverified. |
| Use fake/adapter contract tests plus optional `GATEWAY_POSTGRES_TEST_DSN` live test | Selected | Proves config, SQL/schema guard, repository semantics, and keeps live DB operator-gated. |

Decision: CI tests must not require a real external Postgres. If an operator supplies a sanitized test DSN, optional live checks can run locally.

### Tx poller

| Option | Verdict | Rationale |
| --- | --- | --- |
| Poll inside send request | Rejected | Coupling write path to chain reconciliation increases latency and retry ambiguity. |
| Background interval starts by default | Rejected | Hidden side effects surprise local/private operators. |
| Explicit poller service plus optional interval worker | Selected | Default disabled, testable one-shot service, operator-controlled interval. |

Decision: `TxPollerService.runOnce()` is the core. The interval worker wraps it only when `TX_POLLER_ENABLED=true`.

### Operator surface

| Option | Verdict | Rationale |
| --- | --- | --- |
| Build a full browser dashboard now | Rejected | The product need is operator readiness visibility; full UI can be a later polish task. |
| Add admin-only JSON readiness and enhanced audit APIs | Selected | Fits current Fastify/OpenAPI service and is easy to protect/test. |
| Expose operator status to NyxID agents | Rejected | Admin/operator status can include operational details and must stay admin-only. |

Decision: Mission 5 adds admin-only JSON endpoints. They are OpenAPI documented for operators but forbidden from the NyxID agent catalog unless a future mission explicitly approves a safe subset.

### Portfolio

| Option | Verdict | Rationale |
| --- | --- | --- |
| Use raw contract calls from the agent | Rejected | Violates no-arbitrary-contract tool boundary. |
| Add read-only provider seam returning normalized holdings | Selected | Gives useful product value without signer/write risk. |
| Add swap/DEX/bridge portfolio actions | Rejected | Mission 6 scope. |

Decision: portfolio is read-only, provider-isolated, sanitized, and catalog-safe as `getAelfPortfolio`.

### Advanced approvals

| Option | Verdict | Rationale |
| --- | --- | --- |
| Add mutable policy UI/store now | Rejected | Requires policy admin UX and migration complexity beyond this mission. |
| Add env/config-backed address book and caps first | Selected | Closes safety gap with deterministic tests and minimal surface. |
| Replace human approval with policy allow | Rejected | Policy is an additional pre-check, not an approval bypass. |

Decision: Mission 5 extends policy config and domain evaluation. Allowed writes still require human approval.

## Architecture Decisions

1. **Repository bundle boundary**: app bootstrap constructs repositories for the selected backend; services receive repository interfaces only.
2. **Postgres fail-closed config**: `GATEWAY_STORAGE_BACKEND=postgres` requires redacted-safe connection config. Invalid config prevents readiness.
3. **Schema secret guard for both backends**: migration/bootstrap must reject secret-looking columns in SQLite and Postgres schema metadata.
4. **Poller one-shot core**: all poller behavior is testable through `runOnce()`; interval scheduling is a thin wrapper.
5. **Admin status not catalog-safe**: operator readiness operationIds are forbidden from NyxID catalog by default.
6. **Portfolio read-only only**: no portfolio route can prepare, approve, sign, broadcast, swap, bridge or transfer.
7. **Advanced policy before intent creation**: address/cap denials happen before tx intent and approval rows are created.

## Open Questions / Follow-Up

- Whether operators want a full browser UI or JSON/admin API is enough for V1. Mission 5 chooses JSON/admin API.
- External Postgres live proof needs operator infrastructure and sanitized evidence.
- Portfolio provider choice can later move from mock/provider seam to an official aelf indexer or explorer source.
- Cross-chain, DEX, hardware wallet, MPC and signer daemon remain Mission 6.

