# Quickstart: CA Guardian and Contract Allowlist Write Flow

## Local Safe Mode

Default behavior remains safe:

```bash
pnpm install --frozen-lockfile
pnpm test
pnpm test:contract
pnpm test:security
```

With default env values:

- CA wallet operations fail closed.
- Contract writes fail closed.
- Raw recover/guardian/raw contract operation IDs are absent from OpenAPI.

## Enable CA Provider Boundary

Use safe placeholders only:

```bash
PORTKEY_CA_ENABLED=true
PORTKEY_CA_PROVIDER_MODE=mock
GATEWAY_BEARER_TOKEN=local-dev-token
pnpm dev
```

Expected local behavior:

- CA public wallet profile creation returns `walletType=CA`, public CA metadata and `secretExported=false`.
- Provider outputs containing manager/private/guardian material are rejected.
- No wallet/guardian secret appears in logs, audit, DB, OpenAPI examples or test output.

## Configure Contract Allowlist

Example placeholder config:

```bash
CONTRACT_VIEW_ENABLED=true
CONTRACT_WRITE_ENABLED=true
CONTRACT_ALLOWLIST_JSON='[
  {
    "chainId": "AELF",
    "contractAddress": "ELF_CONTRACT_ALLOWED_AELF",
    "methodName": "GetBalance",
    "methodType": "view",
    "riskLevel": "LOW"
  },
  {
    "chainId": "AELF",
    "contractAddress": "ELF_CONTRACT_ALLOWED_AELF",
    "methodName": "Transfer",
    "methodType": "write",
    "riskLevel": "HIGH"
  },
  {
    "chainId": "AELF",
    "contractAddress": "ELF_CONTRACT_ALLOWED_AELF",
    "methodName": "Approve",
    "methodType": "approve",
    "riskLevel": "CRITICAL",
    "approveCapHuman": "10"
  }
]'
```

Rules:

- No wildcard contract or method.
- `Approve`-like methods require a cap.
- View entries cannot be used for write.
- Write/approve entries cannot be used for read-only view.

## Verification Commands

```bash
pnpm test
pnpm build
pnpm lint
pnpm test:contract
pnpm test:security
pnpm exec tsx scripts/verify-nyxid-catalog.ts
pnpm exec tsx scripts/audit-original-plan.ts
```

## Manual Live Evidence

Live CA recover, guardian mutation and mainnet contract write are operator-gated. If an operator runs them, commit only sanitized evidence:

```text
date:
operator:
network:
chainId:
walletId:
operationId:
allowlistEntryId:
approvalId:
txId:
resultStatus:
redactionsApplied:
```

Never commit:

```text
privateKey
mnemonic
managerKey
guardianSecret
walletPassword
rawKeystore
verificationCode
Authorization
X-NyxID-Delegation-Token
raw signed transaction
```

