import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  nyxIdV030RequiredCatalogOperations,
  validateNyxIdCatalogContract
} from "../src/domain/nyxid-catalog-contract.js";
import { buildCatalogVerifierApp } from "./verify-nyxid-catalog.js";

const beginMarker = "<!-- BEGIN GENERATED:NYXID_OPENAPI_CATALOG -->";
const endMarker = "<!-- END GENERATED:NYXID_OPENAPI_CATALOG -->";
const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const mission12OperationCount = 72;
const defaultReadmePaths = [
  resolve(repositoryRoot, "README.md"),
  resolve(repositoryRoot, "README.zh-CN.md")
] as const;

interface RuntimeOpenApiOperation {
  operationId?: unknown;
}

interface RuntimeOpenApiDocument {
  paths?: Record<string, Record<string, RuntimeOpenApiOperation>>;
}

export async function generateRuntimeApiSection(): Promise<string> {
  const app = await buildCatalogVerifierApp();
  try {
    await app.ready();
    const response = await app.inject({ method: "GET", url: "/openapi.json" });
    if (response.statusCode !== 200) {
      throw new Error(`Runtime OpenAPI returned HTTP ${response.statusCode}`);
    }
    const document = response.json<RuntimeOpenApiDocument>();
    const validation = validateNyxIdCatalogContract(document);
    if (!validation.valid) {
      throw new Error("Runtime OpenAPI does not satisfy the exact NyxID catalog contract");
    }

    const rows = nyxIdV030RequiredCatalogOperations.map((operation) => {
      const runtimeOperation = document.paths?.[operation.path]?.[operation.method];
      if (runtimeOperation?.operationId !== operation.operationId) {
        throw new Error(
          `Runtime OpenAPI operation mismatch for ${operation.method.toUpperCase()} ${operation.path}`
        );
      }
      return `| ${operation.method.toUpperCase()} | \`${operation.path}\` | \`${operation.operationId}\` |`;
    });
    if (rows.length !== mission12OperationCount) {
      throw new Error("Runtime OpenAPI is not the exact Mission 12 operation count");
    }

    return [
      beginMarker,
      `### NyxID Exact Catalog (${rows.length})`,
      "",
      "| Method | Path | operationId |",
      "| --- | --- | --- |",
      ...rows,
      endMarker
    ].join("\n");
  } finally {
    await app.close();
  }
}

export function extractGeneratedApiSection(markdown: string): string {
  const beginCount = markdown.split(beginMarker).length - 1;
  const endCount = markdown.split(endMarker).length - 1;
  if (beginCount !== 1 || endCount !== 1) {
    throw new Error(
      "README must contain exactly one begin marker and exactly one end marker for the generated NyxID OpenAPI catalog"
    );
  }
  const start = markdown.indexOf(beginMarker);
  const end = markdown.indexOf(endMarker);
  if (start >= end) {
    throw new Error("README generated NyxID OpenAPI catalog markers are in the wrong order");
  }
  return markdown.slice(start, end + endMarker.length);
}

export function assertApiDocsSynchronized(markdown: string, generated: string): void {
  if (extractGeneratedApiSection(markdown) !== generated) {
    throw new Error("README NyxID OpenAPI catalog is out of sync; run pnpm exec tsx scripts/generate-api-docs.ts");
  }
}

export function replaceGeneratedApiSection(markdown: string, generated: string): string {
  const existing = extractGeneratedApiSection(markdown);
  return markdown.replace(existing, generated);
}

async function main(): Promise<void> {
  try {
    const generated = await generateRuntimeApiSection();
    const readmes = await Promise.all(
      defaultReadmePaths.map(async (path) => ({ path, markdown: await readFile(path, "utf8") }))
    );
    if (process.argv.includes("--check")) {
      for (const readme of readmes) {
        assertApiDocsSynchronized(readme.markdown, generated);
      }
      console.log(
        `api-docs: ${readmes.length} README files match ${nyxIdV030RequiredCatalogOperations.length} runtime operations`
      );
      return;
    }
    await Promise.all(
      readmes.map(async (readme) => {
        const updated = replaceGeneratedApiSection(readme.markdown, generated);
        await writeFile(readme.path, updated, "utf8");
      })
    );
    console.log(
      `api-docs: updated ${readmes.length} README files with ${nyxIdV030RequiredCatalogOperations.length} runtime operations`
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : "API documentation generation failed");
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  void main();
}
