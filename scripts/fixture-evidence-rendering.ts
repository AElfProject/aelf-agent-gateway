import type { PublicFixtureEvidence } from "../src/domain/fixture-closure.js";

export function serializeFixtureEvidenceJson(evidence: PublicFixtureEvidence): string {
  return `${JSON.stringify(evidence, null, 2)}\n`;
}

export function buildFixtureEvidenceMarkdown(evidence: PublicFixtureEvidence): string {
  const lines = [
    "# Fixture Closure Evidence / Fixture 关闭证据",
    "",
    `Run / 运行：\`${escapeMarkdown(evidence.runId)}\``,
    "",
    `Revision / 修订：\`${escapeMarkdown(evidence.revision)}\``,
    "",
    `Generated at / 生成时间：\`${escapeMarkdown(evidence.generatedAt)}\``,
    "",
    `Terminal status / 终态：\`${evidence.terminalStatus}\``,
    "",
    "| Step | Operation | Chain | Role | Public address | Symbol / ID | Amount / quantity | txId | AElfScan | Effect | Status |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...evidence.steps.map((step) => `| ${[
      step.stepId, step.operation, step.chainId, step.walletRole, step.address,
      [step.symbol, step.publicId].filter(Boolean).join(" / ") || "-",
      [step.amountRaw, step.quantity].filter(Boolean).join(" / ") || "-",
      step.transactionId, step.aelfScanUrl, `${step.effect.kind} ${step.effect.digest}`,
      step.terminalStatus
    ].map(escapeMarkdown).join(" | ")} |`),
    ""
  ];
  return lines.join("\n");
}

function escapeMarkdown(value: unknown): string {
  return String(value).replaceAll("|", "\\|").replaceAll("\n", " ");
}
