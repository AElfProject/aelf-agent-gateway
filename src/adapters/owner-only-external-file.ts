import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";

export type OwnerOnlyExternalFileFailure =
  | "UNAVAILABLE"
  | "UNSAFE"
  | "PERMISSIONS"
  | "TOO_LARGE";

const noFollow = constants.O_NOFOLLOW ?? 0;

export async function readOwnerOnlyExternalFile(input: {
  readonly filePath: string;
  readonly maxFileBytes: number;
  readonly assertOutsideRepository: (filePath: string) => void;
  readonly unavailable: (failure: OwnerOnlyExternalFileFailure) => Error;
  readonly isUnavailable: (error: unknown) => boolean;
}): Promise<string> {
  let canonicalPath: string;
  try {
    const configuredStat = await lstat(input.filePath);
    if (configuredStat.isSymbolicLink()) {
      throw input.unavailable("UNSAFE");
    }
    canonicalPath = await realpath(input.filePath);
    input.assertOutsideRepository(canonicalPath);
  } catch (error) {
    if (input.isUnavailable(error)) throw error;
    throw input.unavailable(nodeErrorCode(error) === "ELOOP" ? "UNSAFE" : "UNAVAILABLE");
  }

  let handle;
  try {
    handle = await open(canonicalPath, constants.O_RDONLY | noFollow);
  } catch (error) {
    throw input.unavailable(nodeErrorCode(error) === "ELOOP" ? "UNSAFE" : "UNAVAILABLE");
  }

  let operationFailed = false;
  try {
    const stat = await handle.stat();
    const effectiveUid = process.geteuid?.();
    if (!stat.isFile() || stat.nlink !== 1 || (effectiveUid !== undefined && stat.uid !== effectiveUid)) {
      throw input.unavailable("UNSAFE");
    }
    if ((stat.mode & 0o777) !== 0o600) {
      throw input.unavailable("PERMISSIONS");
    }
    if (stat.size > input.maxFileBytes) {
      throw input.unavailable("TOO_LARGE");
    }
    const contents = await handle.readFile();
    if (contents.byteLength > input.maxFileBytes) {
      throw input.unavailable("TOO_LARGE");
    }
    return contents.toString("utf8");
  } catch (error) {
    operationFailed = true;
    if (input.isUnavailable(error)) throw error;
    throw input.unavailable("UNAVAILABLE");
  } finally {
    try {
      await handle.close();
    } catch {
      if (!operationFailed) {
        throw input.unavailable("UNAVAILABLE");
      }
    }
  }
}

function nodeErrorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code;
}
