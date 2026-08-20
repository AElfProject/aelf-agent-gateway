import { existsSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

export interface ExternalOwnerOnlyFileConfig {
  readonly filePath: string | undefined;
  readonly maxFileBytes: number;
}

const repositoryRoot = findRepositoryRoot(path.dirname(fileURLToPath(import.meta.url)));

export function loadExternalOwnerOnlyFileConfig(
  input: Record<string, string | undefined>,
  options: {
    readonly fileSetting: string;
    readonly forbiddenInlineSettings: readonly string[];
    readonly maxFileBytes: number;
  }
): ExternalOwnerOnlyFileConfig {
  for (const setting of options.forbiddenInlineSettings) {
    if (input[setting] !== undefined) {
      throw new Error(`${setting} is forbidden; configure only ${options.fileSetting}`);
    }
  }

  const configuredPath = input[options.fileSetting];
  if (configuredPath === undefined) {
    return { filePath: undefined, maxFileBytes: options.maxFileBytes };
  }
  const filePath = configuredPath.trim();
  if (
    filePath.length === 0 ||
    filePath.length > 1_024 ||
    filePath.includes("\0") ||
    !path.isAbsolute(filePath)
  ) {
    throw new Error(`${options.fileSetting} must be a non-empty absolute path`);
  }
  const normalizedPath = path.normalize(filePath);
  assertExternalFileOutsideRepository(normalizedPath, options.fileSetting);
  return { filePath: normalizedPath, maxFileBytes: options.maxFileBytes };
}

export function assertExternalFileOutsideRepository(filePath: string, setting: string): void {
  const relative = path.relative(repositoryRoot, filePath);
  if (relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== "..")) {
    throw new Error(`${setting} must be outside the repository`);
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
