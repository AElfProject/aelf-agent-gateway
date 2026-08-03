# Research: Credential Node Live Integration and NyxID Catalog Verification

## Research Sources

- NyxID official repository and README: `https://github.com/ChronoAIProject/NyxID`
- NyxID Credential Node documentation: `https://github.com/ChronoAIProject/NyxID/blob/main/docs/NODE_PROXY.md`
- NyxID MCP delegation flow documentation: `https://github.com/ChronoAIProject/NyxID/blob/main/docs/MCP_DELEGATION_FLOW.md`
- aelf skill and CLI references: `https://github.com/AElfProject/aelf-skills`, `https://github.com/AElfProject/aelf-command`
- Existing Gateway source, tests, operator guide, security review, and completion audit in this repository

## Decision 1: Keep CI NyxID-Free And Deterministic

**Decision**: Automated tests will use a local Credential Node harness instead of real NyxID hosted registration or WebSocket node credentials.

**Rationale**: NyxID live registration requires account state, one-time node registration tokens, permanent node credentials, and external service availability. Putting these into CI would either leak secrets or create non-deterministic tests.

**Alternatives considered**:

- Real hosted NyxID smoke test in CI: rejected because it requires secret-bearing external state.
- Full self-hosted NyxID stack in CI: rejected for this mission because the requirement is Gateway routing contract and catalog safety, not NyxID backend conformance.

## Decision 2: Treat Node Binding As Mandatory For Wallet Gateway Live Mode

**Decision**: Operator docs and evidence templates must require node-routed evidence before marking the service live. If NyxID can fall back to standard hosted proxy when no node binding exists, this Gateway deployment must treat that as unsafe for wallet signing context.

**Rationale**: The Gateway is designed to remain localhost/private while NyxID wraps typed tools. Standard hosted proxy behavior would undermine the local/private invariant and could confuse where credentials live.

**Alternatives considered**:

- Allow hosted fallback for read-only calls: rejected for this mission because the same service catalog includes wallet creation and transfer preparation/sending workflows.

## Decision 3: Use Gateway OpenAPI As The Catalog Source Of Truth

**Decision**: Catalog verification should extract operationIds from generated Gateway OpenAPI and compare them with a shared safe/forbidden contract.

**Rationale**: NyxID wraps REST/OpenAPI as MCP tools. The Gateway already has a stable OpenAPI contract and tests proving forbidden signer operations are absent. Extending that boundary is simpler and safer than adding a separate MCP catalog layer in the Gateway.

**Alternatives considered**:

- Maintain a separate NyxID catalog fixture manually: rejected because it would drift from generated OpenAPI.
- Add MCP-specific Gateway routes: rejected because NyxID should provide MCP wrapping and the Gateway should stay a REST/OpenAPI service.

## Decision 4: Distinguish Gateway Bearer Credential From Wallet Signing Credential Everywhere

**Decision**: Credential Node may inject only the Gateway HTTP bearer credential and non-sensitive NyxID identity headers. It must never receive wallet signing material, wallet password source values, raw keystore data, private key material, mnemonic material, or signer env values.

**Rationale**: The whole architecture depends on NyxID knowing how to call the Gateway without knowing how the Gateway signs. This boundary also aligns with existing Portkey runtime hardening.

**Alternatives considered**:

- Store wallet runtime env in NyxID service credentials: rejected as a critical security violation.
- Let agent supply signer inputs dynamically: rejected because the existing OpenAPI contract intentionally exposes only `prepareId` for send.

## Decision 5: Use a Shared Catalog Contract Module

**Decision**: Implement a small domain module that exports safe operationIds, forbidden operationIds, and validation helpers used by tests and scripts.

**Rationale**: The current `tests/contract/openapi.test.ts` keeps an inline operation list. A shared module reduces duplication and lets a CLI verifier and tests enforce the same rule set.

**Alternatives considered**:

- Leave operation lists only in tests: rejected because operators need a scriptable verifier.
- Put the list only in docs: rejected because docs cannot fail CI.

## Decision 6: Expand Secret Scan Coverage To Mission 3 Artifacts

**Decision**: Add the new mission contract/checklist docs to the secret scanner include paths.

**Rationale**: Live evidence templates are high-risk because operators may paste tokens or headers by accident. The scanner should cover new docs and contract artifacts.

**Alternatives considered**:

- Rely on review only: rejected because this risk is automatable.

## Open Questions

- Exact NyxID CLI flags can vary by installation. This mission will document command templates and ask operators to confirm installed CLI help during live validation.
- Real hosted audit field names may differ by NyxID deployment. Evidence will record normalized fields such as route mode, node id, service slug, trace id, and catalog operationIds while allowing deployment-specific screenshots/log references outside the repo.
