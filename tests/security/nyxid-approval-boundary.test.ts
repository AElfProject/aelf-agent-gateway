import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { createInMemoryGatewayMetrics } from "../../src/plugins/metrics.js";
import { createInMemoryAuditService } from "../../src/services/audit-service.js";
import { redactApprovalTelemetry } from "../../src/domain/secret-redaction.js";
import { renderNyxApprovalDoctorReport } from "../../scripts/nyxid-approval-doctor.js";
import { scanSecretLeaks } from "../../scripts/secret-scan.js";

const root = resolve(import.meta.dirname, "../..");
const execFileAsync = promisify(execFile);

describe("NyxID approval security boundary", () => {
  it("keeps captured HTTP, DB-shaped, audit, metric, and doctor surfaces secret-free", () => {
    const secret = "Bearer captured-secret-token";
    const captured = redactApprovalTelemetry({
      outboundHttp: {
        Authorization: secret,
        projection: { memo: "private memo", params: { secret: "projection-secret" } }
      },
      databaseRow: {
        accessToken: "db-access-token",
        signedBytes: "signed-transaction-bytes",
        providerPayload: { rawBody: "raw-upstream-body" }
      },
      apiEnvelope: { error: { code: "APPROVAL_PROVIDER_UNAVAILABLE" } },
      log: { rawError: "https://host/path?access_token=secret" }
    });
    const metrics = createInMemoryGatewayMetrics();
    metrics.incrementCounter("approval_provider_error_total", { class: "unavailable" });
    const audit = createInMemoryAuditService();
    const stored = audit.record({
      traceId: "trace-safe",
      operationId: "prepareAelfTransfer",
      status: "FAILURE",
      errorCode: "APPROVAL_PROVIDER_UNAVAILABLE",
      Authorization: secret,
      providerPayload: { rawBody: "raw-upstream-body" }
    } as never);
    const doctor = renderNyxApprovalDoctorReport({
      traceId: "doctor-safe",
      status: "degraded",
      checks: [{ code: "SESSION_REACHABILITY", status: "fail", remediation: "SESSION_UNREACHABLE" }]
    }, "json");

    const serialized = JSON.stringify({ captured, metrics: metrics.snapshot(), stored, doctor });
    for (const forbidden of [
      "captured-secret-token",
      "private memo",
      "projection-secret",
      "db-access-token",
      "signed-transaction-bytes",
      "raw-upstream-body",
      "access_token=secret"
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it("denies Nyx, session, delivery, token, and profile imports from signer and transaction workers", async () => {
    const files = [
      "src/adapters/wallet-type-signer.ts",
      "provider-worker/index.ts",
      "provider-worker/server.ts",
      "provider-worker/rpc.ts",
      "provider-worker/providers/eoa.ts",
      "provider-worker/providers/ca.ts",
      "provider-worker/providers/domain-contract-planner.ts"
    ];
    const forbidden = [/nyxid/iu, /approval-(?:session|delivery|coordinator|provider)/iu, /token/iu, /profile/iu];

    for (const file of files) {
      const imports = await parsedImports(file);
      for (const dependency of imports) {
        expect(forbidden.some((pattern) => pattern.test(dependency)), `${file} -> ${dependency}`).toBe(false);
      }
    }
  });

  it("keeps approval domain pure and Nyx adapters isolated from wallet and dispatch internals", async () => {
    for (const file of ["src/domain/approval-projection.ts", "src/domain/approval-state.ts"]) {
      const imports = await parsedImports(file);
      expect(imports.some((dependency) =>
        /fastify|node:fs|https?:|\/db\/(?:client|postgres-client|unit-of-work|repositories)|\/adapters\/|\/workers\//u.test(dependency)
      ), file).toBe(false);
    }

    for (const file of ["src/adapters/nyxid-approval-client.ts", "src/adapters/nyxid-approval-session.ts"]) {
      const imports = await parsedImports(file);
      expect(imports.some((dependency) =>
        /wallet|signer|tx-intent|tx-dispatch|provider-worker/u.test(dependency)
      ), file).toBe(false);
    }

    const appImports = await parsedImports("src/app.ts");
    expect(appImports).toEqual(expect.arrayContaining([
      "./adapters/nyxid-approval-session.js",
      "./services/approval-delivery-service.js",
      "./workers/approval-delivery-worker.js"
    ]));
  });

  it("proves the import parser detects a controlled forbidden graph", () => {
    expect(parseImports("import { token } from './nyxid-approval-session.js';\nvoid token;", "fixture.ts"))
      .toEqual(["./nyxid-approval-session.js"]);
  });

  it("scans tracked README and test credentials, excludes binary, and fails closed for oversized text", async () => {
    const fixtureRoot = await mkdtemp(join(tmpdir(), "approval-secret-scan-"));
    const secret = ["Bearer", "tracked-readme-secret-value"].join(" ");
    const testSecret = ["Bearer", "tracked-test-credential-value"].join(" ");
    const privateKey = ["real", "private", "key", "value", "that", "must", "be", "found"].join("-");
    const privateKeyField = ["private", "Key"].join("");
    const oversizedSecret = ["Bearer", "oversized-secret-value"].join(" ");
    try {
      await execFileAsync("git", ["init", "--quiet", fixtureRoot]);
      await mkdir(join(fixtureRoot, ".github", "workflows"), { recursive: true });
      await mkdir(join(fixtureRoot, "tests", "security"), { recursive: true });
      await writeFile(join(fixtureRoot, "README.md"), `Authorization: ${secret}\n`, "utf8");
      await writeFile(
        join(fixtureRoot, ".github", "workflows", "probe.yml"),
        `authorization: ${secret}\n`,
        "utf8"
      );
      await writeFile(
        join(fixtureRoot, "tests", "security", "redaction.test.ts"),
        [
          'const placeholder = { privateKey: "synthetic-test-placeholder" };',
          `const fixture = "Authorization: ${testSecret}";`,
          `const fake = { ${privateKeyField}: "${privateKey}" };`,
          `const mixed = { privateKey: "synthetic-test-placeholder", ${privateKeyField}: "${privateKey}" };`
        ].join("\n"),
        "utf8"
      );
      await writeFile(join(fixtureRoot, "binary.dat"), Buffer.from([0, 1, 2, 3]));
      await writeFile(
        join(fixtureRoot, "oversized-binary.dat"),
        Buffer.concat([Buffer.from([0]), Buffer.alloc(1024 * 1024 + 1, 1)])
      );
      await writeFile(
        join(fixtureRoot, "oversized.txt"),
        `${"a".repeat(1024 * 1024 + 1)}\nAuthorization: ${oversizedSecret}\n`,
        "utf8"
      );
      await execFileAsync("git", ["-C", fixtureRoot, "add", "."]);

      const findings = await scanSecretLeaks({ rootDir: fixtureRoot });
      const output = JSON.stringify(findings);

      expect(findings).toEqual([
        { file: ".github/workflows/probe.yml", line: 1, reason: "bearer credential" },
        { file: "README.md", line: 1, reason: "bearer credential" },
        { file: "oversized.txt", line: 1, reason: "tracked text exceeds scan limit" },
        { file: "tests/security/redaction.test.ts", line: 2, reason: "bearer credential" },
        { file: "tests/security/redaction.test.ts", line: 3, reason: "private key field" },
        { file: "tests/security/redaction.test.ts", line: 4, reason: "private key field" }
      ]);
      expect(output).not.toContain(secret);
      expect(output).not.toContain("tracked-readme-secret-value");
      expect(output).not.toContain("tracked-test-credential-value");
      expect(output).not.toContain(privateKey);
      expect(output).not.toContain("oversized-secret-value");
    } finally {
      await rm(fixtureRoot, { recursive: true, force: true });
    }
  });
});

async function parsedImports(file: string): Promise<string[]> {
  return parseImports(await readFile(resolve(root, file), "utf8"), file);
}

function parseImports(source: string, file: string): string[] {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const imports: string[] = [];
  for (const statement of parsed.statements) {
    if (
      (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
      statement.moduleSpecifier !== undefined &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      imports.push(statement.moduleSpecifier.text.replaceAll("\\", "/"));
    }
  }
  return imports;
}
