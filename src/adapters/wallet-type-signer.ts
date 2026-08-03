import type {
  PrepareDispatchRequest,
  PreparedDispatchResult,
  WorkerWalletType
} from "./provider-worker-contract.js";

export interface WalletTypeSigner {
  prepareDispatch(request: PrepareDispatchRequest): Promise<PreparedDispatchResult>;
}

export type WalletTypeSignerRegistry = Readonly<Record<WorkerWalletType, WalletTypeSigner>>;

export class WalletTypeSignerRouter implements WalletTypeSigner {
  constructor(private readonly signers: WalletTypeSignerRegistry) {}

  async prepareDispatch(request: PrepareDispatchRequest): Promise<PreparedDispatchResult> {
    return await this.signers[request.walletType].prepareDispatch(request);
  }
}
