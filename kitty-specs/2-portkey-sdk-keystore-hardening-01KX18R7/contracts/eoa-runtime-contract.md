# Contract: EOA Runtime and Keystore Boundary

## Provider Mode Contract

Gateway runtime accepts an explicit EOA provider mode:

- `mock`: deterministic local/test behavior; no real signing.
- `real`: real EOA provider/signer behavior; requires complete keystore configuration.

Observable requirements:

- Health or diagnostics may expose `providerMode`.
- Health or diagnostics must not expose wallet directory secrets, wallet password, raw keystore, private key, mnemonic, Authorization, or delegation token.
- Production real mode must fail closed when required configuration is missing.

## Wallet Creation Contract

Input remains the existing `createAelfWallet` operation.

Output must contain:

- `walletId`
- `walletType`
- `baseAddress`
- `addresses.AELF`
- `addresses.tDVV`
- `active`
- `secretExported=false`

Output must not contain:

- `privateKey`
- `mnemonic`
- `walletPassword`
- `rawKeystore`
- `keystore`
- `Authorization`
- `X-NyxID-Delegation-Token`
- secret-looking 64-byte hex values

Failure behavior:

- Provider unavailable: traceable 503/retryable error.
- Provider malformed public metadata: traceable 502/non-retryable error.
- Provider response contains secret material: traceable security error; no wallet profile persisted.

## Persistence Contract

After wallet creation:

- `wallet_profiles.storage_ref` may contain only a non-sensitive reference.
- DB rows must not contain wallet secret values.
- Audit rows may record status and operation only; no raw provider payload.

## Transfer Signer Contract

Input remains the existing `sendAelfTransfer` operation:

```json
{
  "prepareId": "prep_..."
}
```

Signer must not be called unless all are true:

- Transfer intent exists for the authenticated NyxID owner.
- Approval exists and status is `APPROVED`.
- Intent and approval are not expired.
- Payload hash matches the stored intent payload.
- Intent is not already sent with a txId.

Duplicate send behavior:

- If prior txId exists, return prior txId/status.
- Do not call signer/broadcast again.

Failure behavior:

- Signer unavailable: traceable 503/retryable error.
- Signer returns invalid txId: traceable 502/retryable error.
- Signer throws before txId is available: traceable 503/retryable error and intent remains not sent.

## Test Contract

Required automated evidence:

- Unit test for real-mode config validation and redaction.
- Unit/security test for provider secret-field rejection.
- Integration test proving forbidden transfer states do not reach signer.
- Integration test proving approved transfer reaches signer once.
- Raw DB/audit scan test proving no persisted secrets.
- Contract test proving forbidden operationIds remain absent.
