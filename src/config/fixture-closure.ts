import {
  FIXTURE_AELF_CAP_RAW,
  FIXTURE_TDVV_CAP_RAW,
  type FixtureDomain
} from "../domain/fixture-closure.js";

export interface FixtureCandidateConfig {
  readonly mode: "PREFLIGHT_ONLY";
  readonly writeMode: "disabled";
  readonly approvalProvider: "LOCAL";
  readonly mobileDeliveryCount: 0;
  readonly enabledDomains: readonly FixtureDomain[];
  readonly fixtureOperations: {
    readonly daoCreateWriteEnabled: false;
    readonly nftSeedQuoteEnabled: false;
    readonly nftSeedWriteEnabled: false;
  };
  readonly caps: {
    readonly AELF: typeof FIXTURE_AELF_CAP_RAW;
    readonly tDVV: typeof FIXTURE_TDVV_CAP_RAW;
  };
}

export function createDisabledFixtureCandidateConfig(): FixtureCandidateConfig {
  return Object.freeze({
    mode: "PREFLIGHT_ONLY",
    writeMode: "disabled",
    approvalProvider: "LOCAL",
    mobileDeliveryCount: 0,
    enabledDomains: Object.freeze([]),
    fixtureOperations: Object.freeze({
      daoCreateWriteEnabled: false,
      nftSeedQuoteEnabled: false,
      nftSeedWriteEnabled: false
    }),
    caps: Object.freeze({ AELF: FIXTURE_AELF_CAP_RAW, tDVV: FIXTURE_TDVV_CAP_RAW })
  });
}

export function assertDisabledFixtureCandidateConfig(
  value: unknown
): asserts value is FixtureCandidateConfig {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Fixture candidate configuration must be an object");
  }
  const config = value as Partial<FixtureCandidateConfig>;
  if (config.mode !== "PREFLIGHT_ONLY" || config.writeMode !== "disabled") {
    throw new Error("Fixture candidate must start in preflight-only write-disabled mode");
  }
  if (config.approvalProvider !== "LOCAL") {
    throw new Error("Fixture candidate requires LOCAL approval");
  }
  if (config.mobileDeliveryCount !== 0) {
    throw new Error("Fixture candidate requires zero Mobile delivery");
  }
  if (!Array.isArray(config.enabledDomains) || config.enabledDomains.length !== 0) {
    throw new Error("Fixture candidate must start with every domain disabled");
  }
  const operations = config.fixtureOperations;
  if (
    operations?.daoCreateWriteEnabled !== false ||
    operations.nftSeedQuoteEnabled !== false ||
    operations.nftSeedWriteEnabled !== false
  ) {
    throw new Error("Fixture candidate operations must start disabled");
  }
  if (config.caps?.AELF !== FIXTURE_AELF_CAP_RAW || config.caps.tDVV !== FIXTURE_TDVV_CAP_RAW) {
    throw new Error("Fixture candidate requires the reviewed independent chain caps");
  }
}
