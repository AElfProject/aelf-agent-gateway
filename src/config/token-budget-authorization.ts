import {
  assertExternalFileOutsideRepository,
  loadExternalOwnerOnlyFileConfig
} from "./external-owner-only-file.js";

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
export function loadTokenBudgetAuthorizationConfig(
  input: Record<string, string | undefined> = process.env
): TokenBudgetAuthorizationConfig {
  return loadExternalOwnerOnlyFileConfig(input, {
    fileSetting: "TOKEN_BUDGET_AUTHORIZATION_FILE",
    forbiddenInlineSettings,
    maxFileBytes
  });
}

export function assertTokenBudgetAuthorizationOutsideRepository(filePath: string): void {
  assertExternalFileOutsideRepository(filePath, "TOKEN_BUDGET_AUTHORIZATION_FILE");
}
