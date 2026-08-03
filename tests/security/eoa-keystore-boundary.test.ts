import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDatabaseClient, type SqliteDatabase } from "../../src/db/client.js";
import { bootstrapDatabase } from "../../src/db/migrate.js";
import { createWalletProfileRepository } from "../../src/db/repositories/wallet-profile-repository.js";
import { scanSecretLeaks } from "../../scripts/secret-scan.js";

const secretLookingHex = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("EOA keystore persistence boundary", () => {
  let tempDir: string;
  let db: SqliteDatabase;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), "aelf-wallet-gateway-keystore-"));
    db = await bootstrapDatabase({ filename: join(tempDir, "gateway.sqlite"), busyTimeoutMs: 1_000 });
  });

  afterEach(async () => {
    await closeDatabaseClient(db);
    await rm(tempDir, { recursive: true, force: true });
  });

  it("rejects storageRef values that contain secret-looking wallet material", async () => {
    const walletRepository = createWalletProfileRepository(db);

    await expect(
      walletRepository.create({
        id: "wlt_secret_hex",
        ownerNyxUserId: "nyx_keystore_user",
        walletType: "EOA",
        baseAddress: "KEYSTOREBASEADDRESS123456",
        aelfAddress: "ELF_KEYSTOREBASEADDRESS123456_AELF",
        tdvvAddress: "ELF_KEYSTOREBASEADDRESS123456_tDVV",
        storageRef: `portkey-eoa://wallets/${secretLookingHex}`
      })
    ).rejects.toThrow(/storage_ref/u);
  });

  it("keeps checked fixtures, env examples, and mission contracts free of persisted secret fields", async () => {
    await expect(scanSecretLeaks({ rootDir: process.cwd() })).resolves.toEqual([]);
  });
});
