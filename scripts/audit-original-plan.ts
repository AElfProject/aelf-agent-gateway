import { access, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

interface AuditTarget {
  path: string;
  requiredText?: readonly string[];
}

export interface AuditFailure {
  path: string;
  reason: string;
}

export const v020LiveEvidenceStatuses = ["not_run", "blocked", "failed", "passed"] as const;
export type V020LiveEvidenceStatus = (typeof v020LiveEvidenceStatuses)[number];

const v020LiveEvidenceSurfaces = [
  "local_release_gates",
  "postgres",
  "hosted_nyxid",
  "tdvv",
  "aelf",
  "observation_48h",
  "sanitization"
] as const;

const v020ExternalLiveSurfaces = ["hosted_nyxid", "tdvv", "aelf", "observation_48h"] as const;

const mission2Slug = "2-portkey-sdk-keystore-hardening-01KX18R7";
const mission3Slug = "3-credential-node-live-integration-01KX1E8S";
const mission4Slug = "4-ca-guardian-and-contract-allowlist-write-flow-01KX1JG3";
const mission5Slug = "5-production-persistence-operator-readiness-01KX1S4P";
const mission6Slug = "6-local-approval-audit-dashboard-01KX2MXG";
const mission7Slug = "7-ca-recover-guardian-governed-flow-01KX2T93";
const mission8Slug = "8-readonly-explorer-active-wallet-audit-export-01KX32BX";
const sourcePlanPath = process.env.NYXID_AELF_SOURCE_PLAN_PATH?.trim();

const targets: readonly AuditTarget[] = [
  ...(sourcePlanPath === undefined || sourcePlanPath.length === 0
    ? []
    : [
        {
          path: sourcePlanPath,
          requiredText: ["MVP", "NyxID", "aelf"]
        }
      ]),
  {
    path: "docs/nyxid-aelf-gateway-operator-guide.md",
    requiredText: [
      "NyxID",
      "Credential Node",
      "OpenAPI",
      "verify-nyxid-catalog",
      "docs/nyxid-credential-node-live-checklist.md",
      "sendAelfTransfer",
      "viewAelfContract",
      "prepareAelfContractWrite",
      "sendAelfContractWrite",
      "prepareAelfCaRecover",
      "sendAelfCaRecover",
      "prepareAelfGuardianMutation",
      "sendAelfGuardianMutation",
      "EOA_PROVIDER_MODE=real",
      "PORTKEY_EOA_WALLET_PASSWORD_SOURCE",
      "PORTKEY_CA_ENABLED=true",
      "PORTKEY_CA_RECOVERY_ENABLED=true",
      "PORTKEY_CA_GUARDIAN_MUTATION_ENABLED=true",
      "CONTRACT_WRITE_ENABLED=true",
      "CONTRACT_ALLOWLIST_JSON",
      "GATEWAY_STORAGE_BACKEND=postgres",
      "TX_POLLER_ENABLED=true",
      "GATEWAY_ADVANCED_APPROVAL_POLICY_JSON",
      "getAelfPortfolio",
      "scripts/load-smoke.ts",
      "/approvals/<approval-id>",
      "/admin/audit-dashboard",
      "local browser UI routes",
      "Local Admin Audit Dashboard",
      "setAelfActiveWallet",
      "getAelfTokenList",
      "getAelfscanBlockDetail",
      "getAelfscanStatistics",
      "listAelfscanContractEvents",
      "exportAelfAuditEvents",
      "preview evidence",
      "mobile push approval",
      "Governed CA Recover And Guardian Mutation",
      "Live hosted/mainnet CA recover or guardian mutation evidence remains operator-gated"
    ]
  },
  {
    path: "docs/security-review.md",
    requiredText: [
      "Secret Exposure",
      "Credential Node Credential Boundary",
      "manual-live-verifiable",
      "sendAelfTransfer",
      "prepareId",
      "Portkey SDK signer",
      "Mission 7 CA Recover And Guardian Boundary Review",
      "Ambiguous Broadcast Failure",
      "sendAelfContractWrite",
      "viewAelfContract",
      "CONTRACT_WRITE",
      "Postgres Storage Backend",
      "Tx Poller",
      "Operator Readiness",
      "Portfolio Read-Only",
      "advanced approval policy",
      "Mission 6 Local UI Boundary Review",
      "Local Approval Browser Page",
      "Admin Audit Dashboard",
      "tests/security/local-ui-boundary.test.ts",
      "tests/security/production-readiness-boundary.test.ts",
      "Mission 7 CA Recover And Guardian Boundary Review",
      "prepareAelfCaRecover",
      "sendAelfGuardianMutation",
      "tests/security/ca-operation-redaction.test.ts",
      "Mission 8 Read-Only, Export And Preview Boundary",
      "setAelfActiveWallet",
      "getAelfTokenList",
      "exportAelfAuditEvents",
      "preview evidence",
      "funded tDVV EOA/CA/guardian/recover/contract drills",
      "Production release is nevertheless `blocked`",
      "Mobile push approval"
    ]
  },
  {
    path: "docs/completion-audit.md",
    requiredText: [
      "MVP Must-Have Audit",
      "MVP Non-Goals",
      "Security Audit",
      "Follow-Up Spec Kitty Missions",
      "Credential Node",
      "contract-ready",
      "manual-live-verifiable",
      "scripts/verify-nyxid-catalog.ts",
      "Portkey SDK signer",
      "CA guardian",
      "CA public wallet profile readiness",
      "viewAelfContract",
      "sendAelfContractWrite",
      "Contract write approval/idempotency",
      "Postgres",
      "Tx poller workers",
      "Token/NFT portfolio",
      "Daily/weekly spend limits and address book",
      "scripts/load-smoke.ts",
      "local web approval page",
      "Local admin audit UI",
      "Mission 7 Acceptance Evidence",
      "Mission 8 Acceptance Evidence",
      "FR-010 docs/security/original-plan sync",
      "governed CA recover/guardian prepare-approval-send provider seams",
      "active wallet metadata",
      "extended AelfScan read-only routes",
      "bounded audit export",
      "public preview evidence",
      "Mobile push approval / public dashboard",
      "Real EOA config fail-closed",
      "No untracked MVP or Mission 8 low-risk automation gap remains"
    ]
  },
  {
    path: "docs/nyxid-credential-node-live-checklist.md",
    requiredText: [
      "operator-gated",
      "node register",
      "service add",
      "Catalog OperationId Proof",
      "Read-Only MCP Tool Proof",
      "Sanitized Evidence Template",
      "GATEWAY_TOKEN_NAME"
    ]
  },
  {
    path: "docs/v0.2.0-live-pilot-checklist.md",
    requiredText: [
      "Preflight",
      "Hosted NyxID",
      "tDVV",
      "AELF",
      "48-hour observation",
      "not_run",
      "blocked",
      "failed",
      "passed",
      "GATEWAY_WRITE_MODE=disabled",
      "tx_dispatches"
    ]
  },
  {
    path: "docs/v0.2.0-release-evidence.md",
    requiredText: [
      "v0.2.0-release-evidence",
      "release_command=pnpm verify:release",
      "hosted_nyxid=",
      "tdvv=",
      "aelf=",
      "observation_48h=",
      "sanitization="
    ]
  },
  {
    path: "scripts/verify-nyxid-catalog.ts",
    requiredText: [
      "validateNyxIdCatalogContract",
      "nyxid-catalog: validated",
      "no forbidden operationIds or local UI tools found",
      "getAelfPortfolio",
      "unsafeSendAelfContractWriteReasons",
      "unsafeSendAelfCaRecoverReasons",
      "unsafeSendAelfGuardianMutationReasons",
      "prepareAelfCaRecover",
      "setAelfActiveWallet",
      "getAelfTokenList",
      "getAelfscanBlockDetail",
      "exportAelfAuditEvents"
    ]
  },
  {
    path: "src/domain/nyxid-catalog-contract.ts",
    requiredText: [
      "nyxIdRequiredCatalogOperations",
      "nyxIdForbiddenOperationIds",
      "sendAelfTransfer",
      "viewAelfContract",
      "prepareAelfContractWrite",
      "sendAelfContractWrite",
      "getAelfPortfolio",
      "getAelfApprovalPage",
      "decideAelfApprovalFromPage",
      "getAelfAuditDashboard",
      "renderAelfApprovalUi",
      "renderAelfAuditUi",
      "runAelfTxPoller",
      "configureAelfPolicy",
      "prepareAelfCaRecover",
      "sendAelfCaRecover",
      "prepareAelfGuardianMutation",
      "sendAelfGuardianMutation",
      "setAelfActiveWallet",
      "getAelfTokenList",
      "getAelfscanBlockDetail",
      "getAelfscanStatistics",
      "getAelfscanTokenDetail",
      "getAelfscanNftDetail",
      "listAelfscanContractEvents",
      "exportAelfAuditEvents",
      "rawPortkeyCaGuardianMutation"
    ]
  },
  {
    path: "src/routes/approvals.ts",
    requiredText: ["renderApprovalPage", "text/html", "/approvals/:approvalId/decision", "parseFormDecision"]
  },
  {
    path: "src/ui/approval-page.ts",
    requiredText: [
      "renderApprovalPage",
      "Transfer Approval",
      "Contract Write Approval",
      "CA Recover Approval",
      "CA Guardian Mutation Approval",
      "Preview Evidence",
      "decision=approve",
      "decision=deny"
    ]
  },
  {
    path: "src/routes/admin.ts",
    requiredText: ["renderAuditDashboard", "/admin/audit-dashboard", "allowedAuditDashboardQueryKeys", "exportAelfAuditEvents"]
  },
  {
    path: "src/ui/audit-dashboard.ts",
    requiredText: ["renderAuditDashboard", "Agent / Session", "Amount", "Approval", "buildDashboardHref"]
  },
  {
    path: "tests/integration/approval-ui.test.ts",
    requiredText: [
      "local approval browser UI",
      "CA operation approvals",
      "Preview Evidence",
      "accept",
      "decision=approve",
      "decision=deny",
      "not.toHaveBeenCalled"
    ]
  },
  {
    path: "tests/integration/ca-operation-prepare-send.test.ts",
    requiredText: [
      "CA operation prepare approval send",
      "CA_RECOVERY_DISABLED",
      "CA_GUARDIAN_MUTATION_DISABLED",
      "/ca/recover/send",
      "/ca/guardians/send",
      "preview",
      "rawSignedTransaction"
    ]
  },
  {
    path: "tests/security/ca-operation-redaction.test.ts",
    requiredText: ["CA operation redaction boundary", "rawSignedTransaction", "CA_PROVIDER_SECRET_EXPOSURE"]
  },
  {
    path: "tests/integration/audit-dashboard.test.ts",
    requiredText: ["admin audit dashboard", "bounded filters", "operationId", "getAelfAuditDashboard"]
  },
  {
    path: "tests/security/local-ui-boundary.test.ts",
    requiredText: ["local UI security boundary", "Preview Evidence", "delegation-token-should-not-render", "not.toMatch", "not.toHaveBeenCalled"]
  },
  {
    path: "tests/integration/wallet-balance.test.ts",
    requiredText: ["setAelfActiveWallet", "/wallets/", "/active"]
  },
  {
    path: "tests/integration/portfolio-readonly.test.ts",
    requiredText: ["getAelfTokenList", "/wallets/", "/tokens"]
  },
  {
    path: "tests/integration/explorer-readonly.test.ts",
    requiredText: ["getAelfscanBlockDetail", "getAelfscanStatistics", "listAelfscanContractEvents"]
  },
  {
    path: "tests/integration/admin-audit.test.ts",
    requiredText: ["exportAelfAuditEvents", "format=jsonl", "format=csv"]
  },
  {
    path: "tests/integration/credential-node-routing.test.ts",
    requiredText: ["Credential Node local routing harness", "GATEWAY_UNAVAILABLE", "UNAUTHORIZED"]
  },
  {
    path: "tests/security/credential-node-boundary.test.ts",
    requiredText: ["Credential Node credential boundary", "bearer", "delegation"]
  },
  {
    path: "tests/e2e-readonly/smoke.test.ts",
    requiredText: ["health", "AelfScan", "getAelfTransactionResult", "not.toContain"]
  },
  {
    path: "tests/e2e-write-small-amount/manual-checklist.md",
    requiredText: ["tiny amount", "prepare", "approve", "send", "AelfScan", "EOA_PROVIDER_MODE=real"]
  },
  {
    path: `kitty-specs/${mission2Slug}/spec.md`,
    requiredText: ["FR-001", "FR-012", "NFR-001"]
  },
  {
    path: `kitty-specs/${mission2Slug}/plan.md`,
    requiredText: ["SQLite", "OpenAPI", "Portkey"]
  },
  {
    path: `kitty-specs/${mission2Slug}/quickstart.md`,
    requiredText: ["pnpm", "Real EOA Mode", "sendAelfTransfer"]
  },
  {
    path: `kitty-specs/${mission3Slug}/spec.md`,
    requiredText: ["Credential Node", "FR-006", "FR-008", "contract-ready"]
  },
  {
    path: `kitty-specs/${mission3Slug}/plan.md`,
    requiredText: ["verify-nyxid-catalog", "Credential Node", "Local Credential Node Routing Harness"]
  },
  {
    path: `kitty-specs/${mission3Slug}/quickstart.md`,
    requiredText: ["Manual Hosted NyxID Verification", "verify-nyxid-catalog", "Secret Review Before Commit"]
  },
  {
    path: `kitty-specs/${mission3Slug}/contracts/nyxid-credential-node-contract.md`,
    requiredText: ["Credential Node Registration Template", "Required OperationIds", "Live Evidence Template"]
  },
  {
    path: `kitty-specs/${mission4Slug}/spec.md`,
    requiredText: ["FR-010", "FR-011", "FR-012", "Contract write allowlist"]
  },
  {
    path: `kitty-specs/${mission4Slug}/plan.md`,
    requiredText: ["Catalog, Security, Docs And Completion Audit", "verify-nyxid-catalog", "contract allowlist"]
  },
  {
    path: `kitty-specs/${mission4Slug}/quickstart.md`,
    requiredText: ["Manual Live Evidence", "privateKey", "guardianSecret", "raw signed transaction"]
  },
  {
    path: `kitty-specs/${mission4Slug}/contracts/ca-contract-allowlist-contract.md`,
    requiredText: ["prepareAelfContractWrite", "sendAelfContractWrite", "Forbidden operation IDs"]
  },
  {
    path: `kitty-specs/${mission5Slug}/spec.md`,
    requiredText: ["FR-010", "FR-011", "FR-012", "Portfolio", "Advanced approval policy"]
  },
  {
    path: `kitty-specs/${mission5Slug}/plan.md`,
    requiredText: ["Load/Smoke", "Postgres", "TxPollerService", "verify-nyxid-catalog"]
  },
  {
    path: `kitty-specs/${mission5Slug}/quickstart.md`,
    requiredText: ["Postgres", "Poller One-Shot Check", "Portfolio", "Final Verification Matrix"]
  },
  {
    path: `kitty-specs/${mission5Slug}/contracts/production-readiness-contract.md`,
    requiredText: ["getAelfPortfolio", "Operator Readiness", "Advanced Approval Policy"]
  },
  {
    path: `kitty-specs/${mission6Slug}/spec.md`,
    requiredText: ["FR-001", "FR-010", "local approval", "audit dashboard", "future/operator-gated"]
  },
  {
    path: `kitty-specs/${mission6Slug}/plan.md`,
    requiredText: ["Docs, Completion Audit And Original-Plan Checker", "server-rendered", "verify-nyxid-catalog"]
  },
  {
    path: `kitty-specs/${mission6Slug}/quickstart.md`,
    requiredText: ["approvalUrl", "/admin/audit-dashboard", "audit-original-plan"]
  },
  {
    path: `kitty-specs/${mission6Slug}/contracts/local-ui-contract.md`,
    requiredText: ["GET  /admin/audit-dashboard", "POST /approvals/{approvalId}/decision", "must not be advertised as NyxID MCP tools"]
  },
  {
    path: `kitty-specs/${mission7Slug}/spec.md`,
    requiredText: ["FR-001", "FR-010", "prepareAelfCaRecover", "sendAelfGuardianMutation", "operator-gated"]
  },
  {
    path: `kitty-specs/${mission7Slug}/plan.md`,
    requiredText: ["CA Adapter, Service And Routes", "Approval UI, Audit And Catalog Boundary", "Docs, Security Review And Completion Audit"]
  },
  {
    path: `kitty-specs/${mission7Slug}/quickstart.md`,
    requiredText: ["Recover Prepare / Approve / Send", "Guardian Mutation Prepare / Approve / Send", "Live Evidence Boundary"]
  },
  {
    path: `kitty-specs/${mission7Slug}/contracts/ca-governed-flow-contract.md`,
    requiredText: ["prepareAelfCaRecover", "sendAelfGuardianMutation", "Audit metadata for CA operations"]
  },
  {
    path: `kitty-specs/${mission8Slug}/spec.md`,
    requiredText: ["FR-001", "FR-010", "setAelfActiveWallet", "exportAelfAuditEvents", "Public transaction preview"]
  },
  {
    path: `kitty-specs/${mission8Slug}/plan.md`,
    requiredText: ["Public Preview Evidence", "Catalog, Docs and Completion Audit", "bridge/swap/DAO"]
  },
  {
    path: `kitty-specs/${mission8Slug}/tasks.md`,
    requiredText: ["T013", "T015", "Mission 8 completes low-risk read-only/admin evidence gaps"]
  },
  {
    path: "scripts/load-smoke.ts",
    requiredText: ["runLocalLoadSmoke", "getAelfPortfolio", "ADDRESS_BOOK_DENIED", "TxPollerService"]
  },
  {
    path: "tests/ops/load-smoke.test.ts",
    requiredText: ["deterministic local load smoke", "policyDeniedCreatedIntents", "pollerSecondRun"]
  },
  {
    path: "tests/security/production-readiness-boundary.test.ts",
    requiredText: ["Postgres DSN credential", "runAelfTxPoller", "getAelfPortfolio"]
  }
];

export async function auditOriginalPlan(
  rootDir = resolve(fileURLToPath(new URL("..", import.meta.url)))
): Promise<AuditFailure[]> {
  const failures: AuditFailure[] = [];

  for (const target of targets) {
    const absolutePath = resolveTarget(rootDir, target.path);
    const content = await readTarget(absolutePath);

    if (content === undefined) {
      failures.push({ path: target.path, reason: "missing file" });
      continue;
    }

    for (const text of target.requiredText ?? []) {
      if (!content.includes(text)) {
        failures.push({ path: target.path, reason: `missing required evidence: ${text}` });
      }
    }
  }

  const releaseEvidencePath = "docs/v0.2.0-release-evidence.md";
  const releaseEvidence = await readTarget(resolveTarget(rootDir, releaseEvidencePath));
  if (releaseEvidence !== undefined) {
    for (const reason of validateV020ReleaseEvidence(releaseEvidence)) {
      failures.push({ path: releaseEvidencePath, reason });
    }
  }

  return failures;
}

export function validateV020ReleaseEvidence(markdown: string): string[] {
  const failures: string[] = [];
  const block = extractEvidenceBlock(markdown);
  if (block === undefined) {
    return ["missing v0.2.0 release evidence block"];
  }

  const values = new Map<string, string>();
  for (const line of block.split(/\r?\n/u).map((entry) => entry.trim()).filter(Boolean)) {
    const separator = line.indexOf("=");
    if (separator <= 0) {
      failures.push(`invalid evidence line: ${line}`);
      continue;
    }
    const key = line.slice(0, separator);
    const value = line.slice(separator + 1).trim();
    if (values.has(key)) {
      failures.push(`duplicate evidence key: ${key}`);
      continue;
    }
    values.set(key, value);
  }

  const overall = values.get("overall");
  if (!isEvidenceStatus(overall) || overall === "not_run") {
    failures.push("overall must be blocked, failed, or passed");
  }
  if (!/^[0-9a-f]{7,40}$/iu.test(values.get("release_revision") ?? "")) {
    failures.push("release_revision must be a 7-40 character git revision");
  }
  if (values.get("release_command") !== "pnpm verify:release") {
    failures.push("release_command must be pnpm verify:release");
  }

  const statuses = new Map<string, V020LiveEvidenceStatus>();
  for (const surface of v020LiveEvidenceSurfaces) {
    const status = values.get(surface);
    if (!isEvidenceStatus(status)) {
      failures.push(`${surface} must be one of ${v020LiveEvidenceStatuses.join(", ")}`);
    } else {
      statuses.set(surface, status);
    }

    const evidence = values.get(`${surface}_evidence`)?.trim() ?? "";
    if (isPlaceholderEvidence(evidence)) {
      failures.push(`${surface}_evidence must contain concrete evidence or an explicit blocker`);
    }
    if (status === "passed" && containsBlockedOrNonExecutedEvidence(evidence)) {
      failures.push(`${surface} cannot pass with non-executed or blocked evidence`);
    }
  }

  if (overall === "passed") {
    for (const surface of v020LiveEvidenceSurfaces) {
      if (statuses.get(surface) !== "passed") {
        failures.push(`overall cannot pass while ${surface} is ${statuses.get(surface) ?? "invalid"}`);
      }
    }
  }
  if (
    overall === "passed" &&
    v020ExternalLiveSurfaces.some((surface) => statuses.get(surface) !== "passed")
  ) {
    failures.push("overall cannot pass before every external live surface passes");
  }

  return failures;
}

async function main(): Promise<void> {
  const failures = await auditOriginalPlan();

  if (failures.length === 0) {
    console.log("completion-audit: all required evidence is present");
    return;
  }
  for (const failure of failures) {
    console.error(`${failure.path}: ${failure.reason}`);
  }
  process.exitCode = 1;
}

function resolveTarget(rootDir: string, path: string): string {
  if (path.startsWith("/")) {
    return path;
  }

  return resolve(rootDir, path);
}

async function readTarget(path: string): Promise<string | undefined> {
  try {
    await access(path);
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
}

function extractEvidenceBlock(markdown: string): string | undefined {
  const match = markdown.match(/<!--\s*v0\.2\.0-release-evidence\s*\n([\s\S]*?)-->/u);
  return match?.[1];
}

function isEvidenceStatus(value: string | undefined): value is V020LiveEvidenceStatus {
  return v020LiveEvidenceStatuses.includes(value as V020LiveEvidenceStatus);
}

function isPlaceholderEvidence(value: string): boolean {
  return value.length < 8 || /^(?:n\/?a|none|todo|tbd|pending|unknown|-+)$/iu.test(value);
}

function containsBlockedOrNonExecutedEvidence(value: string): boolean {
  return [
    /\b(?:not[ _-]?run|not executed|never executed|blocked|unavailable|not available|pending)\b/iu,
    /\b(?:has|have|had) not (?:started|run|completed|executed|occurred)\b/iu,
    /\bno\b.{0,256}\b(?:credentials?|accounts?|fixtures?|guardians?|funds?|funding|budgets?|contracts?|endpoints?|deployments?|windows?)\b.{0,128}\b(?:available|configured|provided|approved|started|completed)\b/iu
  ].some((pattern) => pattern.test(value));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  void main();
}
