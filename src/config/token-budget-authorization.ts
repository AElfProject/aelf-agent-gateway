import { existsSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

export interface TokenBudgetAuthorizationConfig {
  readonly filePath: string | undefined;
  readonly maxFileBytes: number;
}

const maxFileBytes = 65_536;
const forbiddenInlineSettings = [
  "TOKEN_BUDGET_AUTHORIZATION_JSON",
  "TOKEN_BUDGET_AUTHORIZATION_CONTENT",
  "TOKEN_BUDGET_AUTHORIZATION_FILE_CONTENT"
] as const;
const repositoryRoot = findRepositoryRoot(path.dirname(fileURLToPath(import.meta.url)));

export function loadTokenBudgetAuthorizationConfig(
  input: Record<string, string | undefined> = process.env
): TokenBudgetAuthorizationConfig {
  for (const setting of forbiddenInlineSettings) {
    if (input[setting] !== undefined) {
      throw new Error(`${setting} is forbidden; configure only TOKEN_BUDGET_AUTHORIZATION_FILE`);
    }
  }

  const configuredPath = input.TOKEN_BUDGET_AUTHORIZATION_FILE;
  if (configuredPath === undefined) {
    return { filePath: undefined, maxFileBytes };
  }
  const filePath = configuredPath.trim();
  if (
    filePath.length === 0 ||
    filePath.length > 1_024 ||
    filePath.includes("\0") ||
    !path.isAbsolute(filePath)
  ) {
    throw new Error("TOKEN_BUDGET_AUTHORIZATION_FILE must be a non-empty absolute path");
  }
  const normalizedPath = path.normalize(filePath);
  assertTokenBudgetAuthorizationOutsideRepository(normalizedPath);
  return { filePath: normalizedPath, maxFileBytes };
}

export function assertTokenBudgetAuthorizationOutsideRepository(filePath: string): void {
  const relative = path.relative(repositoryRoot, filePath);
  if (relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== "..")) {
    throw new Error("TOKEN_BUDGET_AUTHORIZATION_FILE must be outside the repository");
  }
}

function findRepositoryRoot(start: string): string {
  let current = path.resolve(start);
  while (true) {
    if (existsSync(path.join(current, "package.json"))) {
      return realpathSync(current);
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return realpathSync(process.cwd());
    }
    current = parent;
  }
}
