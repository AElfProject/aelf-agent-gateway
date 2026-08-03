import { and, asc, eq } from "drizzle-orm";
import type { SqliteDatabase } from "../client.js";
import { walletProfiles, type NewWalletProfileRow, type WalletProfileRow, type WalletType } from "../schema.js";

export type WalletProfile = WalletProfileRow;

export interface CreateWalletProfileInput {
  id: string;
  ownerNyxUserId: string;
  walletType: WalletType;
  label?: string | null;
  baseAddress: string;
  aelfAddress?: string | null;
  tdvvAddress?: string | null;
  caHash?: string | null;
  caAddress?: string | null;
  storageRef: string;
  active?: boolean;
  createdAt?: Date | string;
  updatedAt?: Date | string;
}

export interface WalletProfileRepository {
  create(input: CreateWalletProfileInput): Promise<WalletProfile>;
  listByOwner(ownerNyxUserId: string): Promise<WalletProfile[]>;
  getByOwner(ownerNyxUserId: string, walletId: string): Promise<WalletProfile | undefined>;
  setActive(ownerNyxUserId: string, walletId: string, updatedAt?: Date | string): Promise<WalletProfile | undefined>;
}

export function createWalletProfileRepository(db: SqliteDatabase): WalletProfileRepository {
  return {
    async create(input) {
      assertSafeStorageRef(input.storageRef);
      const row = toWalletProfileRow(input);
      await db.orm.insert(walletProfiles).values(row).run();

      const created = await this.getByOwner(input.ownerNyxUserId, input.id);
      if (created === undefined) {
        throw new Error("Wallet profile insert did not return a persisted row");
      }

      return created;
    },

    async listByOwner(ownerNyxUserId) {
      return await db.orm
        .select()
        .from(walletProfiles)
        .where(eq(walletProfiles.ownerNyxUserId, ownerNyxUserId))
        .orderBy(asc(walletProfiles.createdAt), asc(walletProfiles.id))
        .all();
    },

    async getByOwner(ownerNyxUserId, walletId) {
      return await db.orm
        .select()
        .from(walletProfiles)
        .where(and(eq(walletProfiles.ownerNyxUserId, ownerNyxUserId), eq(walletProfiles.id, walletId)))
        .get();
    },

    async setActive(ownerNyxUserId, walletId, updatedAt = new Date()) {
      return await db.orm.transaction(async (tx) => {
        const existing = await tx
          .select()
          .from(walletProfiles)
          .where(and(eq(walletProfiles.ownerNyxUserId, ownerNyxUserId), eq(walletProfiles.id, walletId)))
          .get();

        if (existing === undefined) {
          return undefined;
        }

        const updatedAtIso = toIsoString(updatedAt);
        await tx
          .update(walletProfiles)
          .set({ active: false, updatedAt: updatedAtIso })
          .where(eq(walletProfiles.ownerNyxUserId, ownerNyxUserId))
          .run();
        await tx
          .update(walletProfiles)
          .set({ active: true, updatedAt: updatedAtIso })
          .where(and(eq(walletProfiles.ownerNyxUserId, ownerNyxUserId), eq(walletProfiles.id, walletId)))
          .run();

        return await tx
          .select()
          .from(walletProfiles)
          .where(and(eq(walletProfiles.ownerNyxUserId, ownerNyxUserId), eq(walletProfiles.id, walletId)))
          .get();
      });
    }
  };
}

function toWalletProfileRow(input: CreateWalletProfileInput): NewWalletProfileRow {
  const createdAt = toIsoString(input.createdAt ?? new Date());

  return {
    id: input.id,
    ownerNyxUserId: input.ownerNyxUserId,
    walletType: input.walletType,
    label: input.label ?? null,
    baseAddress: input.baseAddress,
    aelfAddress: input.aelfAddress ?? null,
    tdvvAddress: input.tdvvAddress ?? null,
    caHash: input.caHash ?? null,
    caAddress: input.caAddress ?? null,
    storageRef: input.storageRef,
    active: input.active ?? false,
    createdAt,
    updatedAt: toIsoString(input.updatedAt ?? createdAt)
  };
}

function assertSafeStorageRef(storageRef: string): void {
  assertSafeMetadataString("storage_ref", storageRef);
}

function assertSafeMetadataString(fieldName: string, value: string): void {
  const forbiddenPatterns = [
    /private[_-]?key/i,
    /mnemonic/i,
    /wallet[_-]?password/i,
    /raw[_-]?keystore/i,
    /authorization/i,
    /delegation[_-]?token/i,
    /provider[_-]?secret/i,
    /"crypto"\s*:/i,
    /\b(?:0x)?[a-f0-9]{64}\b/i
  ];

  if (forbiddenPatterns.some((pattern) => pattern.test(value))) {
    throw new Error(`${fieldName} must reference metadata only and must not contain raw secret material`);
  }
}

function toIsoString(value: Date | string): string {
  if (value instanceof Date) {
    return value.toISOString();
  }

  if (Number.isNaN(Date.parse(value))) {
    throw new Error("Timestamp value must be an ISO-compatible date string");
  }

  return new Date(value).toISOString();
}
