import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex
} from "drizzle-orm/sqlite-core";

export const walletTypes = ["EOA", "CA"] as const;
export const chainIds = ["AELF", "tDVV"] as const;
export const domainTxOperations = [
  "AWAKEN_SWAP_APPROVE",
  "AWAKEN_SWAP",
  "DAO_PROPOSAL_CREATE",
  "DAO_VOTE",
  "NFT_COLLECTION_CREATE_APPROVE",
  "NFT_COLLECTION_CREATE",
  "NFT_ITEM_CREATE",
  "NFT_LIST_APPROVE",
  "NFT_LIST",
  "NFT_BUY_APPROVE",
  "NFT_BUY",
  "NFT_TRANSFER",
  "TOKEN_SEED_PAYMENT_APPROVE",
  "TOKEN_SEED_PURCHASE",
  "TOKEN_SEED_APPROVE",
  "TOKEN_CREATE",
  "TOKEN_ISSUE"
] as const;
export const fixtureFoundationTxOperations = [
  "DAO_CREATE",
  "NFT_SEED_PAYMENT_APPROVE"
] as const;
export const persistedDomainTxOperations = [
  ...domainTxOperations,
  ...fixtureFoundationTxOperations
] as const;
export const txOperations = [
  "TRANSFER",
  "CONTRACT_WRITE",
  "APPROVE",
  "CA_RECOVER",
  "CA_GUARDIAN_MUTATION",
  ...domainTxOperations
] as const;
export const persistedTxOperations = [
  ...txOperations,
  ...fixtureFoundationTxOperations
] as const;
export const txIntentStatuses = [
  "PENDING_APPROVAL",
  "APPROVED",
  "DENIED",
  "EXPIRED",
  "SENT",
  "TX_PENDING",
  "CONFIRMED",
  "FAILED"
] as const;
export const riskLevels = ["LOW", "MEDIUM", "HIGH", "CRITICAL", "FORBIDDEN"] as const;
export const approvalChannels = ["LOCAL", "NYXID", "MOBILE"] as const;
export const approvalProviderKinds = ["LOCAL", "NYXID"] as const;
export const approvalStatuses = ["PENDING", "APPROVED", "DENIED", "EXPIRED"] as const;
export const walletProvisionStatuses = ["PENDING", "AUTH_REQUIRED", "PROVISIONING", "ACTIVE", "FAILED"] as const;
export const caAuthPurposes = ["WALLET_CREATE", "INTENT_SEND"] as const;
export const caAuthSessionStatuses = [
  "CHALLENGE_REQUIRED",
  "PROOF_PENDING",
  "READY",
  "CONSUMED",
  "EXPIRED",
  "FAILED"
] as const;
export const txDispatchOperations = [
  "TRANSFER",
  "CONTRACT_WRITE",
  "CA_RECOVER",
  "CA_GUARDIAN_MUTATION",
  ...domainTxOperations
] as const;
export const persistedTxDispatchOperations = [
  ...txDispatchOperations,
  ...fixtureFoundationTxOperations
] as const;
export const domainWorkflowStages = ["PREREQUISITE", "TARGET"] as const;
export const txDispatchStates = ["CLAIMED", "SIGNED", "SUBMITTED", "FAILED", "UNKNOWN"] as const;

export type WalletType = (typeof walletTypes)[number];
export type ChainId = (typeof chainIds)[number];
export type TxOperation = (typeof txOperations)[number];
export type PersistedTxOperation = (typeof persistedTxOperations)[number];
export type DomainTxOperation = (typeof domainTxOperations)[number];
export type FixtureFoundationTxOperation = (typeof fixtureFoundationTxOperations)[number];
export type PersistedDomainTxOperation = (typeof persistedDomainTxOperations)[number];
export type DomainWorkflowStage = (typeof domainWorkflowStages)[number];
export type TxIntentStatus = (typeof txIntentStatuses)[number];
export type RiskLevel = (typeof riskLevels)[number];
export type ApprovalChannel = (typeof approvalChannels)[number];
export type ApprovalProviderKind = (typeof approvalProviderKinds)[number];
export type ApprovalStatus = (typeof approvalStatuses)[number];
export type WalletProvisionStatus = (typeof walletProvisionStatuses)[number];
export type CaAuthPurpose = (typeof caAuthPurposes)[number];
export type CaAuthSessionStatus = (typeof caAuthSessionStatuses)[number];
export type TxDispatchOperation = (typeof txDispatchOperations)[number];
export type PersistedTxDispatchOperation = (typeof persistedTxDispatchOperations)[number];
export type TxDispatchState = (typeof txDispatchStates)[number];

export const walletProfiles = sqliteTable(
  "wallet_profiles",
  {
    id: text("id").primaryKey(),
    ownerNyxUserId: text("owner_nyx_user_id").notNull(),
    walletType: text("wallet_type").notNull().$type<WalletType>(),
    label: text("label"),
    baseAddress: text("base_address").notNull(),
    aelfAddress: text("aelf_address"),
    tdvvAddress: text("tdvv_address"),
    caHash: text("ca_hash"),
    caAddress: text("ca_address"),
    storageRef: text("storage_ref").notNull(),
    active: integer("active", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull()
  },
  (table) => [
    index("wallet_profiles_owner_idx").on(table.ownerNyxUserId),
    uniqueIndex("wallet_profiles_one_active_per_owner_idx")
      .on(table.ownerNyxUserId)
      .where(sql`${table.active} = 1`),
    check("wallet_profiles_wallet_type_check", sql`${table.walletType} IN ('EOA', 'CA')`),
    check(
      "wallet_profiles_aelf_address_check",
      sql`${table.aelfAddress} IS NULL OR ${table.aelfAddress} LIKE 'ELF_%_AELF'`
    ),
    check(
      "wallet_profiles_tdvv_address_check",
      sql`${table.tdvvAddress} IS NULL OR ${table.tdvvAddress} LIKE 'ELF_%_tDVV'`
    )
  ]
);

export const walletProvisions = sqliteTable(
  "wallet_provisions",
  {
    id: text("id").primaryKey(),
    ownerNyxUserId: text("owner_nyx_user_id").notNull(),
    walletType: text("wallet_type").notNull().$type<WalletType>(),
    label: text("label"),
    idempotencyKey: text("idempotency_key").notNull(),
    payloadHash: text("payload_hash").notNull(),
    status: text("status").notNull().$type<WalletProvisionStatus>(),
    walletId: text("wallet_id").references(() => walletProfiles.id, { onDelete: "restrict" }),
    providerRef: text("provider_ref"),
    maskedIdentifier: text("masked_identifier"),
    errorCode: text("error_code"),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull()
  },
  (table) => [
    uniqueIndex("wallet_provisions_owner_idempotency_idx").on(table.ownerNyxUserId, table.idempotencyKey),
    index("wallet_provisions_owner_status_idx").on(table.ownerNyxUserId, table.status),
    index("wallet_provisions_status_updated_idx").on(table.status, table.updatedAt),
    check("wallet_provisions_wallet_type_check", sql`${table.walletType} IN ('EOA', 'CA')`),
    check(
      "wallet_provisions_status_check",
      sql`${table.status} IN ('PENDING', 'AUTH_REQUIRED', 'PROVISIONING', 'ACTIVE', 'FAILED')`
    ),
    check(
      "wallet_provisions_active_wallet_check",
      sql`(${table.status} = 'ACTIVE' AND ${table.walletId} IS NOT NULL) OR (${table.status} <> 'ACTIVE' AND ${table.walletId} IS NULL)`
    )
  ]
);

function createTxIntentsTable<
  Operation extends PersistedTxOperation,
  DomainOperation extends PersistedDomainTxOperation
>() {
  return sqliteTable(
    "tx_intents",
    {
      id: text("id").primaryKey(),
      ownerNyxUserId: text("owner_nyx_user_id").notNull(),
      walletId: text("wallet_id")
        .notNull()
        .references(() => walletProfiles.id, { onDelete: "restrict" }),
      operation: text("operation").notNull().$type<Operation>(),
      chainId: text("chain_id").notNull().$type<ChainId>(),
      fromAddress: text("from_address").notNull(),
      toAddress: text("to_address"),
      symbol: text("symbol"),
      humanAmount: text("human_amount"),
      rawAmount: text("raw_amount"),
      memo: text("memo"),
      payloadHash: text("payload_hash").notNull(),
      idempotencyKey: text("idempotency_key"),
      status: text("status").notNull().$type<TxIntentStatus>(),
      riskLevel: text("risk_level").notNull().$type<RiskLevel>(),
      estimatedFeeJson: text("estimated_fee_json"),
      domainKind: text("domain_kind").$type<DomainOperation>(),
      workflowId: text("workflow_id"),
      workflowStage: text("workflow_stage").$type<DomainWorkflowStage>(),
      domainPayloadJson: text("domain_payload_json"),
      providerSnapshotJson: text("provider_snapshot_json"),
      summaryJson: text("summary_json"),
      approvalId: text("approval_id"),
      expiresAt: text("expires_at").notNull(),
      txId: text("tx_id"),
      errorCode: text("error_code"),
      errorMessage: text("error_message"),
      createdAt: text("created_at").notNull(),
      updatedAt: text("updated_at").notNull()
    },
    (table) => [
      index("tx_intents_owner_idx").on(table.ownerNyxUserId),
      index("tx_intents_wallet_idx").on(table.walletId),
      uniqueIndex("tx_intents_owner_idempotency_key_idx")
        .on(table.ownerNyxUserId, table.idempotencyKey)
        .where(sql`${table.idempotencyKey} IS NOT NULL`),
      uniqueIndex("tx_intents_nft_collection_target_workflow_idx")
        .on(table.ownerNyxUserId, table.workflowId)
        .where(
          sql`${table.operation} = 'NFT_COLLECTION_CREATE' AND ${table.workflowStage} = 'TARGET' AND ${table.workflowId} IS NOT NULL`
        ),
      uniqueIndex("tx_intents_token_target_workflow_idx")
        .on(table.ownerNyxUserId, table.workflowId, table.operation)
        .where(
          sql`${table.operation} IN ('TOKEN_SEED_PURCHASE', 'TOKEN_CREATE', 'TOKEN_ISSUE') AND ${table.workflowStage} = 'TARGET' AND ${table.workflowId} IS NOT NULL`
        ),
      uniqueIndex("tx_intents_fixture_workflow_operation_idx")
        .on(table.ownerNyxUserId, table.workflowId, table.operation)
        .where(
          sql`${table.operation} IN ('DAO_CREATE', 'NFT_SEED_PAYMENT_APPROVE') AND ${table.workflowId} IS NOT NULL`
        ),
      check(
        "tx_intents_operation_check",
        sql`${table.operation} IN ('TRANSFER', 'CONTRACT_WRITE', 'APPROVE', 'CA_RECOVER', 'CA_GUARDIAN_MUTATION', 'AWAKEN_SWAP_APPROVE', 'AWAKEN_SWAP', 'DAO_CREATE', 'DAO_PROPOSAL_CREATE', 'DAO_VOTE', 'NFT_COLLECTION_CREATE_APPROVE', 'NFT_COLLECTION_CREATE', 'NFT_ITEM_CREATE', 'NFT_LIST_APPROVE', 'NFT_LIST', 'NFT_BUY_APPROVE', 'NFT_BUY', 'NFT_TRANSFER', 'NFT_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PURCHASE', 'TOKEN_SEED_APPROVE', 'TOKEN_CREATE', 'TOKEN_ISSUE')`
      ),
      check(
        "tx_intents_domain_metadata_check",
        sql`(${table.operation} NOT IN ('AWAKEN_SWAP_APPROVE', 'AWAKEN_SWAP', 'DAO_CREATE', 'DAO_PROPOSAL_CREATE', 'DAO_VOTE', 'NFT_COLLECTION_CREATE_APPROVE', 'NFT_COLLECTION_CREATE', 'NFT_ITEM_CREATE', 'NFT_LIST_APPROVE', 'NFT_LIST', 'NFT_BUY_APPROVE', 'NFT_BUY', 'NFT_TRANSFER', 'NFT_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PURCHASE', 'TOKEN_SEED_APPROVE', 'TOKEN_CREATE', 'TOKEN_ISSUE') AND ${table.domainKind} IS NULL AND ${table.workflowId} IS NULL AND ${table.workflowStage} IS NULL AND ${table.domainPayloadJson} IS NULL AND ${table.providerSnapshotJson} IS NULL AND ${table.summaryJson} IS NULL) OR (${table.domainKind} = ${table.operation} AND ${table.domainKind} IN ('AWAKEN_SWAP_APPROVE', 'AWAKEN_SWAP', 'DAO_CREATE', 'DAO_PROPOSAL_CREATE', 'DAO_VOTE', 'NFT_COLLECTION_CREATE_APPROVE', 'NFT_COLLECTION_CREATE', 'NFT_ITEM_CREATE', 'NFT_LIST_APPROVE', 'NFT_LIST', 'NFT_BUY_APPROVE', 'NFT_BUY', 'NFT_TRANSFER', 'NFT_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PURCHASE', 'TOKEN_SEED_APPROVE', 'TOKEN_CREATE', 'TOKEN_ISSUE') AND ${table.workflowStage} IN ('PREREQUISITE', 'TARGET') AND ${table.domainPayloadJson} IS NOT NULL AND ${table.providerSnapshotJson} IS NOT NULL AND ${table.summaryJson} IS NOT NULL)`
      ),
      check(
        "tx_intents_prerequisite_workflow_check",
        sql`${table.workflowStage} IS NULL OR ${table.workflowStage} <> 'PREREQUISITE' OR ${table.workflowId} IS NOT NULL`
      ),
      check("tx_intents_chain_id_check", sql`${table.chainId} IN ('AELF', 'tDVV')`),
      check(
        "tx_intents_status_check",
        sql`${table.status} IN ('PENDING_APPROVAL', 'APPROVED', 'DENIED', 'EXPIRED', 'SENT', 'TX_PENDING', 'CONFIRMED', 'FAILED')`
      ),
      check(
        "tx_intents_risk_level_check",
        sql`${table.riskLevel} IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'FORBIDDEN')`
      )
    ]
  );
}

export const persistedTxIntents = createTxIntentsTable<
  PersistedTxOperation,
  PersistedDomainTxOperation
>();
export const txIntents = createTxIntentsTable<TxOperation, DomainTxOperation>();

export const approvalEvents = sqliteTable(
  "approval_events",
  {
    id: text("id").primaryKey(),
    txIntentId: text("tx_intent_id")
      .notNull()
      .references(() => txIntents.id, { onDelete: "cascade" }),
    approverNyxUserId: text("approver_nyx_user_id").notNull(),
    provider: text("provider").notNull().default("LOCAL").$type<ApprovalProviderKind>(),
    channel: text("channel").notNull().$type<ApprovalChannel>(),
    status: text("status").notNull().$type<ApprovalStatus>(),
    approvedAt: text("approved_at"),
    deniedAt: text("denied_at"),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull()
  },
  (table) => [
    uniqueIndex("approval_events_tx_intent_idx").on(table.txIntentId),
    index("approval_events_status_idx").on(table.status),
    check("approval_events_channel_check", sql`${table.channel} IN ('LOCAL', 'NYXID', 'MOBILE')`),
    check("approval_events_provider_check", sql`${table.provider} IN ('LOCAL', 'NYXID')`),
    check("approval_events_status_check", sql`${table.status} IN ('PENDING', 'APPROVED', 'DENIED', 'EXPIRED')`)
  ]
);

export const externalApprovalDeliveries = sqliteTable(
  "external_approval_deliveries",
  {
    id: text("id").primaryKey(),
    approvalId: text("approval_id").notNull().references(() => approvalEvents.id, { onDelete: "restrict" }),
    txIntentId: text("tx_intent_id").notNull().references(() => txIntents.id, { onDelete: "restrict" }),
    ownerNyxUserId: text("owner_nyx_user_id").notNull(),
    provider: text("provider").notNull().$type<"NYXID">(),
    subjectType: text("subject_type").notNull().$type<"TX_INTENT">(),
    subjectId: text("subject_id").notNull(),
    authorizationHash: text("authorization_hash").notNull(),
    operation: text("operation").notNull().$type<TxOperation>(),
    payloadHash: text("payload_hash").notNull(),
    projectionVersion: integer("projection_version").notNull(),
    projectionJson: text("projection_json").notNull(),
    projectionHash: text("projection_hash").notNull(),
    toolName: text("tool_name").notNull(),
    toolCallId: text("tool_call_id").notNull(),
    status: text("status").notNull().$type<"QUEUED" | "CLAIMED" | "RETRY_WAIT" | "DELIVERED" | "AMBIGUOUS" | "FAILED_TERMINAL">(),
    nyxRequestId: text("nyx_request_id"),
    externalExpiresAt: text("external_expires_at"),
    externalDecision: text("external_decision").notNull().default("PENDING"),
    externalDecisionChannel: text("external_decision_channel").notNull().default("unknown"),
    externalDecidedAt: text("external_decided_at"),
    leaseOwner: text("lease_owner"),
    leaseExpiresAt: text("lease_expires_at"),
    leaseVersion: integer("lease_version").notNull().default(0),
    attemptCount: integer("attempt_count").notNull().default(0),
    nextAttemptAt: text("next_attempt_at"),
    lastErrorCode: text("last_error_code"),
    lastHttpStatus: integer("last_http_status"),
    lastCheckedAt: text("last_checked_at"),
    localExpiresAt: text("local_expires_at").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull()
  },
  (table) => [
    uniqueIndex("external_approval_deliveries_approval_idx").on(table.approvalId),
    uniqueIndex("external_approval_deliveries_tx_intent_idx").on(table.txIntentId),
    uniqueIndex("external_approval_deliveries_subject_idx").on(table.ownerNyxUserId, table.provider, table.subjectType, table.subjectId),
    uniqueIndex("external_approval_deliveries_nyx_request_idx").on(table.nyxRequestId).where(sql`${table.nyxRequestId} IS NOT NULL`),
    index("external_approval_deliveries_work_idx").on(table.status, table.nextAttemptAt, table.leaseExpiresAt),
    index("external_approval_deliveries_owner_status_idx").on(table.ownerNyxUserId, table.status),
    index("external_approval_deliveries_poll_work_idx").on(table.status, table.externalDecision, table.nextAttemptAt, table.leaseExpiresAt),
    index("external_approval_deliveries_owner_decision_idx").on(table.ownerNyxUserId, table.externalDecision, table.updatedAt),
    check("external_approval_deliveries_provider_check", sql`${table.provider} = 'NYXID'`),
    check("external_approval_deliveries_subject_check", sql`${table.subjectType} = 'TX_INTENT' AND ${table.subjectId} = ${table.txIntentId} AND ${table.subjectId} = ${table.toolCallId}`),
    check("external_approval_deliveries_hash_check", sql`length(${table.authorizationHash}) = 64 AND ${table.authorizationHash} NOT GLOB '*[^0-9a-f]*' AND length(${table.payloadHash}) = 64 AND ${table.payloadHash} NOT GLOB '*[^0-9a-f]*' AND length(${table.projectionHash}) = 64 AND ${table.projectionHash} NOT GLOB '*[^0-9a-f]*'`),
    check("external_approval_deliveries_projection_check", sql`${table.projectionVersion} = 1 AND length(CAST(${table.projectionJson} AS BLOB)) BETWEEN 2 AND 8192`),
    check("external_approval_deliveries_status_check", sql`${table.status} IN ('QUEUED', 'CLAIMED', 'RETRY_WAIT', 'DELIVERED', 'AMBIGUOUS', 'FAILED_TERMINAL')`),
    check("external_approval_deliveries_decision_check", sql`${table.externalDecision} IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED')`),
    check("external_approval_deliveries_channel_check", sql`${table.externalDecisionChannel} IN ('mobile', 'web', 'telegram', 'unknown')`),
    check("external_approval_deliveries_decided_at_check", sql`(${table.externalDecision} = 'PENDING' AND ${table.externalDecidedAt} IS NULL) OR (${table.externalDecision} <> 'PENDING' AND ${table.externalDecidedAt} IS NOT NULL)`),
    check("external_approval_deliveries_terminal_status_check", sql`${table.externalDecision} = 'PENDING' OR ${table.status} = 'DELIVERED'`),
    check("external_approval_deliveries_counter_check", sql`${table.leaseVersion} >= 0 AND ${table.attemptCount} >= 0`),
    check("external_approval_deliveries_lease_check", sql`(${table.leaseOwner} IS NULL AND ${table.leaseExpiresAt} IS NULL) OR (${table.leaseOwner} IS NOT NULL AND ${table.leaseExpiresAt} IS NOT NULL)`),
    check("external_approval_deliveries_error_check", sql`${table.lastErrorCode} IS NULL OR (length(${table.lastErrorCode}) BETWEEN 1 AND 96 AND ${table.lastErrorCode} NOT GLOB '*[^A-Z0-9_.:-]*')`),
    check("external_approval_deliveries_http_check", sql`${table.lastHttpStatus} IS NULL OR ${table.lastHttpStatus} BETWEEN 100 AND 599`),
    check("external_approval_deliveries_delivered_check", sql`${table.status} <> 'DELIVERED' OR (${table.nyxRequestId} IS NOT NULL AND ${table.externalExpiresAt} IS NOT NULL)`),
    check("external_approval_deliveries_ambiguous_check", sql`${table.status} <> 'AMBIGUOUS' OR ${table.externalDecision} <> 'APPROVED'`)
  ]
);

export const caAuthSessions = sqliteTable(
  "ca_auth_sessions",
  {
    id: text("id").primaryKey(),
    ownerNyxUserId: text("owner_nyx_user_id").notNull(),
    purpose: text("purpose").notNull().$type<CaAuthPurpose>(),
    targetId: text("target_id").notNull(),
    walletId: text("wallet_id").references(() => walletProfiles.id, { onDelete: "restrict" }),
    chainId: text("chain_id").notNull().$type<ChainId>(),
    payloadHash: text("payload_hash").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    providerSessionRef: text("provider_session_ref").notNull(),
    status: text("status").notNull().$type<CaAuthSessionStatus>(),
    requiredProofs: integer("required_proofs").notNull(),
    acceptedProofs: integer("accepted_proofs").notNull(),
    maskedGuardiansJson: text("masked_guardians_json").notNull(),
    expiresAt: text("expires_at").notNull(),
    consumedAt: text("consumed_at"),
    errorCode: text("error_code"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull()
  },
  (table) => [
    uniqueIndex("ca_auth_sessions_owner_idempotency_idx").on(table.ownerNyxUserId, table.idempotencyKey),
    uniqueIndex("ca_auth_sessions_owner_active_target_idx")
      .on(table.ownerNyxUserId, table.purpose, table.targetId)
      .where(sql`${table.status} IN ('CHALLENGE_REQUIRED', 'PROOF_PENDING', 'READY')`),
    index("ca_auth_sessions_owner_status_idx").on(table.ownerNyxUserId, table.status),
    index("ca_auth_sessions_status_updated_idx").on(table.status, table.updatedAt),
    check("ca_auth_sessions_purpose_check", sql`${table.purpose} IN ('WALLET_CREATE', 'INTENT_SEND')`),
    check("ca_auth_sessions_chain_id_check", sql`${table.chainId} IN ('AELF', 'tDVV')`),
    check(
      "ca_auth_sessions_status_check",
      sql`${table.status} IN ('CHALLENGE_REQUIRED', 'PROOF_PENDING', 'READY', 'CONSUMED', 'EXPIRED', 'FAILED')`
    ),
    check(
      "ca_auth_sessions_proof_count_check",
      sql`${table.requiredProofs} >= 0 AND ${table.acceptedProofs} >= 0 AND ${table.acceptedProofs} <= ${table.requiredProofs}`
    ),
    check(
      "ca_auth_sessions_ready_proof_check",
      sql`${table.status} NOT IN ('READY', 'CONSUMED') OR ${table.acceptedProofs} = ${table.requiredProofs}`
    ),
    check(
      "ca_auth_sessions_consumed_at_check",
      sql`(${table.status} = 'CONSUMED' AND ${table.consumedAt} IS NOT NULL) OR (${table.status} <> 'CONSUMED' AND ${table.consumedAt} IS NULL)`
    )
  ]
);

function createTxDispatchesTable<Operation extends PersistedTxDispatchOperation>() {
  return sqliteTable(
    "tx_dispatches",
    {
      prepareId: text("prepare_id")
        .primaryKey()
        .references(() => txIntents.id, { onDelete: "restrict" }),
      ownerNyxUserId: text("owner_nyx_user_id").notNull(),
      walletId: text("wallet_id")
        .notNull()
        .references(() => walletProfiles.id, { onDelete: "restrict" }),
      walletType: text("wallet_type").notNull().$type<WalletType>(),
      operation: text("operation").notNull().$type<Operation>(),
      chainId: text("chain_id").notNull().$type<ChainId>(),
      payloadHash: text("payload_hash").notNull(),
      state: text("state").notNull().$type<TxDispatchState>(),
      workerDispatchRef: text("worker_dispatch_ref").notNull(),
      txId: text("tx_id"),
      signedDigest: text("signed_digest"),
      attemptCount: integer("attempt_count").notNull(),
      lastErrorCode: text("last_error_code"),
      claimedAt: text("claimed_at").notNull(),
      signedAt: text("signed_at"),
      submittedAt: text("submitted_at"),
      updatedAt: text("updated_at").notNull()
    },
    (table) => [
      uniqueIndex("tx_dispatches_worker_dispatch_ref_idx").on(table.workerDispatchRef),
      index("tx_dispatches_state_updated_idx").on(table.state, table.updatedAt),
      check("tx_dispatches_wallet_type_check", sql`${table.walletType} IN ('EOA', 'CA')`),
      check(
        "tx_dispatches_operation_check",
        sql`${table.operation} IN ('TRANSFER', 'CONTRACT_WRITE', 'CA_RECOVER', 'CA_GUARDIAN_MUTATION', 'AWAKEN_SWAP_APPROVE', 'AWAKEN_SWAP', 'DAO_CREATE', 'DAO_PROPOSAL_CREATE', 'DAO_VOTE', 'NFT_COLLECTION_CREATE_APPROVE', 'NFT_COLLECTION_CREATE', 'NFT_ITEM_CREATE', 'NFT_LIST_APPROVE', 'NFT_LIST', 'NFT_BUY_APPROVE', 'NFT_BUY', 'NFT_TRANSFER', 'NFT_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PURCHASE', 'TOKEN_SEED_APPROVE', 'TOKEN_CREATE', 'TOKEN_ISSUE')`
      ),
      check("tx_dispatches_chain_id_check", sql`${table.chainId} IN ('AELF', 'tDVV')`),
      check(
        "tx_dispatches_state_check",
        sql`${table.state} IN ('CLAIMED', 'SIGNED', 'SUBMITTED', 'FAILED', 'UNKNOWN')`
      ),
      check("tx_dispatches_attempt_count_check", sql`${table.attemptCount} >= 1`)
    ]
  );
}

export const persistedTxDispatches = createTxDispatchesTable<PersistedTxDispatchOperation>();
export const txDispatches = createTxDispatchesTable<TxDispatchOperation>();

export const auditEvents = sqliteTable(
  "audit_events",
  {
    id: text("id").primaryKey(),
    traceId: text("trace_id").notNull(),
    nyxUserId: text("nyx_user_id"),
    agentId: text("agent_id"),
    operationId: text("operation_id").notNull(),
    requestHash: text("request_hash"),
    responseHash: text("response_hash"),
    walletId: text("wallet_id").references(() => walletProfiles.id, { onDelete: "set null" }),
    chainId: text("chain_id").$type<ChainId>(),
    approvalId: text("approval_id").references(() => approvalEvents.id, { onDelete: "set null" }),
    txId: text("tx_id"),
    riskLevel: text("risk_level").$type<RiskLevel>(),
    status: text("status").notNull(),
    errorCode: text("error_code"),
    createdAt: text("created_at").notNull()
  },
  (table) => [
    index("audit_events_trace_idx").on(table.traceId),
    index("audit_events_created_at_idx").on(table.createdAt),
    index("audit_events_wallet_idx").on(table.walletId),
    check("audit_events_chain_id_check", sql`${table.chainId} IS NULL OR ${table.chainId} IN ('AELF', 'tDVV')`),
    check(
      "audit_events_risk_level_check",
      sql`${table.riskLevel} IS NULL OR ${table.riskLevel} IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'FORBIDDEN')`
    ),
    check("audit_events_status_check", sql`length(${table.status}) > 0`)
  ]
);

export const databaseSchema = {
  walletProfiles,
  walletProvisions,
  txIntents,
  approvalEvents,
  externalApprovalDeliveries,
  caAuthSessions,
  txDispatches,
  auditEvents
};

export const databaseTableNames = [
  "wallet_profiles",
  "wallet_provisions",
  "tx_intents",
  "approval_events",
  "external_approval_deliveries",
  "ca_auth_sessions",
  "tx_dispatches",
  "audit_events"
] as const;

export type WalletProfileRow = typeof walletProfiles.$inferSelect;
export type NewWalletProfileRow = typeof walletProfiles.$inferInsert;
export type WalletProvisionRow = typeof walletProvisions.$inferSelect;
export type NewWalletProvisionRow = typeof walletProvisions.$inferInsert;
export type PersistedTxIntentRow = typeof persistedTxIntents.$inferSelect;
export type NewPersistedTxIntentRow = typeof persistedTxIntents.$inferInsert;
export type TxIntentRow = typeof txIntents.$inferSelect;
export type NewTxIntentRow = typeof txIntents.$inferInsert;
export type ApprovalEventRow = typeof approvalEvents.$inferSelect;
export type NewApprovalEventRow = typeof approvalEvents.$inferInsert;
export type ExternalApprovalDeliveryRow = typeof externalApprovalDeliveries.$inferSelect;
export type NewExternalApprovalDeliveryRow = typeof externalApprovalDeliveries.$inferInsert;
export type CaAuthSessionRow = typeof caAuthSessions.$inferSelect;
export type NewCaAuthSessionRow = typeof caAuthSessions.$inferInsert;
export type PersistedTxDispatchRow = typeof persistedTxDispatches.$inferSelect;
export type NewPersistedTxDispatchRow = typeof persistedTxDispatches.$inferInsert;
export type TxDispatchRow = typeof txDispatches.$inferSelect;
export type NewTxDispatchRow = typeof txDispatches.$inferInsert;
export type AuditEventRow = typeof auditEvents.$inferSelect;
export type NewAuditEventRow = typeof auditEvents.$inferInsert;

export const sqliteExternalApprovalDeliveriesTableSql = `CREATE TABLE IF NOT EXISTS external_approval_deliveries (
  id TEXT PRIMARY KEY,
  approval_id TEXT NOT NULL UNIQUE REFERENCES approval_events(id) ON DELETE RESTRICT,
  tx_intent_id TEXT NOT NULL UNIQUE REFERENCES tx_intents(id) ON DELETE RESTRICT,
  owner_nyx_user_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider = 'NYXID'),
  subject_type TEXT NOT NULL CHECK (subject_type = 'TX_INTENT'),
  subject_id TEXT NOT NULL,
  authorization_hash TEXT NOT NULL CHECK (length(authorization_hash) = 64 AND authorization_hash NOT GLOB '*[^0-9a-f]*'),
  operation TEXT NOT NULL,
  payload_hash TEXT NOT NULL CHECK (length(payload_hash) = 64 AND payload_hash NOT GLOB '*[^0-9a-f]*'),
  projection_version INTEGER NOT NULL CHECK (projection_version = 1),
  projection_json TEXT NOT NULL CHECK (length(CAST(projection_json AS BLOB)) BETWEEN 2 AND 8192),
  projection_hash TEXT NOT NULL CHECK (length(projection_hash) = 64 AND projection_hash NOT GLOB '*[^0-9a-f]*'),
  tool_name TEXT NOT NULL,
  tool_call_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('QUEUED', 'CLAIMED', 'RETRY_WAIT', 'DELIVERED', 'AMBIGUOUS', 'FAILED_TERMINAL')),
  nyx_request_id TEXT,
  external_expires_at TEXT,
  external_decision TEXT NOT NULL DEFAULT 'PENDING' CHECK (external_decision IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED')),
  external_decision_channel TEXT NOT NULL DEFAULT 'unknown' CHECK (external_decision_channel IN ('mobile', 'web', 'telegram', 'unknown')),
  external_decided_at TEXT,
  lease_owner TEXT,
  lease_expires_at TEXT,
  lease_version INTEGER NOT NULL DEFAULT 0 CHECK (lease_version >= 0),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  next_attempt_at TEXT,
  last_error_code TEXT CHECK (last_error_code IS NULL OR (length(last_error_code) BETWEEN 1 AND 96 AND last_error_code NOT GLOB '*[^A-Z0-9_.:-]*')),
  last_http_status INTEGER CHECK (last_http_status IS NULL OR last_http_status BETWEEN 100 AND 599),
  last_checked_at TEXT,
  local_expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (subject_id = tx_intent_id AND subject_id = tool_call_id),
  CHECK ((lease_owner IS NULL AND lease_expires_at IS NULL) OR (lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL)),
  CHECK ((external_decision = 'PENDING' AND external_decided_at IS NULL) OR (external_decision <> 'PENDING' AND external_decided_at IS NOT NULL)),
  CHECK (external_decision = 'PENDING' OR status = 'DELIVERED'),
  CHECK (status <> 'DELIVERED' OR (nyx_request_id IS NOT NULL AND external_expires_at IS NOT NULL)),
  CHECK (status <> 'AMBIGUOUS' OR external_decision <> 'APPROVED'),
  UNIQUE (owner_nyx_user_id, provider, subject_type, subject_id)
)`;

export const sqliteExternalApprovalDeliveryIndexStatements = [
  `CREATE UNIQUE INDEX IF NOT EXISTS external_approval_deliveries_tx_intent_idx ON external_approval_deliveries(tx_intent_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS external_approval_deliveries_nyx_request_idx ON external_approval_deliveries(nyx_request_id) WHERE nyx_request_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS external_approval_deliveries_work_idx ON external_approval_deliveries(status, next_attempt_at, lease_expires_at)`,
  `CREATE INDEX IF NOT EXISTS external_approval_deliveries_owner_status_idx ON external_approval_deliveries(owner_nyx_user_id, status)`,
  `CREATE INDEX IF NOT EXISTS external_approval_deliveries_poll_work_idx ON external_approval_deliveries(status, external_decision, next_attempt_at, lease_expires_at)`,
  `CREATE INDEX IF NOT EXISTS external_approval_deliveries_owner_decision_idx ON external_approval_deliveries(owner_nyx_user_id, external_decision, updated_at)`
] as const;

export const schemaMigrationStatements = [
  `CREATE TABLE IF NOT EXISTS wallet_profiles (
    id TEXT PRIMARY KEY,
    owner_nyx_user_id TEXT NOT NULL,
    wallet_type TEXT NOT NULL CHECK (wallet_type IN ('EOA', 'CA')),
    label TEXT,
    base_address TEXT NOT NULL,
    aelf_address TEXT CHECK (aelf_address IS NULL OR aelf_address LIKE 'ELF_%_AELF'),
    tdvv_address TEXT CHECK (tdvv_address IS NULL OR tdvv_address LIKE 'ELF_%_tDVV'),
    ca_hash TEXT,
    ca_address TEXT,
    storage_ref TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS wallet_profiles_one_active_per_owner_idx
    ON wallet_profiles(owner_nyx_user_id)
    WHERE active = 1`,
  `CREATE INDEX IF NOT EXISTS wallet_profiles_owner_idx ON wallet_profiles(owner_nyx_user_id)`,
  `CREATE TABLE IF NOT EXISTS wallet_provisions (
    id TEXT PRIMARY KEY,
    owner_nyx_user_id TEXT NOT NULL,
    wallet_type TEXT NOT NULL CHECK (wallet_type IN ('EOA', 'CA')),
    label TEXT,
    idempotency_key TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('PENDING', 'AUTH_REQUIRED', 'PROVISIONING', 'ACTIVE', 'FAILED')),
    wallet_id TEXT REFERENCES wallet_profiles(id) ON DELETE RESTRICT,
    provider_ref TEXT,
    masked_identifier TEXT,
    error_code TEXT,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK ((status = 'ACTIVE' AND wallet_id IS NOT NULL) OR (status <> 'ACTIVE' AND wallet_id IS NULL)),
    UNIQUE (owner_nyx_user_id, idempotency_key)
  )`,
  `CREATE INDEX IF NOT EXISTS wallet_provisions_owner_status_idx
    ON wallet_provisions(owner_nyx_user_id, status)`,
  `CREATE INDEX IF NOT EXISTS wallet_provisions_status_updated_idx
    ON wallet_provisions(status, updated_at)`,
  `CREATE TABLE IF NOT EXISTS tx_intents (
    id TEXT PRIMARY KEY,
    owner_nyx_user_id TEXT NOT NULL,
    wallet_id TEXT NOT NULL REFERENCES wallet_profiles(id) ON DELETE RESTRICT,
    operation TEXT NOT NULL CHECK (operation IN ('TRANSFER', 'CONTRACT_WRITE', 'APPROVE', 'CA_RECOVER', 'CA_GUARDIAN_MUTATION', 'AWAKEN_SWAP_APPROVE', 'AWAKEN_SWAP', 'DAO_CREATE', 'DAO_PROPOSAL_CREATE', 'DAO_VOTE', 'NFT_COLLECTION_CREATE_APPROVE', 'NFT_COLLECTION_CREATE', 'NFT_ITEM_CREATE', 'NFT_LIST_APPROVE', 'NFT_LIST', 'NFT_BUY_APPROVE', 'NFT_BUY', 'NFT_TRANSFER', 'NFT_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PURCHASE', 'TOKEN_SEED_APPROVE', 'TOKEN_CREATE', 'TOKEN_ISSUE')),
    chain_id TEXT NOT NULL CHECK (chain_id IN ('AELF', 'tDVV')),
    from_address TEXT NOT NULL,
    to_address TEXT,
    symbol TEXT,
    human_amount TEXT,
    raw_amount TEXT,
    memo TEXT,
    payload_hash TEXT NOT NULL,
    idempotency_key TEXT,
    status TEXT NOT NULL CHECK (status IN ('PENDING_APPROVAL', 'APPROVED', 'DENIED', 'EXPIRED', 'SENT', 'TX_PENDING', 'CONFIRMED', 'FAILED')),
    risk_level TEXT NOT NULL CHECK (risk_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'FORBIDDEN')),
    estimated_fee_json TEXT,
    domain_kind TEXT,
    workflow_id TEXT,
    workflow_stage TEXT,
    domain_payload_json TEXT,
    provider_snapshot_json TEXT,
    summary_json TEXT,
    approval_id TEXT REFERENCES approval_events(id) ON DELETE SET NULL,
    expires_at TEXT NOT NULL,
    tx_id TEXT,
    error_code TEXT,
    error_message TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK ((operation NOT IN ('AWAKEN_SWAP_APPROVE', 'AWAKEN_SWAP', 'DAO_CREATE', 'DAO_PROPOSAL_CREATE', 'DAO_VOTE', 'NFT_COLLECTION_CREATE_APPROVE', 'NFT_COLLECTION_CREATE', 'NFT_ITEM_CREATE', 'NFT_LIST_APPROVE', 'NFT_LIST', 'NFT_BUY_APPROVE', 'NFT_BUY', 'NFT_TRANSFER', 'NFT_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PURCHASE', 'TOKEN_SEED_APPROVE', 'TOKEN_CREATE', 'TOKEN_ISSUE') AND domain_kind IS NULL AND workflow_id IS NULL AND workflow_stage IS NULL AND domain_payload_json IS NULL AND provider_snapshot_json IS NULL AND summary_json IS NULL) OR (domain_kind = operation AND domain_kind IN ('AWAKEN_SWAP_APPROVE', 'AWAKEN_SWAP', 'DAO_CREATE', 'DAO_PROPOSAL_CREATE', 'DAO_VOTE', 'NFT_COLLECTION_CREATE_APPROVE', 'NFT_COLLECTION_CREATE', 'NFT_ITEM_CREATE', 'NFT_LIST_APPROVE', 'NFT_LIST', 'NFT_BUY_APPROVE', 'NFT_BUY', 'NFT_TRANSFER', 'NFT_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PURCHASE', 'TOKEN_SEED_APPROVE', 'TOKEN_CREATE', 'TOKEN_ISSUE') AND workflow_stage IN ('PREREQUISITE', 'TARGET') AND domain_payload_json IS NOT NULL AND provider_snapshot_json IS NOT NULL AND summary_json IS NOT NULL)),
    CHECK (workflow_stage IS NULL OR workflow_stage <> 'PREREQUISITE' OR workflow_id IS NOT NULL)
  )`,
  `CREATE INDEX IF NOT EXISTS tx_intents_owner_idx ON tx_intents(owner_nyx_user_id)`,
  `CREATE INDEX IF NOT EXISTS tx_intents_wallet_idx ON tx_intents(wallet_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS tx_intents_owner_idempotency_key_idx
    ON tx_intents(owner_nyx_user_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS approval_events (
    id TEXT PRIMARY KEY,
    tx_intent_id TEXT NOT NULL UNIQUE REFERENCES tx_intents(id) ON DELETE CASCADE,
    approver_nyx_user_id TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT 'LOCAL' CHECK (provider IN ('LOCAL', 'NYXID')),
    channel TEXT NOT NULL CHECK (channel IN ('LOCAL', 'NYXID', 'MOBILE')),
    status TEXT NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'DENIED', 'EXPIRED')),
    approved_at TEXT,
    denied_at TEXT,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS approval_events_status_idx ON approval_events(status)`,
  sqliteExternalApprovalDeliveriesTableSql,
  ...sqliteExternalApprovalDeliveryIndexStatements,
  `CREATE TABLE IF NOT EXISTS ca_auth_sessions (
    id TEXT PRIMARY KEY,
    owner_nyx_user_id TEXT NOT NULL,
    purpose TEXT NOT NULL CHECK (purpose IN ('WALLET_CREATE', 'INTENT_SEND')),
    target_id TEXT NOT NULL,
    wallet_id TEXT REFERENCES wallet_profiles(id) ON DELETE RESTRICT,
    chain_id TEXT NOT NULL CHECK (chain_id IN ('AELF', 'tDVV')),
    payload_hash TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    provider_session_ref TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('CHALLENGE_REQUIRED', 'PROOF_PENDING', 'READY', 'CONSUMED', 'EXPIRED', 'FAILED')),
    required_proofs INTEGER NOT NULL,
    accepted_proofs INTEGER NOT NULL,
    masked_guardians_json TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    consumed_at TEXT,
    error_code TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK (required_proofs >= 0 AND accepted_proofs >= 0 AND accepted_proofs <= required_proofs),
    CHECK (status NOT IN ('READY', 'CONSUMED') OR accepted_proofs = required_proofs),
    CHECK ((status = 'CONSUMED' AND consumed_at IS NOT NULL) OR (status <> 'CONSUMED' AND consumed_at IS NULL)),
    UNIQUE (owner_nyx_user_id, idempotency_key)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS ca_auth_sessions_owner_active_target_idx
    ON ca_auth_sessions(owner_nyx_user_id, purpose, target_id)
    WHERE status IN ('CHALLENGE_REQUIRED', 'PROOF_PENDING', 'READY')`,
  `CREATE INDEX IF NOT EXISTS ca_auth_sessions_owner_status_idx
    ON ca_auth_sessions(owner_nyx_user_id, status)`,
  `CREATE INDEX IF NOT EXISTS ca_auth_sessions_status_updated_idx
    ON ca_auth_sessions(status, updated_at)`,
  `CREATE TABLE IF NOT EXISTS tx_dispatches (
    prepare_id TEXT PRIMARY KEY REFERENCES tx_intents(id) ON DELETE RESTRICT,
    owner_nyx_user_id TEXT NOT NULL,
    wallet_id TEXT NOT NULL REFERENCES wallet_profiles(id) ON DELETE RESTRICT,
    wallet_type TEXT NOT NULL CHECK (wallet_type IN ('EOA', 'CA')),
    operation TEXT NOT NULL CHECK (operation IN ('TRANSFER', 'CONTRACT_WRITE', 'CA_RECOVER', 'CA_GUARDIAN_MUTATION', 'AWAKEN_SWAP_APPROVE', 'AWAKEN_SWAP', 'DAO_CREATE', 'DAO_PROPOSAL_CREATE', 'DAO_VOTE', 'NFT_COLLECTION_CREATE_APPROVE', 'NFT_COLLECTION_CREATE', 'NFT_ITEM_CREATE', 'NFT_LIST_APPROVE', 'NFT_LIST', 'NFT_BUY_APPROVE', 'NFT_BUY', 'NFT_TRANSFER', 'NFT_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PAYMENT_APPROVE', 'TOKEN_SEED_PURCHASE', 'TOKEN_SEED_APPROVE', 'TOKEN_CREATE', 'TOKEN_ISSUE')),
    chain_id TEXT NOT NULL CHECK (chain_id IN ('AELF', 'tDVV')),
    payload_hash TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('CLAIMED', 'SIGNED', 'SUBMITTED', 'FAILED', 'UNKNOWN')),
    worker_dispatch_ref TEXT NOT NULL UNIQUE,
    tx_id TEXT,
    signed_digest TEXT,
    attempt_count INTEGER NOT NULL CHECK (attempt_count >= 1),
    last_error_code TEXT,
    claimed_at TEXT NOT NULL,
    signed_at TEXT,
    submitted_at TEXT,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS tx_dispatches_state_updated_idx ON tx_dispatches(state, updated_at)`,
  `CREATE TABLE IF NOT EXISTS audit_events (
    id TEXT PRIMARY KEY,
    trace_id TEXT NOT NULL,
    nyx_user_id TEXT,
    agent_id TEXT,
    operation_id TEXT NOT NULL,
    request_hash TEXT,
    response_hash TEXT,
    wallet_id TEXT REFERENCES wallet_profiles(id) ON DELETE SET NULL,
    chain_id TEXT CHECK (chain_id IS NULL OR chain_id IN ('AELF', 'tDVV')),
    approval_id TEXT REFERENCES approval_events(id) ON DELETE SET NULL,
    tx_id TEXT,
    risk_level TEXT CHECK (risk_level IS NULL OR risk_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'FORBIDDEN')),
    status TEXT NOT NULL CHECK (length(status) > 0),
    error_code TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS audit_events_trace_idx ON audit_events(trace_id)`,
  `CREATE INDEX IF NOT EXISTS audit_events_created_at_idx ON audit_events(created_at)`,
  `CREATE INDEX IF NOT EXISTS audit_events_wallet_idx ON audit_events(wallet_id)`
] as const;

export const postgresMigrationLedgerStatement = `CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL
)`;

export const postgresV030SchemaMigrationStatements = [
  `CREATE TABLE IF NOT EXISTS wallet_profiles (
    id TEXT PRIMARY KEY,
    owner_nyx_user_id TEXT NOT NULL,
    wallet_type TEXT NOT NULL CHECK (wallet_type IN ('EOA', 'CA')),
    label TEXT,
    base_address TEXT NOT NULL,
    aelf_address TEXT CHECK (aelf_address IS NULL OR aelf_address LIKE 'ELF_%_AELF'),
    tdvv_address TEXT CHECK (tdvv_address IS NULL OR tdvv_address LIKE 'ELF_%_tDVV'),
    ca_hash TEXT,
    ca_address TEXT,
    storage_ref TEXT NOT NULL,
    active BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS wallet_profiles_owner_idx ON wallet_profiles(owner_nyx_user_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS wallet_profiles_one_active_per_owner_idx
    ON wallet_profiles(owner_nyx_user_id)
    WHERE active = TRUE`,
  `CREATE TABLE IF NOT EXISTS wallet_provisions (
    id TEXT PRIMARY KEY,
    owner_nyx_user_id TEXT NOT NULL,
    wallet_type TEXT NOT NULL CHECK (wallet_type IN ('EOA', 'CA')),
    label TEXT,
    idempotency_key TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('PENDING', 'AUTH_REQUIRED', 'PROVISIONING', 'ACTIVE', 'FAILED')),
    wallet_id TEXT REFERENCES wallet_profiles(id) ON DELETE RESTRICT,
    provider_ref TEXT,
    masked_identifier TEXT,
    error_code TEXT,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK ((status = 'ACTIVE' AND wallet_id IS NOT NULL) OR (status <> 'ACTIVE' AND wallet_id IS NULL)),
    UNIQUE (owner_nyx_user_id, idempotency_key)
  )`,
  `CREATE INDEX IF NOT EXISTS wallet_provisions_owner_status_idx
    ON wallet_provisions(owner_nyx_user_id, status)`,
  `CREATE INDEX IF NOT EXISTS wallet_provisions_status_updated_idx
    ON wallet_provisions(status, updated_at)`,
  `CREATE TABLE IF NOT EXISTS tx_intents (
    id TEXT PRIMARY KEY,
    owner_nyx_user_id TEXT NOT NULL,
    wallet_id TEXT NOT NULL REFERENCES wallet_profiles(id) ON DELETE RESTRICT,
    operation TEXT NOT NULL CHECK (operation IN ('TRANSFER', 'CONTRACT_WRITE', 'APPROVE', 'CA_RECOVER', 'CA_GUARDIAN_MUTATION', 'AWAKEN_SWAP_APPROVE', 'AWAKEN_SWAP', 'DAO_PROPOSAL_CREATE', 'DAO_VOTE', 'NFT_COLLECTION_CREATE_APPROVE', 'NFT_COLLECTION_CREATE', 'NFT_ITEM_CREATE', 'NFT_LIST_APPROVE', 'NFT_LIST', 'NFT_BUY_APPROVE', 'NFT_BUY', 'NFT_TRANSFER')),
    chain_id TEXT NOT NULL CHECK (chain_id IN ('AELF', 'tDVV')),
    from_address TEXT NOT NULL,
    to_address TEXT,
    symbol TEXT,
    human_amount TEXT,
    raw_amount TEXT,
    memo TEXT,
    payload_hash TEXT NOT NULL,
    idempotency_key TEXT,
    status TEXT NOT NULL CHECK (status IN ('PENDING_APPROVAL', 'APPROVED', 'DENIED', 'EXPIRED', 'SENT', 'TX_PENDING', 'CONFIRMED', 'FAILED')),
    risk_level TEXT NOT NULL CHECK (risk_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'FORBIDDEN')),
    estimated_fee_json TEXT,
    domain_kind TEXT,
    workflow_id TEXT,
    workflow_stage TEXT,
    domain_payload_json TEXT,
    provider_snapshot_json TEXT,
    summary_json TEXT,
    approval_id TEXT,
    expires_at TEXT NOT NULL,
    tx_id TEXT,
    error_code TEXT,
    error_message TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CONSTRAINT tx_intents_domain_metadata_check CHECK ((domain_kind IS NULL AND workflow_id IS NULL AND workflow_stage IS NULL AND domain_payload_json IS NULL AND provider_snapshot_json IS NULL AND summary_json IS NULL) OR (domain_kind = operation AND domain_kind IN ('AWAKEN_SWAP_APPROVE', 'AWAKEN_SWAP', 'DAO_PROPOSAL_CREATE', 'DAO_VOTE', 'NFT_COLLECTION_CREATE_APPROVE', 'NFT_COLLECTION_CREATE', 'NFT_ITEM_CREATE', 'NFT_LIST_APPROVE', 'NFT_LIST', 'NFT_BUY_APPROVE', 'NFT_BUY', 'NFT_TRANSFER') AND workflow_stage IN ('PREREQUISITE', 'TARGET') AND domain_payload_json IS NOT NULL AND provider_snapshot_json IS NOT NULL AND summary_json IS NOT NULL)),
    CONSTRAINT tx_intents_prerequisite_workflow_check CHECK (workflow_stage IS NULL OR workflow_stage <> 'PREREQUISITE' OR workflow_id IS NOT NULL)
  )`,
  `CREATE INDEX IF NOT EXISTS tx_intents_owner_idx ON tx_intents(owner_nyx_user_id)`,
  `CREATE INDEX IF NOT EXISTS tx_intents_wallet_idx ON tx_intents(wallet_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS tx_intents_owner_idempotency_key_idx
    ON tx_intents(owner_nyx_user_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS approval_events (
    id TEXT PRIMARY KEY,
    tx_intent_id TEXT NOT NULL UNIQUE REFERENCES tx_intents(id) ON DELETE CASCADE,
    approver_nyx_user_id TEXT NOT NULL,
    channel TEXT NOT NULL CHECK (channel IN ('LOCAL', 'NYXID', 'MOBILE')),
    status TEXT NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'DENIED', 'EXPIRED')),
    approved_at TEXT,
    denied_at TEXT,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS approval_events_status_idx ON approval_events(status)`,
  `CREATE TABLE IF NOT EXISTS ca_auth_sessions (
    id TEXT PRIMARY KEY,
    owner_nyx_user_id TEXT NOT NULL,
    purpose TEXT NOT NULL CHECK (purpose IN ('WALLET_CREATE', 'INTENT_SEND')),
    target_id TEXT NOT NULL,
    wallet_id TEXT REFERENCES wallet_profiles(id) ON DELETE RESTRICT,
    chain_id TEXT NOT NULL CHECK (chain_id IN ('AELF', 'tDVV')),
    payload_hash TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    provider_session_ref TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('CHALLENGE_REQUIRED', 'PROOF_PENDING', 'READY', 'CONSUMED', 'EXPIRED', 'FAILED')),
    required_proofs INTEGER NOT NULL,
    accepted_proofs INTEGER NOT NULL,
    masked_guardians_json TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    consumed_at TEXT,
    error_code TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK (required_proofs >= 0 AND accepted_proofs >= 0 AND accepted_proofs <= required_proofs),
    CHECK (status NOT IN ('READY', 'CONSUMED') OR accepted_proofs = required_proofs),
    CHECK ((status = 'CONSUMED' AND consumed_at IS NOT NULL) OR (status <> 'CONSUMED' AND consumed_at IS NULL)),
    UNIQUE (owner_nyx_user_id, idempotency_key)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS ca_auth_sessions_owner_active_target_idx
    ON ca_auth_sessions(owner_nyx_user_id, purpose, target_id)
    WHERE status IN ('CHALLENGE_REQUIRED', 'PROOF_PENDING', 'READY')`,
  `CREATE INDEX IF NOT EXISTS ca_auth_sessions_owner_status_idx
    ON ca_auth_sessions(owner_nyx_user_id, status)`,
  `CREATE INDEX IF NOT EXISTS ca_auth_sessions_status_updated_idx
    ON ca_auth_sessions(status, updated_at)`,
  `CREATE TABLE IF NOT EXISTS tx_dispatches (
    prepare_id TEXT PRIMARY KEY REFERENCES tx_intents(id) ON DELETE RESTRICT,
    owner_nyx_user_id TEXT NOT NULL,
    wallet_id TEXT NOT NULL REFERENCES wallet_profiles(id) ON DELETE RESTRICT,
    wallet_type TEXT NOT NULL CHECK (wallet_type IN ('EOA', 'CA')),
    operation TEXT NOT NULL CHECK (operation IN ('TRANSFER', 'CONTRACT_WRITE', 'CA_RECOVER', 'CA_GUARDIAN_MUTATION', 'AWAKEN_SWAP_APPROVE', 'AWAKEN_SWAP', 'DAO_PROPOSAL_CREATE', 'DAO_VOTE', 'NFT_COLLECTION_CREATE_APPROVE', 'NFT_COLLECTION_CREATE', 'NFT_ITEM_CREATE', 'NFT_LIST_APPROVE', 'NFT_LIST', 'NFT_BUY_APPROVE', 'NFT_BUY', 'NFT_TRANSFER')),
    chain_id TEXT NOT NULL CHECK (chain_id IN ('AELF', 'tDVV')),
    payload_hash TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('CLAIMED', 'SIGNED', 'SUBMITTED', 'FAILED', 'UNKNOWN')),
    worker_dispatch_ref TEXT NOT NULL UNIQUE,
    tx_id TEXT,
    signed_digest TEXT,
    attempt_count INTEGER NOT NULL CHECK (attempt_count >= 1),
    last_error_code TEXT,
    claimed_at TEXT NOT NULL,
    signed_at TEXT,
    submitted_at TEXT,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS tx_dispatches_state_updated_idx ON tx_dispatches(state, updated_at)`,
  `CREATE TABLE IF NOT EXISTS audit_events (
    id TEXT PRIMARY KEY,
    trace_id TEXT NOT NULL,
    nyx_user_id TEXT,
    agent_id TEXT,
    operation_id TEXT NOT NULL,
    request_hash TEXT,
    response_hash TEXT,
    wallet_id TEXT REFERENCES wallet_profiles(id) ON DELETE SET NULL,
    chain_id TEXT CHECK (chain_id IS NULL OR chain_id IN ('AELF', 'tDVV')),
    approval_id TEXT,
    tx_id TEXT,
    risk_level TEXT CHECK (risk_level IS NULL OR risk_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL', 'FORBIDDEN')),
    status TEXT NOT NULL CHECK (length(status) > 0),
    error_code TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS audit_events_trace_idx ON audit_events(trace_id)`,
  `CREATE INDEX IF NOT EXISTS audit_events_created_at_idx ON audit_events(created_at)`,
  `CREATE INDEX IF NOT EXISTS audit_events_wallet_idx ON audit_events(wallet_id)`,
  `ALTER TABLE audit_events ADD COLUMN IF NOT EXISTS approval_id TEXT`,
  `CREATE INDEX IF NOT EXISTS audit_events_approval_idx ON audit_events(approval_id)`,
  `ALTER TABLE tx_intents ADD COLUMN IF NOT EXISTS domain_kind TEXT`,
  `ALTER TABLE tx_intents ADD COLUMN IF NOT EXISTS workflow_id TEXT`,
  `ALTER TABLE tx_intents ADD COLUMN IF NOT EXISTS workflow_stage TEXT`,
  `ALTER TABLE tx_intents ADD COLUMN IF NOT EXISTS domain_payload_json TEXT`,
  `ALTER TABLE tx_intents ADD COLUMN IF NOT EXISTS provider_snapshot_json TEXT`,
  `ALTER TABLE tx_intents ADD COLUMN IF NOT EXISTS summary_json TEXT`,
  `ALTER TABLE tx_intents DROP CONSTRAINT IF EXISTS tx_intents_operation_check`,
  `ALTER TABLE tx_intents ADD CONSTRAINT tx_intents_operation_check
    CHECK (operation IN ('TRANSFER', 'CONTRACT_WRITE', 'APPROVE', 'CA_RECOVER', 'CA_GUARDIAN_MUTATION', 'AWAKEN_SWAP_APPROVE', 'AWAKEN_SWAP', 'DAO_PROPOSAL_CREATE', 'DAO_VOTE', 'NFT_COLLECTION_CREATE_APPROVE', 'NFT_COLLECTION_CREATE', 'NFT_ITEM_CREATE', 'NFT_LIST_APPROVE', 'NFT_LIST', 'NFT_BUY_APPROVE', 'NFT_BUY', 'NFT_TRANSFER'))`,
  `ALTER TABLE tx_intents DROP CONSTRAINT IF EXISTS tx_intents_domain_metadata_check`,
  `ALTER TABLE tx_intents ADD CONSTRAINT tx_intents_domain_metadata_check
    CHECK ((domain_kind IS NULL AND workflow_id IS NULL AND workflow_stage IS NULL AND domain_payload_json IS NULL AND provider_snapshot_json IS NULL AND summary_json IS NULL) OR (domain_kind = operation AND domain_kind IN ('AWAKEN_SWAP_APPROVE', 'AWAKEN_SWAP', 'DAO_PROPOSAL_CREATE', 'DAO_VOTE', 'NFT_COLLECTION_CREATE_APPROVE', 'NFT_COLLECTION_CREATE', 'NFT_ITEM_CREATE', 'NFT_LIST_APPROVE', 'NFT_LIST', 'NFT_BUY_APPROVE', 'NFT_BUY', 'NFT_TRANSFER') AND workflow_stage IN ('PREREQUISITE', 'TARGET') AND domain_payload_json IS NOT NULL AND provider_snapshot_json IS NOT NULL AND summary_json IS NOT NULL))`,
  `ALTER TABLE tx_intents DROP CONSTRAINT IF EXISTS tx_intents_prerequisite_workflow_check`,
  `ALTER TABLE tx_intents ADD CONSTRAINT tx_intents_prerequisite_workflow_check
    CHECK (workflow_stage IS NULL OR workflow_stage <> 'PREREQUISITE' OR workflow_id IS NOT NULL)`,
  `ALTER TABLE tx_dispatches DROP CONSTRAINT IF EXISTS tx_dispatches_operation_check`,
  `ALTER TABLE tx_dispatches ADD CONSTRAINT tx_dispatches_operation_check
    CHECK (operation IN ('TRANSFER', 'CONTRACT_WRITE', 'CA_RECOVER', 'CA_GUARDIAN_MUTATION', 'AWAKEN_SWAP_APPROVE', 'AWAKEN_SWAP', 'DAO_PROPOSAL_CREATE', 'DAO_VOTE', 'NFT_COLLECTION_CREATE_APPROVE', 'NFT_COLLECTION_CREATE', 'NFT_ITEM_CREATE', 'NFT_LIST_APPROVE', 'NFT_LIST', 'NFT_BUY_APPROVE', 'NFT_BUY', 'NFT_TRANSFER'))`,
  `CREATE UNIQUE INDEX IF NOT EXISTS tx_intents_nft_collection_target_workflow_idx
    ON tx_intents(owner_nyx_user_id, workflow_id)
    WHERE operation = 'NFT_COLLECTION_CREATE' AND workflow_stage = 'TARGET' AND workflow_id IS NOT NULL`
] as const;

export const postgresV031ExternalApprovalMigrationStatements = [
  `ALTER TABLE approval_events ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'LOCAL'`,
  `CREATE TABLE IF NOT EXISTS external_approval_deliveries (
    id TEXT PRIMARY KEY,
    approval_id TEXT NOT NULL UNIQUE REFERENCES approval_events(id) ON DELETE RESTRICT,
    tx_intent_id TEXT NOT NULL REFERENCES tx_intents(id) ON DELETE RESTRICT,
    owner_nyx_user_id TEXT NOT NULL,
    provider TEXT NOT NULL CHECK (provider = 'NYXID'),
    subject_type TEXT NOT NULL CHECK (subject_type = 'TX_INTENT'),
    subject_id TEXT NOT NULL,
    authorization_hash TEXT NOT NULL CHECK (length(authorization_hash) = 64),
    operation TEXT NOT NULL,
    payload_hash TEXT NOT NULL CHECK (length(payload_hash) = 64),
    projection_version INTEGER NOT NULL CHECK (projection_version = 1),
    projection_json TEXT NOT NULL,
    projection_hash TEXT NOT NULL CHECK (length(projection_hash) = 64),
    tool_name TEXT NOT NULL,
    tool_call_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('QUEUED', 'CLAIMED', 'RETRY_WAIT', 'DELIVERED', 'AMBIGUOUS', 'FAILED_TERMINAL')),
    nyx_request_id TEXT,
    external_expires_at TEXT,
    external_decision TEXT NOT NULL DEFAULT 'PENDING' CHECK (external_decision IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED')),
    external_decision_channel TEXT NOT NULL DEFAULT 'unknown' CHECK (external_decision_channel IN ('mobile', 'web', 'telegram', 'unknown')),
    external_decided_at TEXT,
    lease_owner TEXT,
    lease_expires_at TEXT,
    attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    next_attempt_at TEXT,
    last_error_code TEXT,
    last_http_status INTEGER,
    last_checked_at TEXT,
    local_expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK (subject_id = tx_intent_id AND subject_id = tool_call_id),
    CHECK ((lease_owner IS NULL AND lease_expires_at IS NULL) OR (lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL)),
    CHECK (status <> 'DELIVERED' OR (nyx_request_id IS NOT NULL AND external_expires_at IS NOT NULL)),
    CHECK (status <> 'AMBIGUOUS' OR external_decision <> 'APPROVED'),
    UNIQUE (owner_nyx_user_id, provider, subject_type, subject_id)
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS external_approval_deliveries_nyx_request_idx ON external_approval_deliveries(nyx_request_id) WHERE nyx_request_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS external_approval_deliveries_work_idx ON external_approval_deliveries(status, next_attempt_at, lease_expires_at)`,
  `CREATE INDEX IF NOT EXISTS external_approval_deliveries_owner_status_idx ON external_approval_deliveries(owner_nyx_user_id, status)`
] as const;

const postgresAllowedHashCharacters = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "a", "b", "c", "d", "e", "f"] as const;
const postgresAllowedErrorCodeCharacters = [
  "",
  "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M",
  "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z",
  "0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "_", ".", ":", "-"
] as const;

function postgresCharacterAllowlistCheck(
  columnName: string,
  length: number,
  allowedCharacters: readonly string[]
): string {
  const sqlCharacters = allowedCharacters.map((character) => `'${character}'`).join(", ");
  return Array.from(
    { length },
    (_, index) => `substring(${columnName} from ${index + 1} for 1) IN (${sqlCharacters})`
  ).join(" AND ");
}

function postgresLowercaseSha256Check(columnName: string): string {
  return `length(${columnName}) = 64 AND ${postgresCharacterAllowlistCheck(columnName, 64, postgresAllowedHashCharacters)}`;
}

function postgresErrorCodeCheck(columnName: string): string {
  return `length(${columnName}) BETWEEN 1 AND 96 AND ${postgresCharacterAllowlistCheck(columnName, 96, postgresAllowedErrorCodeCharacters)}`;
}

export const postgresV032ExternalApprovalFencingMigrationStatements = [
  `ALTER TABLE external_approval_deliveries ADD COLUMN IF NOT EXISTS lease_version INTEGER NOT NULL DEFAULT 0`,
  `UPDATE external_approval_deliveries SET lease_version = COALESCE(lease_version, 0)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS external_approval_deliveries_tx_intent_idx ON external_approval_deliveries(tx_intent_id)`,
  `ALTER TABLE external_approval_deliveries DROP CONSTRAINT IF EXISTS external_approval_lease_version_check`,
  `ALTER TABLE external_approval_deliveries ADD CONSTRAINT external_approval_lease_version_check CHECK (lease_version >= 0)`,
  `ALTER TABLE external_approval_deliveries DROP CONSTRAINT IF EXISTS external_approval_attempt_count_check`,
  `ALTER TABLE external_approval_deliveries ADD CONSTRAINT external_approval_attempt_count_check CHECK (attempt_count >= 0)`,
  `ALTER TABLE external_approval_deliveries DROP CONSTRAINT IF EXISTS external_approval_authorization_hash_check`,
  `ALTER TABLE external_approval_deliveries ADD CONSTRAINT external_approval_authorization_hash_check CHECK (${postgresLowercaseSha256Check("authorization_hash")})`,
  `ALTER TABLE external_approval_deliveries DROP CONSTRAINT IF EXISTS external_approval_payload_hash_check`,
  `ALTER TABLE external_approval_deliveries ADD CONSTRAINT external_approval_payload_hash_check CHECK (${postgresLowercaseSha256Check("payload_hash")})`,
  `ALTER TABLE external_approval_deliveries DROP CONSTRAINT IF EXISTS external_approval_projection_hash_check`,
  `ALTER TABLE external_approval_deliveries ADD CONSTRAINT external_approval_projection_hash_check CHECK (${postgresLowercaseSha256Check("projection_hash")})`,
  `ALTER TABLE external_approval_deliveries DROP CONSTRAINT IF EXISTS external_approval_projection_version_check`,
  `ALTER TABLE external_approval_deliveries ADD CONSTRAINT external_approval_projection_version_check CHECK (projection_version = 1)`,
  `ALTER TABLE external_approval_deliveries DROP CONSTRAINT IF EXISTS external_approval_projection_size_check`,
  `ALTER TABLE external_approval_deliveries ADD CONSTRAINT external_approval_projection_size_check CHECK (length(CAST(projection_json AS BYTEA)) BETWEEN 2 AND 8192)`,
  `ALTER TABLE external_approval_deliveries DROP CONSTRAINT IF EXISTS external_approval_status_check`,
  `ALTER TABLE external_approval_deliveries ADD CONSTRAINT external_approval_status_check CHECK (status IN ('QUEUED', 'CLAIMED', 'RETRY_WAIT', 'DELIVERED', 'AMBIGUOUS', 'FAILED_TERMINAL'))`,
  `ALTER TABLE external_approval_deliveries DROP CONSTRAINT IF EXISTS external_approval_decision_check`,
  `ALTER TABLE external_approval_deliveries ADD CONSTRAINT external_approval_decision_check CHECK (external_decision IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED'))`,
  `ALTER TABLE external_approval_deliveries DROP CONSTRAINT IF EXISTS external_approval_channel_check`,
  `ALTER TABLE external_approval_deliveries ADD CONSTRAINT external_approval_channel_check CHECK (external_decision_channel IN ('mobile', 'web', 'telegram', 'unknown'))`,
  `ALTER TABLE external_approval_deliveries DROP CONSTRAINT IF EXISTS external_approval_decided_at_check`,
  `ALTER TABLE external_approval_deliveries ADD CONSTRAINT external_approval_decided_at_check CHECK ((external_decision = 'PENDING' AND external_decided_at IS NULL) OR (external_decision <> 'PENDING' AND external_decided_at IS NOT NULL))`,
  `ALTER TABLE external_approval_deliveries DROP CONSTRAINT IF EXISTS external_approval_terminal_status_check`,
  `ALTER TABLE external_approval_deliveries ADD CONSTRAINT external_approval_terminal_status_check CHECK (external_decision = 'PENDING' OR status = 'DELIVERED')`,
  `ALTER TABLE external_approval_deliveries DROP CONSTRAINT IF EXISTS external_approval_lease_pair_check`,
  `ALTER TABLE external_approval_deliveries ADD CONSTRAINT external_approval_lease_pair_check CHECK ((lease_owner IS NULL AND lease_expires_at IS NULL) OR (lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL))`,
  `ALTER TABLE external_approval_deliveries DROP CONSTRAINT IF EXISTS external_approval_delivered_check`,
  `ALTER TABLE external_approval_deliveries ADD CONSTRAINT external_approval_delivered_check CHECK (status <> 'DELIVERED' OR (nyx_request_id IS NOT NULL AND external_expires_at IS NOT NULL))`,
  `ALTER TABLE external_approval_deliveries DROP CONSTRAINT IF EXISTS external_approval_ambiguous_check`,
  `ALTER TABLE external_approval_deliveries ADD CONSTRAINT external_approval_ambiguous_check CHECK (status <> 'AMBIGUOUS' OR external_decision <> 'APPROVED')`,
  `ALTER TABLE external_approval_deliveries DROP CONSTRAINT IF EXISTS external_approval_error_code_check`,
  `ALTER TABLE external_approval_deliveries ADD CONSTRAINT external_approval_error_code_check CHECK (last_error_code IS NULL OR (${postgresErrorCodeCheck("last_error_code")}))`,
  `ALTER TABLE external_approval_deliveries DROP CONSTRAINT IF EXISTS external_approval_http_status_check`,
  `ALTER TABLE external_approval_deliveries ADD CONSTRAINT external_approval_http_status_check CHECK (last_http_status IS NULL OR last_http_status BETWEEN 100 AND 599)`,
  `CREATE INDEX IF NOT EXISTS external_approval_deliveries_poll_work_idx ON external_approval_deliveries(status, external_decision, next_attempt_at, lease_expires_at)`,
  `DROP INDEX IF EXISTS external_approval_deliveries_owner_decision_idx`,
  `CREATE INDEX external_approval_deliveries_owner_decision_idx ON external_approval_deliveries(owner_nyx_user_id, external_decision, updated_at)`
] as const;

export const postgresV033ApprovalProviderMigrationStatements = [
  `ALTER TABLE approval_events ADD COLUMN IF NOT EXISTS provider TEXT`,
  `UPDATE approval_events SET provider = 'LOCAL' WHERE provider IS NULL OR provider = ''`,
  `ALTER TABLE approval_events ALTER COLUMN provider SET DEFAULT 'LOCAL'`,
  `ALTER TABLE approval_events ALTER COLUMN provider SET NOT NULL`,
  `ALTER TABLE approval_events DROP CONSTRAINT IF EXISTS approval_events_provider_check`,
  `ALTER TABLE approval_events ADD CONSTRAINT approval_events_provider_check CHECK (provider IN ('LOCAL', 'NYXID'))`
] as const;

const postgresM12DomainOperations = [
  "AWAKEN_SWAP_APPROVE",
  "AWAKEN_SWAP",
  "DAO_PROPOSAL_CREATE",
  "DAO_VOTE",
  "NFT_COLLECTION_CREATE_APPROVE",
  "NFT_COLLECTION_CREATE",
  "NFT_ITEM_CREATE",
  "NFT_LIST_APPROVE",
  "NFT_LIST",
  "NFT_BUY_APPROVE",
  "NFT_BUY",
  "NFT_TRANSFER",
  "TOKEN_SEED_PAYMENT_APPROVE",
  "TOKEN_SEED_PURCHASE",
  "TOKEN_SEED_APPROVE",
  "TOKEN_CREATE",
  "TOKEN_ISSUE"
] as const;
const postgresM12TxOperations = [
  "TRANSFER",
  "CONTRACT_WRITE",
  "APPROVE",
  "CA_RECOVER",
  "CA_GUARDIAN_MUTATION",
  ...postgresM12DomainOperations
] as const;
const postgresM12DispatchOperations = [
  "TRANSFER",
  "CONTRACT_WRITE",
  "CA_RECOVER",
  "CA_GUARDIAN_MUTATION",
  ...postgresM12DomainOperations
] as const;
const postgresM12TxOperationValues = postgresM12TxOperations.map((operation) => `'${operation}'`).join(", ");
const postgresM12DomainOperationValues = postgresM12DomainOperations
  .map((operation) => `'${operation}'`)
  .join(", ");
const postgresM12DispatchOperationValues = postgresM12DispatchOperations
  .map((operation) => `'${operation}'`)
  .join(", ");

export const postgresV034TokenOperationMigrationStatements = [
  `ALTER TABLE tx_intents DROP CONSTRAINT IF EXISTS tx_intents_m12_operation_preflight_check`,
  `ALTER TABLE tx_intents ADD CONSTRAINT tx_intents_m12_operation_preflight_check
    CHECK (operation IN (${postgresM12TxOperationValues}))`,
  `ALTER TABLE tx_intents DROP CONSTRAINT IF EXISTS tx_intents_operation_check`,
  `ALTER TABLE tx_intents ADD CONSTRAINT tx_intents_operation_check
    CHECK (operation IN (${postgresM12TxOperationValues}))`,
  `ALTER TABLE tx_intents DROP CONSTRAINT tx_intents_m12_operation_preflight_check`,
  `ALTER TABLE tx_intents DROP CONSTRAINT IF EXISTS tx_intents_m12_domain_preflight_check`,
  `ALTER TABLE tx_intents ADD CONSTRAINT tx_intents_m12_domain_preflight_check
    CHECK ((operation NOT IN (${postgresM12DomainOperationValues}) AND domain_kind IS NULL AND workflow_id IS NULL AND workflow_stage IS NULL AND domain_payload_json IS NULL AND provider_snapshot_json IS NULL AND summary_json IS NULL) OR (domain_kind = operation AND domain_kind IN (${postgresM12DomainOperationValues}) AND workflow_stage IN ('PREREQUISITE', 'TARGET') AND domain_payload_json IS NOT NULL AND provider_snapshot_json IS NOT NULL AND summary_json IS NOT NULL))`,
  `ALTER TABLE tx_intents DROP CONSTRAINT IF EXISTS tx_intents_domain_metadata_check`,
  `ALTER TABLE tx_intents ADD CONSTRAINT tx_intents_domain_metadata_check
    CHECK ((operation NOT IN (${postgresM12DomainOperationValues}) AND domain_kind IS NULL AND workflow_id IS NULL AND workflow_stage IS NULL AND domain_payload_json IS NULL AND provider_snapshot_json IS NULL AND summary_json IS NULL) OR (domain_kind = operation AND domain_kind IN (${postgresM12DomainOperationValues}) AND workflow_stage IN ('PREREQUISITE', 'TARGET') AND domain_payload_json IS NOT NULL AND provider_snapshot_json IS NOT NULL AND summary_json IS NOT NULL))`,
  `ALTER TABLE tx_intents DROP CONSTRAINT tx_intents_m12_domain_preflight_check`,
  `ALTER TABLE tx_dispatches DROP CONSTRAINT IF EXISTS tx_dispatches_m12_operation_preflight_check`,
  `ALTER TABLE tx_dispatches ADD CONSTRAINT tx_dispatches_m12_operation_preflight_check
    CHECK (operation IN (${postgresM12DispatchOperationValues}))`,
  `ALTER TABLE tx_dispatches DROP CONSTRAINT IF EXISTS tx_dispatches_operation_check`,
  `ALTER TABLE tx_dispatches ADD CONSTRAINT tx_dispatches_operation_check
    CHECK (operation IN (${postgresM12DispatchOperationValues}))`,
  `ALTER TABLE tx_dispatches DROP CONSTRAINT tx_dispatches_m12_operation_preflight_check`,
  `CREATE UNIQUE INDEX IF NOT EXISTS tx_intents_token_target_workflow_idx
    ON tx_intents(owner_nyx_user_id, workflow_id, operation)
    WHERE operation IN ('TOKEN_SEED_PURCHASE', 'TOKEN_CREATE', 'TOKEN_ISSUE') AND workflow_stage = 'TARGET' AND workflow_id IS NOT NULL`
] as const;

const postgresM18TxOperationValues = persistedTxOperations
  .map((operation) => `'${operation}'`)
  .join(", ");
const postgresM18DomainOperationValues = persistedDomainTxOperations
  .map((operation) => `'${operation}'`)
  .join(", ");
const postgresM18DispatchOperationValues = persistedTxDispatchOperations
  .map((operation) => `'${operation}'`)
  .join(", ");

export const postgresV035FixtureOperationMigrationStatements = [
  `ALTER TABLE tx_intents DROP CONSTRAINT IF EXISTS tx_intents_m18_operation_preflight_check`,
  `ALTER TABLE tx_intents ADD CONSTRAINT tx_intents_m18_operation_preflight_check
    CHECK (operation IN (${postgresM18TxOperationValues}))`,
  `ALTER TABLE tx_intents DROP CONSTRAINT IF EXISTS tx_intents_operation_check`,
  `ALTER TABLE tx_intents ADD CONSTRAINT tx_intents_operation_check
    CHECK (operation IN (${postgresM18TxOperationValues}))`,
  `ALTER TABLE tx_intents DROP CONSTRAINT tx_intents_m18_operation_preflight_check`,
  `ALTER TABLE tx_intents DROP CONSTRAINT IF EXISTS tx_intents_m18_domain_preflight_check`,
  `ALTER TABLE tx_intents ADD CONSTRAINT tx_intents_m18_domain_preflight_check
    CHECK ((operation NOT IN (${postgresM18DomainOperationValues}) AND domain_kind IS NULL AND workflow_id IS NULL AND workflow_stage IS NULL AND domain_payload_json IS NULL AND provider_snapshot_json IS NULL AND summary_json IS NULL) OR (domain_kind = operation AND domain_kind IN (${postgresM18DomainOperationValues}) AND workflow_stage IN ('PREREQUISITE', 'TARGET') AND domain_payload_json IS NOT NULL AND provider_snapshot_json IS NOT NULL AND summary_json IS NOT NULL))`,
  `ALTER TABLE tx_intents DROP CONSTRAINT IF EXISTS tx_intents_domain_metadata_check`,
  `ALTER TABLE tx_intents ADD CONSTRAINT tx_intents_domain_metadata_check
    CHECK ((operation NOT IN (${postgresM18DomainOperationValues}) AND domain_kind IS NULL AND workflow_id IS NULL AND workflow_stage IS NULL AND domain_payload_json IS NULL AND provider_snapshot_json IS NULL AND summary_json IS NULL) OR (domain_kind = operation AND domain_kind IN (${postgresM18DomainOperationValues}) AND workflow_stage IN ('PREREQUISITE', 'TARGET') AND domain_payload_json IS NOT NULL AND provider_snapshot_json IS NOT NULL AND summary_json IS NOT NULL))`,
  `ALTER TABLE tx_intents DROP CONSTRAINT tx_intents_m18_domain_preflight_check`,
  `ALTER TABLE tx_dispatches DROP CONSTRAINT IF EXISTS tx_dispatches_m18_operation_preflight_check`,
  `ALTER TABLE tx_dispatches ADD CONSTRAINT tx_dispatches_m18_operation_preflight_check
    CHECK (operation IN (${postgresM18DispatchOperationValues}))`,
  `ALTER TABLE tx_dispatches DROP CONSTRAINT IF EXISTS tx_dispatches_operation_check`,
  `ALTER TABLE tx_dispatches ADD CONSTRAINT tx_dispatches_operation_check
    CHECK (operation IN (${postgresM18DispatchOperationValues}))`,
  `ALTER TABLE tx_dispatches DROP CONSTRAINT tx_dispatches_m18_operation_preflight_check`,
  `CREATE UNIQUE INDEX IF NOT EXISTS tx_intents_fixture_workflow_operation_idx
    ON tx_intents(owner_nyx_user_id, workflow_id, operation)
    WHERE operation IN ('DAO_CREATE', 'NFT_SEED_PAYMENT_APPROVE') AND workflow_id IS NOT NULL`
] as const;

const postgresV030MigrationLedgerIds = [
  "0001_wp03_persistence_repositories",
  "0002_wp02_atomic_persistence_unit_of_work",
  "0003_v030_domain_intent_metadata"
] as const;

export const postgresSchemaMigrationStatements = [
  postgresMigrationLedgerStatement,
  ...postgresV030SchemaMigrationStatements,
  ...postgresV030MigrationLedgerIds.map(
    (migrationId) => `INSERT INTO schema_migrations (id, applied_at)
    VALUES ('${migrationId}', CURRENT_TIMESTAMP)
    ON CONFLICT (id) DO NOTHING`
  ),
  ...postgresV034TokenOperationMigrationStatements,
  `INSERT INTO schema_migrations (id, applied_at)
    VALUES ('0008_m12_token_operation_inventory', CURRENT_TIMESTAMP)
    ON CONFLICT (id) DO NOTHING`,
  ...postgresV035FixtureOperationMigrationStatements,
  `INSERT INTO schema_migrations (id, applied_at)
    VALUES ('0009_m18_fixture_operation_inventory', CURRENT_TIMESTAMP)
    ON CONFLICT (id) DO NOTHING`
] as const;

export interface DatabaseColumnDefinition {
  tableName: string;
  columnName: string;
}

export const databaseColumnDefinitions = [
  { tableName: "wallet_profiles", columnName: "id" },
  { tableName: "wallet_profiles", columnName: "owner_nyx_user_id" },
  { tableName: "wallet_profiles", columnName: "wallet_type" },
  { tableName: "wallet_profiles", columnName: "label" },
  { tableName: "wallet_profiles", columnName: "base_address" },
  { tableName: "wallet_profiles", columnName: "aelf_address" },
  { tableName: "wallet_profiles", columnName: "tdvv_address" },
  { tableName: "wallet_profiles", columnName: "ca_hash" },
  { tableName: "wallet_profiles", columnName: "ca_address" },
  { tableName: "wallet_profiles", columnName: "storage_ref" },
  { tableName: "wallet_profiles", columnName: "active" },
  { tableName: "wallet_profiles", columnName: "created_at" },
  { tableName: "wallet_profiles", columnName: "updated_at" },
  { tableName: "wallet_provisions", columnName: "id" },
  { tableName: "wallet_provisions", columnName: "owner_nyx_user_id" },
  { tableName: "wallet_provisions", columnName: "wallet_type" },
  { tableName: "wallet_provisions", columnName: "label" },
  { tableName: "wallet_provisions", columnName: "idempotency_key" },
  { tableName: "wallet_provisions", columnName: "payload_hash" },
  { tableName: "wallet_provisions", columnName: "status" },
  { tableName: "wallet_provisions", columnName: "wallet_id" },
  { tableName: "wallet_provisions", columnName: "provider_ref" },
  { tableName: "wallet_provisions", columnName: "masked_identifier" },
  { tableName: "wallet_provisions", columnName: "error_code" },
  { tableName: "wallet_provisions", columnName: "expires_at" },
  { tableName: "wallet_provisions", columnName: "created_at" },
  { tableName: "wallet_provisions", columnName: "updated_at" },
  { tableName: "tx_intents", columnName: "id" },
  { tableName: "tx_intents", columnName: "owner_nyx_user_id" },
  { tableName: "tx_intents", columnName: "wallet_id" },
  { tableName: "tx_intents", columnName: "operation" },
  { tableName: "tx_intents", columnName: "chain_id" },
  { tableName: "tx_intents", columnName: "from_address" },
  { tableName: "tx_intents", columnName: "to_address" },
  { tableName: "tx_intents", columnName: "symbol" },
  { tableName: "tx_intents", columnName: "human_amount" },
  { tableName: "tx_intents", columnName: "raw_amount" },
  { tableName: "tx_intents", columnName: "memo" },
  { tableName: "tx_intents", columnName: "payload_hash" },
  { tableName: "tx_intents", columnName: "idempotency_key" },
  { tableName: "tx_intents", columnName: "status" },
  { tableName: "tx_intents", columnName: "risk_level" },
  { tableName: "tx_intents", columnName: "estimated_fee_json" },
  { tableName: "tx_intents", columnName: "domain_kind" },
  { tableName: "tx_intents", columnName: "workflow_id" },
  { tableName: "tx_intents", columnName: "workflow_stage" },
  { tableName: "tx_intents", columnName: "domain_payload_json" },
  { tableName: "tx_intents", columnName: "provider_snapshot_json" },
  { tableName: "tx_intents", columnName: "summary_json" },
  { tableName: "tx_intents", columnName: "approval_id" },
  { tableName: "tx_intents", columnName: "expires_at" },
  { tableName: "tx_intents", columnName: "tx_id" },
  { tableName: "tx_intents", columnName: "error_code" },
  { tableName: "tx_intents", columnName: "error_message" },
  { tableName: "tx_intents", columnName: "created_at" },
  { tableName: "tx_intents", columnName: "updated_at" },
  { tableName: "approval_events", columnName: "id" },
  { tableName: "approval_events", columnName: "tx_intent_id" },
  { tableName: "approval_events", columnName: "approver_nyx_user_id" },
  { tableName: "approval_events", columnName: "provider" },
  { tableName: "approval_events", columnName: "channel" },
  { tableName: "approval_events", columnName: "status" },
  { tableName: "approval_events", columnName: "approved_at" },
  { tableName: "approval_events", columnName: "denied_at" },
  { tableName: "approval_events", columnName: "expires_at" },
  { tableName: "approval_events", columnName: "created_at" },
  { tableName: "external_approval_deliveries", columnName: "id" },
  { tableName: "external_approval_deliveries", columnName: "approval_id" },
  { tableName: "external_approval_deliveries", columnName: "tx_intent_id" },
  { tableName: "external_approval_deliveries", columnName: "owner_nyx_user_id" },
  { tableName: "external_approval_deliveries", columnName: "provider" },
  { tableName: "external_approval_deliveries", columnName: "subject_type" },
  { tableName: "external_approval_deliveries", columnName: "subject_id" },
  { tableName: "external_approval_deliveries", columnName: "authorization_hash" },
  { tableName: "external_approval_deliveries", columnName: "operation" },
  { tableName: "external_approval_deliveries", columnName: "payload_hash" },
  { tableName: "external_approval_deliveries", columnName: "projection_version" },
  { tableName: "external_approval_deliveries", columnName: "projection_json" },
  { tableName: "external_approval_deliveries", columnName: "projection_hash" },
  { tableName: "external_approval_deliveries", columnName: "tool_name" },
  { tableName: "external_approval_deliveries", columnName: "tool_call_id" },
  { tableName: "external_approval_deliveries", columnName: "status" },
  { tableName: "external_approval_deliveries", columnName: "nyx_request_id" },
  { tableName: "external_approval_deliveries", columnName: "external_expires_at" },
  { tableName: "external_approval_deliveries", columnName: "external_decision" },
  { tableName: "external_approval_deliveries", columnName: "external_decision_channel" },
  { tableName: "external_approval_deliveries", columnName: "external_decided_at" },
  { tableName: "external_approval_deliveries", columnName: "lease_owner" },
  { tableName: "external_approval_deliveries", columnName: "lease_expires_at" },
  { tableName: "external_approval_deliveries", columnName: "lease_version" },
  { tableName: "external_approval_deliveries", columnName: "attempt_count" },
  { tableName: "external_approval_deliveries", columnName: "next_attempt_at" },
  { tableName: "external_approval_deliveries", columnName: "last_error_code" },
  { tableName: "external_approval_deliveries", columnName: "last_http_status" },
  { tableName: "external_approval_deliveries", columnName: "last_checked_at" },
  { tableName: "external_approval_deliveries", columnName: "local_expires_at" },
  { tableName: "external_approval_deliveries", columnName: "created_at" },
  { tableName: "external_approval_deliveries", columnName: "updated_at" },
  { tableName: "ca_auth_sessions", columnName: "id" },
  { tableName: "ca_auth_sessions", columnName: "owner_nyx_user_id" },
  { tableName: "ca_auth_sessions", columnName: "purpose" },
  { tableName: "ca_auth_sessions", columnName: "target_id" },
  { tableName: "ca_auth_sessions", columnName: "wallet_id" },
  { tableName: "ca_auth_sessions", columnName: "chain_id" },
  { tableName: "ca_auth_sessions", columnName: "payload_hash" },
  { tableName: "ca_auth_sessions", columnName: "idempotency_key" },
  { tableName: "ca_auth_sessions", columnName: "provider_session_ref" },
  { tableName: "ca_auth_sessions", columnName: "status" },
  { tableName: "ca_auth_sessions", columnName: "required_proofs" },
  { tableName: "ca_auth_sessions", columnName: "accepted_proofs" },
  { tableName: "ca_auth_sessions", columnName: "masked_guardians_json" },
  { tableName: "ca_auth_sessions", columnName: "expires_at" },
  { tableName: "ca_auth_sessions", columnName: "consumed_at" },
  { tableName: "ca_auth_sessions", columnName: "error_code" },
  { tableName: "ca_auth_sessions", columnName: "created_at" },
  { tableName: "ca_auth_sessions", columnName: "updated_at" },
  { tableName: "tx_dispatches", columnName: "prepare_id" },
  { tableName: "tx_dispatches", columnName: "owner_nyx_user_id" },
  { tableName: "tx_dispatches", columnName: "wallet_id" },
  { tableName: "tx_dispatches", columnName: "wallet_type" },
  { tableName: "tx_dispatches", columnName: "operation" },
  { tableName: "tx_dispatches", columnName: "chain_id" },
  { tableName: "tx_dispatches", columnName: "payload_hash" },
  { tableName: "tx_dispatches", columnName: "state" },
  { tableName: "tx_dispatches", columnName: "worker_dispatch_ref" },
  { tableName: "tx_dispatches", columnName: "tx_id" },
  { tableName: "tx_dispatches", columnName: "signed_digest" },
  { tableName: "tx_dispatches", columnName: "attempt_count" },
  { tableName: "tx_dispatches", columnName: "last_error_code" },
  { tableName: "tx_dispatches", columnName: "claimed_at" },
  { tableName: "tx_dispatches", columnName: "signed_at" },
  { tableName: "tx_dispatches", columnName: "submitted_at" },
  { tableName: "tx_dispatches", columnName: "updated_at" },
  { tableName: "audit_events", columnName: "id" },
  { tableName: "audit_events", columnName: "trace_id" },
  { tableName: "audit_events", columnName: "nyx_user_id" },
  { tableName: "audit_events", columnName: "agent_id" },
  { tableName: "audit_events", columnName: "operation_id" },
  { tableName: "audit_events", columnName: "request_hash" },
  { tableName: "audit_events", columnName: "response_hash" },
  { tableName: "audit_events", columnName: "wallet_id" },
  { tableName: "audit_events", columnName: "chain_id" },
  { tableName: "audit_events", columnName: "approval_id" },
  { tableName: "audit_events", columnName: "tx_id" },
  { tableName: "audit_events", columnName: "risk_level" },
  { tableName: "audit_events", columnName: "status" },
  { tableName: "audit_events", columnName: "error_code" },
  { tableName: "audit_events", columnName: "created_at" }
] as const satisfies readonly DatabaseColumnDefinition[];

export const forbiddenSecretColumnFragments = [
  "private_key",
  "privatekey",
  "mnemonic",
  "wallet_password",
  "walletpassword",
  "raw_keystore",
  "rawkeystore",
  "authorization",
  "delegation_token",
  "provider_secret",
  "verification_code",
  "verification_document",
  "guardian_proof",
  "manager_key",
  "keystore_path",
  "raw_signed_transaction",
  "encrypted_signed_transaction",
  "journal_encryption_key",
  "provider_payload",
  "signed_transaction_nonce",
  "secret"
] as const;

export function findForbiddenSecretColumn(
  columns: readonly DatabaseColumnDefinition[]
): DatabaseColumnDefinition | undefined {
  return columns.find((column) => {
    const normalized = column.columnName.toLowerCase();
    if (normalized === "authorization_hash") {
      return false;
    }
    return forbiddenSecretColumnFragments.some((fragment) => normalized.includes(fragment));
  });
}

export function assertNoForbiddenSecretColumnDefinitions(
  columns: readonly DatabaseColumnDefinition[] = databaseColumnDefinitions
): void {
  const forbiddenColumn = findForbiddenSecretColumn(columns);

  if (forbiddenColumn !== undefined) {
    throw new Error(
      `Forbidden raw secret column detected in ${forbiddenColumn.tableName}: ${forbiddenColumn.columnName}`
    );
  }
}
