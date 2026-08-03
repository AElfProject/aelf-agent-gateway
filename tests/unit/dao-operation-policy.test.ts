import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canonicalizePublicJson } from "../../src/domain/domain-intent.js";
import {
  buildDaoProposalPolicy,
  buildDaoVotePolicy,
  daoProposalEntrypoints,
  hashDaoTypedParams
} from "../../src/services/dao-write-service.js";

const now = new Date("2026-08-03T12:00:00.000Z");
const expiry = "2026-08-03T12:04:00.000Z";
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const basicInfo = {
  daoId: digest("dao-1"),
  proposalTitle: "Fund the SDK working group",
  proposalDescription: "https://forum.example/proposals/sdk-working-group",
  forumUrl: "https://forum.example/t/sdk-working-group",
  schemeAddress: "ELF_SCHEME_tDVV",
  voteSchemeId: digest("vote-scheme-1"),
  activeTimePeriod: "3600",
  activeStartTime: "0",
  activeEndTime: "0"
};

describe("DAO operation policy", () => {
  it("models the three governance ABI entrypoints as distinct typed inputs", () => {
    expect(daoProposalEntrypoints).toEqual([
      "CreateTransferProposal",
      "CreateProposal",
      "CreateVetoProposal"
    ]);

    const transfer = buildDaoProposalPolicy(
      {
        entrypoint: "CreateTransferProposal",
        proposalBasicInfo: basicInfo,
        symbol: "ELF",
        amount: "100000000",
        recipient: "ELF_RECIPIENT_tDVV",
        memo: "treasury grant",
        expiry
      },
      { now, proposalTtlMs: 300_000 }
    );
    expect(transfer).toMatchObject({
      entrypoint: "CreateTransferProposal",
      onChainProposalType: "GOVERNANCE",
      amount: "100000000",
      expiry
    });

    const proposal = buildDaoProposalPolicy(
      {
        entrypoint: "CreateProposal",
        proposalBasicInfo: basicInfo,
        onChainProposalType: "GOVERNANCE",
        transaction: {
          kind: "DAO_UPDATE_METADATA",
          toAddress: "ELF_DAO_tDVV",
          contractMethodName: "UpdateMetadata",
          params: {
            daoId: basicInfo.daoId,
            metadata: {
              logoUrl: "https://assets.example/dao.png",
              description: "A governed DAO",
              socialMedia: { Discord: "https://discord.gg/example" }
            }
          }
        },
        token: digest("proposal-token"),
        expiry
      },
      { now, proposalTtlMs: 300_000 }
    );
    expect(proposal).toMatchObject({
      entrypoint: "CreateProposal",
      onChainProposalType: "GOVERNANCE",
      proposalTypeValue: 1,
      transaction: { contractMethodName: "UpdateMetadata" }
    });

    const veto = buildDaoProposalPolicy(
      {
        entrypoint: "CreateVetoProposal",
        proposalBasicInfo: { ...basicInfo, activeTimePeriod: "3600" },
        vetoProposalId: digest("proposal-to-veto"),
        expiry
      },
      { now, proposalTtlMs: 300_000 }
    );
    expect(veto).toMatchObject({
      entrypoint: "CreateVetoProposal",
      onChainProposalType: "VETO",
      vetoProposalId: digest("proposal-to-veto")
    });
  });

  it("hashes ABI-faithful typed contract input and rejects unknown provider args", () => {
    const left = {
      proposalBasicInfo: basicInfo,
      symbol: "ELF",
      amount: "1",
      recipient: "ELF_RECIPIENT_tDVV",
      memo: "grant"
    };
    const right = {
      memo: "grant",
      recipient: "ELF_RECIPIENT_tDVV",
      amount: "1",
      symbol: "ELF",
      proposalBasicInfo: basicInfo
    };

    expect(hashDaoTypedParams(left)).toBe(hashDaoTypedParams(right));
    expect(hashDaoTypedParams(left)).toBe(
      createHash("sha256").update(canonicalizePublicJson(left)).digest("hex")
    );
    expect(() =>
      buildDaoProposalPolicy(
        {
          entrypoint: "CreateTransferProposal",
          proposalBasicInfo: basicInfo,
          symbol: "ELF",
          amount: "1",
          recipient: "ELF_RECIPIENT_tDVV",
          expiry,
          args: { privateKey: "forbidden" }
        } as never,
        { now, proposalTtlMs: 300_000 }
      )
    ).toThrow(/Unexpected DAO proposal field/u);
  });

  it.each([
    ["9223372036854775808", /amount exceeds signed int64/u],
    ["1e8", /amount must be an unsigned integer/u],
    ["01", /amount must be an unsigned integer/u],
    ["0", /amount must be greater than zero/u]
  ])("rejects transfer amount outside the protobuf int64 contract: %s", (amount, message) => {
    expect(() =>
      buildDaoProposalPolicy(
        {
          entrypoint: "CreateTransferProposal",
          proposalBasicInfo: basicInfo,
          symbol: "ELF",
          amount,
          recipient: "ELF_RECIPIENT_tDVV",
          expiry
        },
        { now, proposalTtlMs: 300_000 }
      )
    ).toThrow(message);
  });

  it("enforces the protobuf active-period union and contract ranges", () => {
    const transfer = {
      entrypoint: "CreateTransferProposal" as const,
      proposalBasicInfo: basicInfo,
      symbol: "ELF",
      amount: "1",
      recipient: "ELF_RECIPIENT_tDVV",
      expiry
    };

    expect(() =>
      buildDaoProposalPolicy(
        {
          ...transfer,
          proposalBasicInfo: { ...basicInfo, activeStartTime: "1785758400" }
        },
        { now, proposalTtlMs: 300_000 }
      )
    ).toThrow(/Duplicated active period params/u);
    expect(() =>
      buildDaoProposalPolicy(
        {
          ...transfer,
          proposalBasicInfo: {
            ...basicInfo,
            activeTimePeriod: "0",
            activeStartTime: "1785758400",
            activeEndTime: "1785761999"
          }
        },
        { now, proposalTtlMs: 300_000 }
      )
    ).toThrow(/at least 3600 seconds/u);
    expect(() =>
      buildDaoProposalPolicy(
        {
          ...transfer,
          proposalBasicInfo: { ...basicInfo, activeTimePeriod: "9223372036854775808" }
        },
        { now, proposalTtlMs: 300_000 }
      )
    ).toThrow(/activeTimePeriod exceeds signed int64/u);
  });

  it("enforces the TomorrowDAO transfer memo limit in UTF-8 bytes", () => {
    const request = {
      entrypoint: "CreateTransferProposal" as const,
      proposalBasicInfo: basicInfo,
      symbol: "ELF",
      amount: "1",
      recipient: "ELF_RECIPIENT_tDVV",
      expiry
    };

    expect(
      buildDaoProposalPolicy(
        { ...request, memo: "x".repeat(64) },
        { now, proposalTtlMs: 300_000 }
      )
    ).toMatchObject({ memo: "x".repeat(64) });
    expect(() =>
      buildDaoProposalPolicy(
        { ...request, memo: "x".repeat(65) },
        { now, proposalTtlMs: 300_000 }
      )
    ).toThrow(/memo must be no longer than 64 UTF-8 bytes/u);
    expect(
      buildDaoProposalPolicy(
        { ...request, memo: "你".repeat(21) },
        { now, proposalTtlMs: 300_000 }
      )
    ).toMatchObject({ memo: "你".repeat(21) });
    expect(() =>
      buildDaoProposalPolicy(
        { ...request, memo: "你".repeat(22) },
        { now, proposalTtlMs: 300_000 }
      )
    ).toThrow(/memo must be no longer than 64 UTF-8 bytes/u);
  });

  it("normalizes vote option while preserving an int64-safe client token assertion", () => {
    expect(
      buildDaoVotePolicy(
        {
          daoId: basicInfo.daoId,
          proposalId: digest("proposal-1"),
          votingItemId: digest("proposal-1"),
          option: "ABSTAIN",
          voteAmount: "9223372036854775807",
          votingToken: "ELF",
          memo: "conflict",
          expiry
        },
        { now, proposalTtlMs: 300_000, maxVoteAmount: "9223372036854775807" }
      )
    ).toMatchObject({ option: "ABSTAIN", voteOptionValue: 2, voteAmount: "9223372036854775807" });

    for (const voteAmount of ["0", "-1", "1.5", "1e8", "01", "9223372036854775808"]) {
      expect(() =>
        buildDaoVotePolicy(
          {
            daoId: basicInfo.daoId,
            proposalId: digest("proposal-1"),
            votingItemId: digest("proposal-1"),
            option: "APPROVE",
            voteAmount,
            votingToken: "ELF",
            expiry
          },
          { now, proposalTtlMs: 300_000, maxVoteAmount: "9223372036854775807" }
        )
      ).toThrow(/voteAmount/u);
    }
  });

  it("rejects unsupported vote options, non-hash identities, and mismatched proposal aliases", () => {
    const base = {
      daoId: basicInfo.daoId,
      proposalId: digest("proposal-1"),
      votingItemId: digest("proposal-1"),
      option: "APPROVE" as const,
      voteAmount: "1",
      votingToken: "ELF",
      expiry
    };

    expect(() =>
      buildDaoVotePolicy({ ...base, option: "RELEASE" as never }, { now, proposalTtlMs: 300_000, maxVoteAmount: "10" })
    ).toThrow(/option must be one of APPROVE, REJECT, ABSTAIN/u);
    expect(() =>
      buildDaoVotePolicy(
        { ...base, votingItemId: digest("different") },
        { now, proposalTtlMs: 300_000, maxVoteAmount: "10" }
      )
    ).toThrow(/proposalId and votingItemId must match/u);
    expect(() =>
      buildDaoVotePolicy(
        { ...base, daoId: "dao-1" },
        { now, proposalTtlMs: 300_000, maxVoteAmount: "10" }
      )
    ).toThrow(/daoId must be an AElf hash/u);
  });
});
