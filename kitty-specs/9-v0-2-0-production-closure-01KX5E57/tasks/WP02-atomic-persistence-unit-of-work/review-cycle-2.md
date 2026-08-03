---
affected_files: []
cycle_number: 2
mission_slug: 9-v0-2-0-production-closure-01KX5E57
reproduction_command:
reviewed_at: '2026-07-10T11:25:07Z'
reviewer_agent: unknown
verdict: rejected
wp_id: WP02
---

---
affected_files:
  - src/db/repositories/wallet-provision-repository.ts
  - src/db/postgres-client.ts
  - src/db/repositories/ca-auth-session-repository.ts
  - src/db/repositories/tx-dispatch-repository.ts
  - tests/integration/repository-contract.test.ts
  - tests/integration/postgres-repository-contract.test.ts
cycle_number: 1
mission_slug: 9-v0-2-0-production-closure-01KX5E57
reproduction_command: pnpm exec vitest run tests/unit/unit-of-work.test.ts tests/integration/repository-contract.test.ts tests/integration/postgres-repository-contract.test.ts
reviewed_at: '2026-07-10T11:30:00Z'
reviewer_agent: codex/reviewer-renata
verdict: rejected
wp_id: WP02
---

## Verdict: Changes requested

The atomic transaction and rollback design is sound, and the targeted suite passes (13 passed, 3 live-Postgres cases skipped because `GATEWAY_POSTGRES_TEST_DSN` is not configured). Two persistence-boundary defects violate the owner-isolation and zero-secret requirements, so WP02 is not ready for approval.

### 1. ACTIVE provisioning can link a wallet owned by another NyxID subject

Both SQLite and Postgres `walletProvisions.transition` scope the provision row by `owner_nyx_user_id`, but they only rely on the `wallet_id` foreign key for the wallet being attached. A caller can therefore transition an owner-A provision to `ACTIVE` with an owner-B wallet ID; a same-owner wallet of the wrong `walletType` is likewise accepted. The resulting row passes all current repository checks and permanently violates the ownership/type invariant.

Reproduced against the built SQLite repository:

```json
{"outcome":"UPDATED","provision":{"ownerNyxUserId":"owner-a","walletId":"w_other"}}
```

Required remediation:

- Make the `ACTIVE` transition atomically require a wallet whose `ownerNyxUserId` and `walletType` match the provision in both SQLite and Postgres.
- Preserve the current conditional-transition behavior: an invalid linkage must not mutate the provision, and concurrent state changes must still return the documented mismatch result.
- Add shared repository-contract coverage for cross-owner, wrong-wallet-type, missing-wallet, and valid linkage cases on SQLite and the Postgres contract surface.
- Add a mutation/deletion-resistant assertion that proves no `ACTIVE` row can retain the rejected wallet ID.

### 2. Masked identifiers and opaque references admit clear identifiers and local paths

The current masking check accepts any value containing `*`. Consequently, a clear guardian email with a decorative trailing star (`owner@example.invalid*`) passes both `assertMaskedGuardiansJson` and the general masked-identifier rule. The opaque-reference validator also accepts path-bearing values such as `file:///Users/operator/.wallet/keystore.json`; `workerDispatchRef` uses the even broader metadata validator. These values contradict the frozen data-model rule that provider/session/worker references are opaque and that clear guardian identifiers or keystore paths never enter Gateway persistence.

Reproduced directly against the exported validators:

```text
guardian: ACCEPTED
path: ACCEPTED
```

Required remediation:

- Replace the `contains("*")` test with semantic email/phone masking validation that rejects an otherwise clear identifier plus decorative mask characters.
- Enforce a bounded opaque-reference grammar for `providerRef`, `providerSessionRef`, guardian/verifier references, and `workerDispatchRef`; reject URI schemes, slash/backslash paths, traversal tokens, JSON payloads, email addresses, credentials, and known secret forms.
- Keep backend behavior aligned between SQLite and Postgres by validating before either write path.
- Add regression cases for clear-email-plus-star, clear-phone-plus-star, `file://` and absolute/relative paths, while retaining valid opaque handles and genuinely masked displays.

### Anti-pattern checklist

- Dead code / unused implementation: pass for WP02; service wiring is explicitly owned by WP03 T013.
- Synthetic passing tests: pass; transaction and rollback tests exercise real repositories.
- Silent empty fallback: pass; empty recovery filters intentionally return an empty collection.
- Requirement coverage: fail on owner isolation and zero-secret persistence constraints described above.
- Frozen API/worker contracts: pass; no public contract drift found.
- Locked decisions: fail because opaque references currently permit the explicitly forbidden keystore-path class.
- Shared ownership and concurrent transaction boundaries: pass for the reviewed UoW implementation.
- Production fragility: pass within WP02 scope; mandatory live Postgres execution remains a WP08 release gate.

The WP handoff metadata retained the implementer profile instead of naming an independent reviewer. This review was nevertheless performed under the loaded `reviewer-renata` profile; correct the handoff metadata on the next cycle so provenance is explicit.
