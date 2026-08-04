# Quickstart: NyxID Mobile Approval Pilot

This runbook is a sanitized acceptance design. Commands and exact doctor flags will be finalized with implementation.

## 1. Prepare a dedicated Nyx profile

```bash
nyxid login --profile aelf-gateway-approval --base-url https://nyx-api.chrono-ai.fun
```

Use the same NyxID person account that is signed in on NyxID Mobile. Do not reuse the profile for concurrent interactive CLI work while Gateway is running.

## 2. Enable Mobile Push

In NyxID Mobile, register the current device and enable approval push notifications. The Gateway doctor must observe `push_enabled=true` and at least one device without printing device identifiers or tokens.

## 3. Configure Gateway

```bash
export GATEWAY_APPROVAL_PROVIDER=nyxid
export NYXID_APPROVAL_PROFILE_DIR="$HOME/.nyxid/profiles/aelf-gateway-approval"
export NYXID_APPROVAL_REQUIRE_PUSH=true
export GATEWAY_WRITE_MODE=enabled
```

Keep the existing Gateway bearer, Nyx identity/JWKS, database, node, wallet worker, and feature-flag configuration. Never place access/refresh tokens directly in `.env`.

## 4. Run migrations and doctor

```bash
pnpm db:migrate
pnpm doctor:nyxid-approval
```

Expected readiness:

- provider `nyxid`;
- profile files owner-only and session valid;
- current Nyx user matches the Gateway owner;
- Push enabled with at least one device;
- delivery worker and decision poller ready;
- ambiguous delivery count `0`;
- signer/worker and tDVV dependencies ready.

## 5. Prepare a controlled tDVV transfer

Prepare a 0.01 ELF transfer through the existing transfer endpoint or NyxID tool. Record only the returned `prepareId` and local `approvalId`; do not place wallet credentials in the request.

Expected behavior:

1. Gateway stores the immutable intent and queued external delivery.
2. NyxID Mobile receives one approval with operation, chain, amount, recipient, risk, expiry, and payload digest.
3. Gateway approval status remains pending until a verified Nyx decision is synchronized.

## 6. Approve and send

Approve on NyxID Mobile, poll the existing Gateway approval endpoint until status is approved, then call the existing send endpoint with:

```json
{"prepareId":"prep_placeholder"}
```

Mobile approval alone must not sign or broadcast. The first send returns a transaction result or in-progress response; concurrent/repeated sends must resolve to the same txId and one signed transaction.

## 7. Negative acceptance

- Prepare another controlled request and deny it in Mobile; send must fail with zero signer calls.
- Let one request expire; send must fail non-retriably.
- Stop Nyx reachability; reads stay available, writes fail closed, and local approval does not activate.
- Attempt local JSON/HTML decision on a Nyx-bound approval; expect `APPROVAL_EXTERNALLY_MANAGED`.
- Restart after simulated create uncertainty; recover one request or quarantine ambiguity, never infer approval.

## 8. Explicit local fallback

Disable writes, drain delivery/dispatch claims, set:

```bash
export GATEWAY_APPROVAL_PROVIDER=local
```

Restart Gateway. Only newly prepared approvals use local UI. Existing Nyx-bound approvals keep their original provider and cannot be approved locally.

## Acceptance Record

Capture only sanitized timestamps, stable status/error codes, readiness booleans, test command outcomes, and public tDVV transaction ID. Do not capture profile paths containing personal names, owner IDs, addresses not intentionally public, tokens, raw HTTP, tool arguments, or wallet material.
