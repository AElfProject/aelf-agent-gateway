# Quickstart: 7.CA Recover and Guardian Governed Flow

**Mission**: `7-ca-recover-guardian-governed-flow-01KX2T93`  
**Date**: 2026-07-09

## Default Safety Posture

CA recover and guardian mutation remain disabled unless both operator policy and provider seams are configured.

```bash
PORTKEY_CA_ENABLED=true
PORTKEY_CA_RECOVERY_ENABLED=false
PORTKEY_CA_GUARDIAN_MUTATION_ENABLED=false
```

Expected disabled behavior:

```bash
curl -s -X POST http://localhost:8787/ca/recover/prepare \
  -H "Authorization: Bearer $GATEWAY_BEARER_TOKEN" \
  -H "X-NyxID-User-ID: nyx_alice" \
  -H "Content-Type: application/json" \
  -d '{"fromWalletId":"wlt_ca","chainId":"AELF","recoverTarget":{"type":"manager","identifier":"ELF_PUBLIC_MANAGER_AELF"}}'
```

Response should be a 403 error with `CA_RECOVERY_DISABLED`.

## Local Mocked Provider Flow

Use mocked provider tests for automated validation. CI must not require real CA credentials, guardian secrets, verification codes or funds.

```bash
pnpm test -- tests/integration/ca-operation-prepare-send.test.ts
pnpm test -- tests/security/ca-operation-redaction.test.ts
pnpm test -- tests/contract/nyxid-catalog.test.ts
```

## Recover Prepare / Approve / Send

With policy enabled and an operator-controlled provider seam configured:

```bash
PORTKEY_CA_ENABLED=true
PORTKEY_CA_RECOVERY_ENABLED=true
pnpm dev
```

Prepare:

```bash
curl -s -X POST http://localhost:8787/ca/recover/prepare \
  -H "Authorization: Bearer $GATEWAY_BEARER_TOKEN" \
  -H "X-NyxID-User-ID: nyx_alice" \
  -H "Content-Type: application/json" \
  -d '{
    "fromWalletId": "wlt_ca",
    "chainId": "AELF",
    "recoverTarget": {
      "type": "manager",
      "identifier": "ELF_PUBLIC_MANAGER_AELF"
    },
    "reason": "Replace lost manager with operator-approved public manager"
  }'
```

Open the returned `approvalUrl`, approve locally, then send:

```bash
curl -s -X POST http://localhost:8787/ca/recover/send \
  -H "Authorization: Bearer $GATEWAY_BEARER_TOKEN" \
  -H "X-NyxID-User-ID: nyx_alice" \
  -H "Content-Type: application/json" \
  -d '{"prepareId":"prep_example"}'
```

## Guardian Mutation Prepare / Approve / Send

```bash
PORTKEY_CA_ENABLED=true
PORTKEY_CA_GUARDIAN_MUTATION_ENABLED=true
pnpm dev
```

Prepare:

```bash
curl -s -X POST http://localhost:8787/ca/guardians/prepare \
  -H "Authorization: Bearer $GATEWAY_BEARER_TOKEN" \
  -H "X-NyxID-User-ID: nyx_alice" \
  -H "Content-Type: application/json" \
  -d '{
    "fromWalletId": "wlt_ca",
    "chainId": "AELF",
    "action": "add",
    "guardian": {
      "type": "email",
      "identifier": "guardian-public-hash-or-redacted-email"
    },
    "reason": "Add owner-approved recovery guardian"
  }'
```

Approve locally, then send:

```bash
curl -s -X POST http://localhost:8787/ca/guardians/send \
  -H "Authorization: Bearer $GATEWAY_BEARER_TOKEN" \
  -H "X-NyxID-User-ID: nyx_alice" \
  -H "Content-Type: application/json" \
  -d '{"prepareId":"prep_example"}'
```

## Forbidden Inputs

Requests must fail closed if any input includes these fields or values:

- `privateKey`
- `mnemonic`
- `rawKeystore`
- `walletPassword`
- `managerKey`
- `managerPrivate`
- `guardianSecret`
- `guardianRecoverySecret`
- `verificationCode`
- `authorization`
- `providerSecret`
- raw signed transaction material

## Verification Gate

Before accepting Mission 7:

```bash
pnpm test
pnpm build
pnpm lint
pnpm test:contract
pnpm test:security
pnpm exec tsx scripts/verify-nyxid-catalog.ts
pnpm exec tsx scripts/audit-original-plan.ts
```

## Live Evidence Boundary

Real hosted/mainnet CA recover or guardian mutation is not part of CI. Operators may collect sanitized live evidence separately, but it must not include wallet credentials, guardian secrets, verification codes, raw provider payloads or raw signed transactions.
