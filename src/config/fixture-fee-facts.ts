import {
  assertExternalFileOutsideRepository,
  loadExternalOwnerOnlyFileConfig,
  type ExternalOwnerOnlyFileConfig
} from "./external-owner-only-file.js";

export type FixtureFeeFactsConfig = ExternalOwnerOnlyFileConfig;

const maxFileBytes = 65_536;
const fileSetting = "FIXTURE_FEE_FACTS_FILE";
const forbiddenInlineSettings = [
  "FIXTURE_FEE_FACTS_JSON",
  "FIXTURE_FEE_FACTS_CONTENT",
  "FIXTURE_FEE_FACTS_FILE_CONTENT"
] as const;

export function loadFixtureFeeFactsConfig(
  input: Record<string, string | undefined> = process.env
): FixtureFeeFactsConfig {
  return loadExternalOwnerOnlyFileConfig(input, {
    fileSetting,
    forbiddenInlineSettings,
    maxFileBytes
  });
}

export function assertFixtureFeeFactsOutsideRepository(filePath: string): void {
  assertExternalFileOutsideRepository(filePath, fileSetting);
}
