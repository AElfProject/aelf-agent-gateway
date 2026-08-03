# Quickstart: Credential Node Contract Verification

## Local Automated Verification

Install dependencies and run the existing quality gates:

```bash
pnpm install --frozen-lockfile
pnpm test
pnpm build
pnpm lint
pnpm test:contract
pnpm test:security
pnpm exec tsx scripts/audit-original-plan.ts
```

After implementation, also run:

```bash
pnpm exec tsx scripts/verify-nyxid-catalog.ts
```

Expected result:

- Gateway OpenAPI contains all approved operationIds.
- Forbidden signer, backup, import, delete, raw transfer, arbitrary contract, CA recover, and guardian operations are absent.
- Local Credential Node harness can reach localhost Gateway only when Gateway bearer injection is present.
- Security tests and secret scan report no credential leakage.

## Manual Hosted NyxID Verification

Manual verification requires an operator NyxID account or self-hosted NyxID deployment. Do not run this in CI.

1. Start the Gateway bound to localhost or a private interface.

   ```bash
   pnpm dev
   ```

2. Verify local endpoints.

   ```bash
   curl -fsS http://127.0.0.1:8787/health
   curl -fsS http://127.0.0.1:8787/openapi.json
   ```

3. Register or confirm the Credential Node using the installed NyxID CLI help as the final syntax source.

   ```bash
   nyxid node register --token NODE_REGISTRATION_TOKEN_FROM_CONSOLE --url wss://NYXID_HOST/api/v1/nodes/ws
   nyxid node list
   ```

4. Register the custom service through the node.

   ```bash
   nyxid service add --custom \
     --slug aelf-wallet-gateway \
     --label "aelf Wallet Gateway" \
     --endpoint-url "http://127.0.0.1:8787" \
     --openapi-spec-url "http://127.0.0.1:8787/openapi.json" \
     --auth-method bearer \
     --auth-key-name "Authorization" \
     --credential-env GATEWAY_TOKEN_NAME \
     --via-node NODE_ID_REDACTED
   ```

5. Confirm the NyxID catalog lists only approved Gateway operationIds.

6. Invoke a read-only Gateway tool through the configured MCP client and confirm the Gateway response includes a traceId.

7. Confirm NyxID audit or node logs show node-routed behavior with sanitized node id evidence.

8. Fill the evidence template from `contracts/nyxid-credential-node-contract.md` using redacted values only.

## Secret Review Before Commit

Before committing live evidence:

- Remove real node registration tokens, node auth tokens, node signing secrets, Gateway bearer values, delegation values, wallet passwords, private material, mnemonic material, raw keystore data, and signer env values.
- Prefer redacted identifiers such as `node-...-last4`.
- Run `pnpm test:security`.
- If any scanner finding appears, do not bypass it. Redact the artifact first.

## Rollback

If hosted routing fails:

1. Leave Gateway bound locally/private.
2. Disable or remove the NyxID custom service binding.
3. Stop the Credential Node daemon if it is unhealthy.
4. Keep wallet material intact; do not delete keystore files as a routing rollback step.
5. Continue using local Gateway verification until node route health is restored.
