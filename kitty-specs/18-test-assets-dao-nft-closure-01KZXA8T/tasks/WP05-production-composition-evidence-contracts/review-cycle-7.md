---
affected_files: []
cycle_number: 7
mission_slug: 18-test-assets-dao-nft-closure-01KZXA8T
reproduction_command:
reviewed_at: '2026-08-14T14:02:18Z'
reviewer_agent: codex:gpt-5.6-sol:implementer-ivan:orchestrator
verdict: rejected
wp_id: WP05
---

# WP05 post-approval production-composition feedback

WP06's exact-revision read-only preflight found three production defects. Fix them in WP05 with acceptance-first tests; do not work around them in WP06.

## P1 - Production DAO create capability is disabled

`buildApp()` enables DAO create only when both a `DaoCreateDescriptorSource` and a `DaoFixtureSource`/reader are injected. The shipped `src/server.ts` passes only `runtimeConfig`, so a normal production candidate composes `{ mode: "DISABLED" }` even when the reviewed DAO contracts and fixture write flag are configured.

Remediation:

- Add concrete, bounded production sources for the current tDVV DAO FileDescriptorSet and public-node DAO fixture/log readback, using configured RPC/contracts and sanitized typed errors.
- Compose them from the real server entry point without requiring test-only dependency injection.
- Keep unrelated routes available and keep DAO create fail-closed when required RPC/contracts are absent.
- Add a built/black-box production-server test proving configured production composition reaches the descriptor-bound DAO create capability; deletion of the server wiring must fail that test.

## P1 - Public ELF balance reads depend on EOA signer credentials

The production `/balances` route is backed by `PortkeyEoaAdapter`, so an address-only public `GetBalance` read returns `BALANCE_PROVIDER_UNAVAILABLE` when the managed EOA worker cannot open a signer credential. The same public MultiToken `GetBalance.call` succeeds through the built aelf-node contract-view runtime. Reading a public address must not require unlocking a signer.

Remediation:

- Route address/wallet ELF balance reads through a public-node contract-view balance provider using configured per-chain MultiToken contracts.
- Keep wallet ownership/address resolution and response validation unchanged.
- Do not read, print, copy, or persist wallet passwords, private keys, keystores, signed bytes, or raw provider responses.
- Add a production-composition test proving `/balances` succeeds with public RPC configured and no signer credential value/socket; signer-dependent create/sign/send paths must remain unavailable.

## P1 - NFT provider errors are collapsed to INTERNAL_ERROR

`NYXART-0` and `NYXARTA-0` quote attempts surface the adapter's typed `DomainReadProviderError(code="MALFORMED_RESPONSE")` as HTTP `INTERNAL_ERROR`. This destroys the only truthful external stop reason. Production eForest currently returns no usable NFT quote for the fixed fallback symbols, so the route must preserve a sanitized typed provider failure; it must not substitute an FT quote or expand the fallback list.

Remediation:

- Map `DomainReadProviderError` and the NFT quote service's typed errors to stable sanitized HTTP status/code/retriable fields.
- Preserve `MALFORMED_RESPONSE` (or the repository's explicit NFT quote typed equivalent) without provider payload/body, internal path, stack trace, or secret material.
- Add black-box route tests for malformed/non-2xx/empty NFT quote responses and a deletion-sensitive test for the typed mapping.
- Do not claim NFT quote READY unless production returns a valid NFT-bound quote for `NYXART-0` or `NYXARTA-0`.

## Required verification

- Focused tests for all three regressions, including deletion/mutation evidence.
- Complete repository tests, coverage, typecheck, lint, build, worker build, docs/catalog checks, dependency/secret/security gates, and exact-14/exact-77 contracts.
- Full 22-gate `verify:release` against temporary PostgreSQL with cleanup remaining zero.
- No live prepare, approval, sign, send, broadcast, or WP06 evidence mutation during implementation/review.

