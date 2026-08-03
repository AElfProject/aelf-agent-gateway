import type {
  ApprovalSummary,
  ApprovalTransferIntentPublic
} from "../services/approval-service.js";
import type { CaOperationIntentPublic } from "../services/ca-operation-service.js";
import type { ContractWriteIntentPublic } from "../services/contract-write-service.js";
import { html, joinHtml, redactedText, renderHtmlDocument, type HtmlFragment } from "./html.js";

type ApprovalIntentSummary = ApprovalTransferIntentPublic | ContractWriteIntentPublic | CaOperationIntentPublic;

export function renderApprovalPage(approval: ApprovalSummary): string {
  const summary = approval.summary;
  const title = approvalTitle(summary);
  const preview = readPreview(summary);

  return renderHtmlDocument({
    title,
    body: joinHtml([
      html`<h1>${title}</h1>`,
      renderStatusSection(approval),
      preview === undefined ? html`` : renderPreviewSection(preview),
      isCaOperationSummary(summary)
        ? renderCaOperationSummary(approval, summary)
        : isContractWriteSummary(summary)
        ? renderContractWriteSummary(approval, summary)
        : renderTransferSummary(approval, summary),
      renderDecisionForms(approval)
    ])
  });
}

function renderStatusSection(approval: ApprovalSummary): HtmlFragment {
  return renderDefinitionList([
    ["Approval ID", approval.approvalId],
    ["Prepare ID", approval.prepareId],
    ["Approval status", approval.status],
    ["Risk", approval.riskLevel],
    ["Expires at", approval.expiresAt],
    ["Decided at", approval.decidedAt ?? "Not decided"],
    ["Wallet", approval.walletId],
    ["Chain", approval.chainId]
  ]);
}

function renderTransferSummary(approval: ApprovalSummary, summary: ApprovalTransferIntentPublic): HtmlFragment {
  return joinHtml([
    html`<h2>Transfer Details</h2>`,
    renderDefinitionList([
      ["From", summary.from],
      ["To", summary.to],
      ["Chain", summary.chainId],
      ["Symbol", summary.symbol],
      ["Amount", summary.amount],
      ["Raw amount", summary.rawAmount],
      ["Memo", summary.memo ?? ""],
      ["Estimated fee", formatEstimatedFee(summary.estimatedFee)],
      ["Intent status", summary.status],
      ["Approval URL", summary.approvalUrl ?? `/approvals/${approval.approvalId}`]
    ])
  ]);
}

function renderContractWriteSummary(
  approval: ApprovalSummary,
  summary: ContractWriteIntentPublic
): HtmlFragment {
  return joinHtml([
    html`<h2>Contract Write Details</h2>`,
    renderDefinitionList([
      ["From", summary.from],
      ["Contract", summary.contractAddress],
      ["Method", summary.methodName],
      ["Operation", summary.operation],
      ["Chain", summary.chainId],
      ["Params hash", summary.paramsHash],
      ["Payload hash", summary.payloadHash],
      ["Intent status", summary.status],
      ["Approval URL", summary.approvalUrl ?? `/approvals/${approval.approvalId}`]
    ])
  ]);
}

function renderCaOperationSummary(
  approval: ApprovalSummary,
  summary: CaOperationIntentPublic
): HtmlFragment {
  const actionRows =
    summary.operation === "CA_RECOVER"
      ? [
          ["Recover target type", summary.recoverTarget?.type],
          ["Recover target", summary.recoverTarget?.identifier]
        ] as const
      : [
          ["Guardian action", summary.action],
          ["Guardian type", summary.guardian?.type],
          ["Guardian", summary.guardian?.identifier],
          ["Guardian label", summary.guardian?.label]
        ] as const;

  return joinHtml([
    html`<h2>CA Operation Details</h2>`,
    renderDefinitionList([
      ["Operation", summary.operation],
      ["From", summary.from],
      ["Wallet", summary.walletId],
      ["Chain", summary.chainId],
      ["CA hash", summary.caHash],
      ["CA address", summary.caAddress],
      ...actionRows,
      ["Payload hash", summary.payloadHash],
      ["Intent status", summary.status],
      ["Approval URL", summary.approvalUrl ?? `/approvals/${approval.approvalId}`]
    ])
  ]);
}

function readPreview(summary: ApprovalIntentSummary): ApprovalIntentSummary["preview"] | undefined {
  return (summary as { preview?: ApprovalIntentSummary["preview"] }).preview;
}

function renderPreviewSection(preview: ApprovalIntentSummary["preview"]): HtmlFragment {
  return joinHtml([
    html`<h2>Preview Evidence</h2>`,
    renderDefinitionList([
      ["Operation", preview.operation],
      ["Chain", preview.chainId],
      ["Payload hash", preview.payloadHash],
      ["Risk", preview.riskLevel],
      ["Expires at", preview.expiresAt],
      ["Summary", preview.summary]
    ])
  ]);
}

function renderDecisionForms(approval: ApprovalSummary): HtmlFragment {
  if (approval.status !== "PENDING") {
    return html`<p>Approval is ${approval.status}; no further decision is available.</p>`;
  }

  const approveAction = `/approvals/${approval.approvalId}/decision?decision=approve`;
  const denyAction = `/approvals/${approval.approvalId}/decision?decision=deny`;

  return joinHtml([
    html`<h2>Decision</h2>`,
    html`<form method="post" action="${approveAction}"><button type="submit">Approve</button></form>`,
    html`<form method="post" action="${denyAction}"><button type="submit">Deny</button></form>`
  ]);
}

function renderDefinitionList(rows: ReadonlyArray<readonly [string, unknown]>): HtmlFragment {
  const items = rows.map(([term, value]) => html`<dt>${term}</dt><dd>${redactedText(value)}</dd>`);

  return joinHtml([html`<dl>`, joinHtml(items), html`</dl>`]);
}

function formatEstimatedFee(value: ApprovalTransferIntentPublic["estimatedFee"]): string {
  if (value === undefined) {
    return "Unavailable";
  }

  if (isEstimatedFee(value)) {
    return `${value.amount} ${value.symbol} (${value.rawAmount} raw, ${value.decimals} decimals)`;
  }

  return JSON.stringify(value);
}

function approvalTitle(summary: ApprovalIntentSummary): string {
  if (isCaOperationSummary(summary)) {
    return summary.operation === "CA_RECOVER" ? "CA Recover Approval" : "CA Guardian Mutation Approval";
  }

  return isContractWriteSummary(summary) ? "Contract Write Approval" : "Transfer Approval";
}

function isContractWriteSummary(summary: ApprovalIntentSummary): summary is ContractWriteIntentPublic {
  return "operation" in summary && summary.operation === "CONTRACT_WRITE";
}

function isCaOperationSummary(summary: ApprovalIntentSummary): summary is CaOperationIntentPublic {
  return (
    "operation" in summary &&
    (summary.operation === "CA_RECOVER" || summary.operation === "CA_GUARDIAN_MUTATION")
  );
}

function isEstimatedFee(value: ApprovalTransferIntentPublic["estimatedFee"]): value is {
  amount: string;
  symbol: string;
  rawAmount: string;
  decimals: number;
} {
  return (
    value !== undefined &&
    typeof value.amount === "string" &&
    typeof value.symbol === "string" &&
    typeof value.rawAmount === "string" &&
    typeof value.decimals === "number"
  );
}
