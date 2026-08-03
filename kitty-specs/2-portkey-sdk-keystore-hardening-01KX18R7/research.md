# Research: 2.Portkey SDK Keystore Hardening

## Decision 1: Use official Portkey EOA capability as the preferred real wallet boundary

**Decision**: Prefer `@portkey/eoa-agent-skills` for EOA wallet lifecycle, balance, fee, and transfer capability, but wrap it behind Gateway-owned adapter interfaces.

**Rationale**: The original product方案 explicitly names Portkey EOA as the MVP wallet layer. The official README describes MCP, CLI, and SDK interfaces for wallet management, token transfers, asset queries, contract interactions, encrypted local storage, and fee estimation. Current npm metadata reports `@portkey/eoa-agent-skills@1.2.6` as latest, with repository `https://github.com/Portkey-Wallet/eoa-agent-skills.git`. The aelf skills hub also lists `portkey-eoa-agent-skills` as the EOA wallet and asset package at version 1.2.6.

**Alternatives considered**:

- Keep only mock provider: rejected because the original方案 requires a production-capable local signer path.
- Import `aelf-sdk` directly everywhere: rejected because it would spread signer semantics through Gateway services and bypass the Portkey skill's wallet lifecycle conventions.
- Expose raw Portkey MCP tools through NyxID: rejected because raw tools include backup/import/delete/contract send surfaces that the Gateway must not expose to agents.

## Decision 2: Treat direct SDK import as a compatibility risk to be proven before implementation

**Decision**: Implementation must first prove whether `@portkey/eoa-agent-skills` can be consumed safely from this NodeNext/TypeScript service. If direct SDK import is not build/runtime-safe, the real provider bridge must isolate the package behind a narrow process/CLI boundary while preserving the same Gateway adapter contract.

**Rationale**: npm metadata for the EOA package exposes `index.ts` and `src/mcp/server.ts`. This can be valid for Bun/tsx workflows but may be awkward for a Node.js service compiled with `tsc` and run from `dist`. A dedicated compatibility step prevents provider packaging details from leaking into the domain.

**Alternatives considered**:

- Import and hope build passes: rejected because wallet-signing code is high risk and should not rely on unverified module semantics.
- Vendor or copy source files: rejected because it weakens long-term maintenance and supply-chain traceability.
- Shell out permanently without evaluation: rejected because direct SDK use may be cleaner if runtime compatibility is proven.

## Decision 3: Keep wallet secrets outside Gateway DB and agent-visible surfaces

**Decision**: Gateway persists only public wallet metadata and a non-sensitive `storageRef`. The local wallet directory, wallet password source, and raw keystore stay outside Gateway DB, audit, OpenAPI examples, and responses.

**Rationale**: The source方案 states private keys, mnemonic, keystore password, and signing logic must not enter NyxID or prompts. The EOA README warns compatible wallet actions can return mnemonic/privateKey fields and should be treated as one-time sensitive output. The safest Gateway stance is to fail if provider output includes secret material instead of trying to redact and continue.

**Alternatives considered**:

- Store encrypted keystore blob in Gateway DB: rejected for this mission because DB leakage should not become direct wallet compromise.
- Return one-time mnemonic/privateKey to the user via agent: rejected by source方案 and gateway product boundary.
- Allow agent to pass wallet password for convenience: rejected because prompt-injected or logged secrets become likely.

## Decision 4: Preserve existing prepare/approval/send and idempotency behavior

**Decision**: Real signer wiring must attach behind the existing `AelfTransferSigner` seam and can only run after the stored intent is approved, unexpired, owner-matched, payload-hash-matched, and not already sent.

**Rationale**: The first mission already established the immutable `prepareId` contract and idempotent send behavior. Real signer integration is a high-risk substitution at the infrastructure boundary, not a reason to change agent-facing tools or transfer state semantics.

**Alternatives considered**:

- Let the provider transfer function handle validation directly: rejected because external providers do not know NyxID owner, approval state, or Gateway risk policy.
- Add a new raw transfer endpoint for real signer mode: rejected because it expands agent-facing write surface and violates the source方案.

## Decision 5: Real write verification remains manual/tiny-amount only

**Decision**: Automated tests may prove signer-gate behavior with fake providers and safe local doubles. Any real mainnet write must be covered by a manual checklist using allowlisted wallet, tiny amount, explicit approval, and no CI execution.

**Rationale**: The source方案 calls out real chain write testing risk. CI must not spend assets or depend on a live wallet password. The mission can still verify live readiness through configuration checks, fake provider contract tests, and a documented manual smoke path.

**Alternatives considered**:

- Run live transfer in CI: rejected due asset and secret risk.
- Skip live checklist entirely: rejected because operator needs a safe path to prove end-to-end readiness.

## Source Notes

- Portkey EOA README: https://raw.githubusercontent.com/Portkey-Wallet/eoa-agent-skills/main/README.md
- aelf skills hub README: https://raw.githubusercontent.com/AElfProject/aelf-skills/main/README.md
- npm metadata checked with `pnpm view @portkey/eoa-agent-skills version repository exports dependencies`
