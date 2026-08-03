---
affected_files: []
cycle_number: 2
mission_slug: 4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3
reproduction_command:
reviewed_at: '2026-07-08T19:44:19Z'
reviewer_agent: reviewer
verdict: rejected
wp_id: WP01
---

**Issue 1 (blocking): CA provider payloads containing `managerKey` do not fail closed.**

WP01 requires secret-bearing CA provider output to be rejected before response, persistence, or audit. `src/adapters/portkey-ca-adapter.ts` relies on `containsSecretMaterial(response)` at lines 65-72, but `src/domain/secret-redaction.ts` does not classify `managerKey` as a forbidden key. As a result, a provider response containing public CA fields plus `managerKey` is accepted and normalized instead of returning `CA_PROVIDER_SECRET_EXPOSURE`.

Evidence:

```bash
PATH=/Users/project-owner/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin:$PATH pnpm exec tsx -e 'import { containsSecretMaterial } from "./src/domain/secret-redaction.ts"; console.log(JSON.stringify({ managerKey: containsSecretMaterial({ managerKey: "manager-material" }), guardianSecret: containsSecretMaterial({ guardianSecret: "guardian-material" }), privateKey: containsSecretMaterial({ privateKey: "private-material" }) }));'
```

Observed:

```json
{"managerKey":false,"guardianSecret":true,"privateKey":true}
```

```bash
PATH=/Users/project-owner/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin:$PATH pnpm exec tsx -e 'import { PortkeyCaAdapter } from "./src/adapters/portkey-ca-adapter.ts"; const adapter = new PortkeyCaAdapter({ requireGatewayBearerToken:false, portkeyCaEnabled:true, contractWriteEnabled:false, contractWriteAllowlist:[], storageBackend:"sqlite" }, { async createWallet(){ return { baseAddress:"AELFBASEADDRESS1234567890", aelfAddress:"ELF_AELFBASEADDRESS1234567890_AELF", tdvvAddress:"ELF_AELFBASEADDRESS1234567890_tDVV", caHash:"ca_hash_public_1", caAddress:"ELF_AELFBASEADDRESS1234567890_AELF", storageRef:"portkey-ca://wallets/public", managerKey:"manager-material" }; }}); adapter.createWallet({ownerNyxUserId:"u"}).then((v)=>console.log(JSON.stringify({ok:true,value:v}))).catch((e)=>console.log(JSON.stringify({ok:false,code:e.code,message:e.message})));'
```

Observed:

```json
{"ok":true,"value":{"baseAddress":"AELFBASEADDRESS1234567890","aelfAddress":"ELF_AELFBASEADDRESS1234567890_AELF","tdvvAddress":"ELF_AELFBASEADDRESS1234567890_tDVV","caHash":"ca_hash_public_1","caAddress":"ELF_AELFBASEADDRESS1234567890_AELF","storageRef":"portkey-ca://wallets/public"}}
```

Expected: the adapter should reject the response with `CA_PROVIDER_SECRET_EXPOSURE` and persist nothing.

Suggested fix: extend the secret detector used by CA provider normalization to treat manager-key shaped keys, e.g. `managerKey`, `manager_key`, and related manager private material names, as forbidden. Add a regression test where the provider returns `managerKey` without any other forbidden field; that test should fail before the fix and pass after.

Commands run during review:

```bash
PATH=/Users/project-owner/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin:$PATH pnpm test -- tests/integration/wallet-balance.test.ts tests/security/wallet-response-redaction.test.ts
PATH=/Users/project-owner/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin:$PATH pnpm test:contract
PATH=/Users/project-owner/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin:$PATH pnpm test:security
PATH=/Users/project-owner/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin:$PATH pnpm lint
PATH=/Users/project-owner/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin:$PATH pnpm build
```

All listed project commands passed, but the targeted managerKey probe above exposes missing FR-002/T002 coverage.
