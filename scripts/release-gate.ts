import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export interface ReleaseGate {
  id: string;
  command: string;
  args: readonly string[];
}

export type ReleaseGateRunner = (gate: ReleaseGate) => Promise<void>;

export const releaseGates: readonly ReleaseGate[] = [
  gate("secret-scan", "secret:scan"),
  gate("typecheck", "typecheck"),
  gate("lint", "lint"),
  gate("build", "build"),
  gate("worker-build", "worker:build"),
  gate("domain-provider-doctor", "doctor:domain-providers"),
  gate("full-test", "test"),
  gate("contract-test", "test:contract"),
  gate("security-test", "test:security"),
  gate("provider-contract", "test:provider"),
  gate("provider-runtime", "test:provider-runtime"),
  gate("exact-catalog", "verify:catalog"),
  gate("api-docs-sync", "docs:api:check"),
  gate("completion-audit", "verify:completion"),
  gate("load-smoke", "smoke:load"),
  gate("coverage", "test:coverage"),
  gate("postgres", "test:postgres"),
  gate("dependency-audit", "audit:dependencies")
];

export async function runReleaseGates(
  gates: readonly ReleaseGate[] = releaseGates,
  runner: ReleaseGateRunner = runChildGate
): Promise<{ completed: string[] }> {
  const completed: string[] = [];

  for (const releaseGate of gates) {
    await runner(releaseGate);
    completed.push(releaseGate.id);
  }

  return { completed };
}

async function runChildGate(releaseGate: ReleaseGate): Promise<void> {
  console.log(`release-gate: running ${releaseGate.id}`);
  await new Promise<void>((resolve, reject) => {
    const child = spawn(releaseGate.command, [...releaseGate.args], {
      env: process.env,
      stdio: "inherit"
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(
        new Error(
          `Release gate ${releaseGate.id} failed ${signal === null ? `with exit code ${String(code)}` : `from signal ${signal}`}`
        )
      );
    });
  });
}

function gate(id: string, script: string): ReleaseGate {
  return {
    id,
    command: process.platform === "win32" ? "pnpm.cmd" : "pnpm",
    args: [script]
  };
}

async function main(): Promise<void> {
  try {
    const result = await runReleaseGates();
    console.log(`release-gate: completed ${result.completed.length} gates`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Release gate failed");
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  void main();
}
