# Data Model: 0.2.0 Production Closure

## Existing Aggregate Boundaries

- `wallet_profiles` remains the public ACTIVE wallet record.
- `tx_intents` remains the immutable prepared business intent and public chain result.
- `approval_events` remains the human decision record.
- `audit_events` remains sanitized operational evidence.
- New provisioning, CA authorization and dispatch lifecycles are separate aggregates with explicit references to existing rows.

## Wallet Provision

```ts
type WalletProvisionStatus =
  | "PENDING"
  | "AUTH_REQUIRED"
  | "PROVISIONING"
  | "ACTIVE"
  | "FAILED";

interface WalletProvision {
  id: string;
  ownerNyxUserId: string;
  walletType: "EOA" | "CA";
  label: string | null;
  idempotencyKey: string;
  payloadHash: string;
  status: WalletProvisionStatus;
  walletId: string | null;
  providerRef: string | null;
  maskedIdentifier: string | null;
  errorCode: string | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}
```

Database rules:

- Primary key `id`.
- Unique `(owner_nyx_user_id, idempotency_key)`.
- Index `(owner_nyx_user_id, status)`.
- `payload_hash` binds walletType, normalized label and CA public onboarding input.
- `provider_ref` is opaque and secret-scanned; no keystore path, email, key or token may be stored.
- `wallet_id` is non-null only for ACTIVE and references `wallet_profiles`.
- Retry with same key/different payload returns `IDEMPOTENCY_PAYLOAD_MISMATCH`.

Transitions:

```text
PENDING -> PROVISIONING -> ACTIVE
PENDING -> AUTH_REQUIRED -> PROVISIONING -> ACTIVE
PENDING|AUTH_REQUIRED|PROVISIONING -> FAILED
FAILED -> PROVISIONING only when the failure is explicitly retriable and worker returns the same providerRef
```

## CA Authorization Session

```ts
type CaAuthPurpose = "WALLET_CREATE" | "INTENT_SEND";
type CaAuthSessionStatus =
  | "CHALLENGE_REQUIRED"
  | "PROOF_PENDING"
  | "READY"
  | "CONSUMED"
  | "EXPIRED"
  | "FAILED";

interface CaAuthSession {
  id: string;
  ownerNyxUserId: string;
  purpose: CaAuthPurpose;
  targetId: string;
  walletId: string | null;
  chainId: "AELF" | "tDVV";
  payloadHash: string;
  idempotencyKey: string;
  providerSessionRef: string;
  status: CaAuthSessionStatus;
  requiredProofs: number;
  acceptedProofs: number;
  maskedGuardiansJson: string;
  expiresAt: Date;
  consumedAt: Date | null;
  errorCode: string | null;
  createdAt: Date;
  updatedAt: Date;
}
```

Database rules:

- Unique `(owner_nyx_user_id, idempotency_key)` and `(owner_nyx_user_id, purpose, target_id)` for non-terminal sessions.
- WALLET_CREATE target must be an owner-scoped CA wallet provision.
- INTENT_SEND target must be an owner-scoped prepared intent whose wallet type is CA.
- `payload_hash` copies the provision/intent immutable hash; send rejects mismatch.
- `masked_guardians_json` may include opaque guardian refs, display mask, type and verifier options only.
- Verification code, raw verification document, guardian proof and manager key are prohibited columns.
- READY may transition to CONSUMED once, in the same transaction that claims a CA dispatch or finalizes CA registration.

Transitions:

```text
CHALLENGE_REQUIRED -> PROOF_PENDING -> READY -> CONSUMED
CHALLENGE_REQUIRED|PROOF_PENDING|READY -> EXPIRED
CHALLENGE_REQUIRED|PROOF_PENDING -> FAILED
```

## Transaction Dispatch

```ts
type TxDispatchState =
  | "CLAIMED"
  | "SIGNED"
  | "SUBMITTED"
  | "FAILED"
  | "UNKNOWN";

interface TxDispatch {
  prepareId: string;
  ownerNyxUserId: string;
  walletId: string;
  walletType: "EOA" | "CA";
  operation: "TRANSFER" | "CONTRACT_WRITE" | "CA_RECOVER" | "CA_GUARDIAN_MUTATION";
  chainId: "AELF" | "tDVV";
  payloadHash: string;
  state: TxDispatchState;
  workerDispatchRef: string;
  txId: string | null;
  signedDigest: string | null;
  attemptCount: number;
  lastErrorCode: string | null;
  claimedAt: Date;
  signedAt: Date | null;
  submittedAt: Date | null;
  updatedAt: Date;
}
```

Database rules:

- `prepare_id` is the primary key and references `tx_intents`.
- Unique `worker_dispatch_ref`.
- Index `(state, updated_at)` for bounded reconciliation.
- No raw signed transaction, nonce, journal encryption key or provider payload is stored.
- `tx_id` and `signed_digest` are public integrity metadata; a retry must match both.
- UNKNOWN is terminal for automatic execution and makes write readiness false.

Transitions:

```text
CLAIMED -> SIGNED -> SUBMITTED
CLAIMED|SIGNED -> FAILED (only definitive pre-submit failure)
CLAIMED|SIGNED -> UNKNOWN (ambiguous/corrupt state; operator required)
SUBMITTED -> SUBMITTED (idempotent result only)
```

## Worker Journal

The worker journal is not part of the Gateway repository bundle.

```ts
interface WorkerDispatchJournalRecord {
  dispatchRef: string;
  prepareId: string;
  payloadHash: string;
  walletRef: string;
  operation: string;
  chainId: "AELF" | "tDVV";
  txId: string;
  signedDigest: string;
  encryptedSignedTransaction: {
    version: 1;
    nonce: string;
    ciphertext: string;
    authTag: string;
  };
  state: "SIGNED" | "SUBMITTED";
  createdAt: string;
  submittedAt?: string;
}
```

Rules:

- Journal key is resolved from an environment reference; never stored in journal/config output.
- Signed bytes are produced once per dispatchRef and encrypted before the RPC returns.
- `submitDispatch` decrypts the existing bytes and calls chain send; it never rebuilds or signs.
- Repeated submit returns the same txId. Node duplicate/already-known responses normalize as submitted for that txId.
- Payload hash or prepareId mismatch is a non-retriable integrity failure.

## Atomic Repository Operations

```ts
interface GatewayUnitOfWork {
  createIntentWithApproval(input: CreateIntentWithApprovalInput): Promise<{
    intent: TxIntent;
    approval: ApprovalEvent;
  }>;

  decideApprovalAndIntent(input: DecideApprovalInput): Promise<{
    intent: TxIntent;
    approval: ApprovalEvent;
  }>;

  createOrGetWalletProvision(input: CreateWalletProvisionInput): Promise<WalletProvision>;

  finalizeWalletProvision(input: FinalizeWalletProvisionInput): Promise<{
    provision: WalletProvision;
    wallet: WalletProfile;
  }>;

  claimDispatch(input: ClaimDispatchInput): Promise<
    | { outcome: "CLAIMED"; dispatch: TxDispatch }
    | { outcome: "EXISTING"; dispatch: TxDispatch }
  >;

  markDispatchSigned(input: MarkDispatchSignedInput): Promise<TxDispatch>;
  markDispatchSubmitted(input: MarkDispatchSubmittedInput): Promise<{
    dispatch: TxDispatch;
    intent: TxIntent;
  }>;

  consumeCaSessionAndClaimDispatch(input: ClaimCaDispatchInput): Promise<{
    session: CaAuthSession;
    dispatch: TxDispatch;
  }>;
}
```

SQLite uses one connection and `BEGIN IMMEDIATE` for write transactions. PostgreSQL uses a transaction plus conditional insert/update and row locks where required. Both implementations expose identical contract behavior.

## Public DTOs

### Wallet Provision Response

```ts
interface WalletProvisionPublic {
  provisioningId: string;
  walletType: "EOA" | "CA";
  status: WalletProvisionStatus;
  walletId?: string;
  authSessionId?: string;
  maskedIdentifier?: string;
  expiresAt: string;
}
```

No `providerRef`, `storageRef`, error details or secret fields are public.

### CA Authorization Status

```ts
interface CaAuthSessionPublic {
  sessionId: string;
  purpose: CaAuthPurpose;
  targetId: string;
  chainId: "AELF" | "tDVV";
  status: CaAuthSessionStatus;
  requiredProofs: number;
  acceptedProofs: number;
  ready: boolean;
  guardians: Array<{
    guardianRef: string;
    type: string;
    display: string;
    verifierOptions: Array<{ verifierId: string; name: string }>;
  }>;
  expiresAt: string;
}
```

### Send In-Progress Response

```ts
interface SendInProgressPublic {
  prepareId: string;
  chainId: "AELF" | "tDVV";
  status: "SEND_IN_PROGRESS";
  retryAfterSeconds: number;
}
```

## Configuration Models

```ts
interface NyxIdIdentityConfig {
  mode: "jwt" | "trusted_headers";
  jwksUrl?: string;
  issuer?: string;
  audience?: string;
  requiredDelegationScope?: string;
  adminSubjectIds: ReadonlySet<string>;
}

interface ProviderWorkerConfig {
  mode: "disabled" | "managed" | "external";
  command: string;
  args: readonly string[];
  socketPath: string;
  dataDir: string;
  journalKeySource: `env:${string}`;
  startupTimeoutMs: number;
  requestTimeoutMs: number;
}

interface ChainRpcConfig {
  AELF: string;
  tDVV: string;
  legacyMultiChainProxy: boolean;
}

type GatewayWriteMode = "enabled" | "disabled";
```

Production validation:

- `identity.mode` must be `jwt` with all JWT fields.
- Worker enabled capabilities require managed/external healthy worker and valid journal key source.
- AELF/tDVV write capability requires distinct RPC URLs unless legacy multi-chain proxy is explicitly true.
- `trusted_headers` requires non-production and loopback Gateway host.
- Write mode defaults to disabled when production signer/auth readiness is incomplete.

## Retention and Cleanup

- Terminal wallet provisions: retain for audit/idempotency; bounded admin cleanup may remove only expired FAILED rows after policy retention.
- CA sessions: masked Gateway row retained for audit; worker proof material securely deleted after CONSUMED/EXPIRED plus bounded grace period.
- Dispatch rows and worker signed journal: retain through transaction finality and configured audit period; cleanup must never remove UNKNOWN automatically.
- Cleanup jobs operate in bounded batches and emit sanitized metrics/audit events.
