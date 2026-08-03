---
affected_files: []
cycle_number: 2
mission_slug: 9-v0-2-0-production-closure-01KX5E57
reproduction_command:
reviewed_at: '2026-07-10T10:47:55Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP05
---

## Verdict: Changes requested

The configured Codex reviewer could not run because the CLI usage window was exhausted. A conservative read-only fallback audit found the following release-blocking defects; WP05 must remain unapproved until an independent reviewer verifies the fixes.

### 1. Configuration contract and strict routing do not round-trip

- `contracts/production-closure-contract.md` pins `AELF_NODE_LEGACY_MULTI_CHAIN_PROXY`, but `loadAelfNodeRoutingConfig` only reads `AELF_NODE_LEGACY_MULTI_CHAIN_PROXY_ENABLED` or `AELF_NODE_LEGACY_PROXY_MODE`. The exact contract key therefore leaves the adapter in empty strict mode.
- RPC uniqueness is checked by lexical string equality after only appending `/`. Equivalent endpoints such as `https://same.example` and `https://same.example:443`, or hostname case variants, are accepted for AELF and tDVV even though they reach the same ordinary node.

Required remediation:

- Support the exact pinned key and add a contract mirror test.
- Canonicalize scheme, hostname, default port, path and trailing slash before comparing ordinary RPC endpoints; reject equivalent endpoints and URL credentials/query/fragment material.
- Add mutation-resistant tests for the exact key and canonical-equivalent URL pairs.

### 2. Production runtime does not actually execute the pinned SDKs

In the built Node runtime, imports of `@aelfscan/agent-skills@0.2.2`, `@portkey/eoa-agent-skills@1.2.6`, and `@blockchain-forever/aelf-node-skill@0.1.3` fail with `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING` because those packages export TypeScript/Bun entrypoints. WP05 catches those failures and silently switches to hand-written HTTP calls or a direct `aelf-sdk` compatibility path. This does not satisfy FR-019 or the WP objective that configured production calls use the pinned official skill boundaries.

Required remediation:

- Provide a production-compatible official-SDK execution path, for example a Bun read-provider bridge/worker or a build-time bundled adapter, without silently claiming SDK readiness when only fallback code is active.
- Expose sanitized readiness that distinguishes `official-sdk`, explicit compatibility fallback, and unavailable states.
- Add a built-runtime provider-contract smoke test that proves the configured default server invokes each pinned package boundary, not merely injected mock interfaces.

### 3. Provider lifecycle is not connected to Gateway shutdown

`HttpAelfNodeAdapter`, `OfficialAelfScanAdapter`, `OfficialPortfolioProvider`, and `OfficialAelfNodeContractViewProvider` own disposable circuit breakers, but `buildApp` never retains/disposes the created providers on `onClose`. The only lifecycle test calls `ProviderCircuitBreaker.dispose()` directly, so it cannot catch runtime leaks. Portfolio and contract-view callbacks also ignore the breaker `AbortSignal`; compatibility HTTP/SDK work can continue after the public timeout.

Required remediation:

- Add a small disposable read-provider aggregate or explicit app lifecycle hooks that dispose every internally owned adapter/provider while leaving caller-owned injected providers under documented ownership semantics.
- Thread cancellation into compatibility HTTP calls where supported and ensure no active timeout remains after app close.
- Add an app-level test with a hung provider call that closes the app and asserts cancellation/timer cleanup.

### 4. Official node failure status is misclassified as pending

The pinned node skill emits `NODEVALIDATIONFAILED`, but both transaction-status normalizers only recognize `NODE_VALIDATION_FAILED`. A terminal node validation failure is therefore returned as `PENDING`, which can cause indefinite polling and incorrect user-visible state.

Required remediation:

- Map both canonical provider spellings to `FAILED` in node and Explorer adapters.
- Add a regression test using the exact `NODEVALIDATIONFAILED` value from the pinned package.

### Evidence

- WP05 targeted tests: 29 passed.
- Full suite: 331 passed, 1 skipped.
- `lint`, `build`, `test:security`, and secret scan passed.
- Runtime probes reproduced all four findings above; passing tests do not currently protect these paths.

