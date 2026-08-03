import { createHash } from "node:crypto";
import { join } from "node:path";
import { resolveJournalKey } from "./crypto.js";
import { EncryptedDispatchJournal } from "./journal.js";
import {
  CaWorkerProvider,
  CaWorkerStateStore,
  createPortkeyCaSdk
} from "./providers/ca.js";
import {
  createPortkeyEoaSdk,
  EoaWorkerProvider
} from "./providers/eoa.js";
import { createProviderWorkerRpcRouter } from "./rpc.js";
import { ProviderWorkerServer } from "./server.js";

export interface RunningProviderWorker {
  stop(): Promise<void>;
}

export async function startProviderWorker(
  environment: NodeJS.ProcessEnv = process.env
): Promise<RunningProviderWorker> {
  const runtime = loadProviderWorkerRuntime(environment);
  const journalKey = resolveJournalKey(runtime.journalKeySource, environment);
  const caJournalKey = runtime.caEnabled ? deriveWorkerKey(journalKey, "ca-dispatch") : undefined;
  const caStateKey = runtime.caEnabled ? deriveWorkerKey(journalKey, "ca-state") : undefined;
  let journal: EncryptedDispatchJournal | undefined;
  let caJournal: EncryptedDispatchJournal | undefined;
  let caState: CaWorkerStateStore | undefined;
  try {
    journal = await EncryptedDispatchJournal.open({
      dataDir: runtime.dataDir,
      key: journalKey,
      production: runtime.production
    });
    if (runtime.caEnabled) {
      caJournal = await EncryptedDispatchJournal.open({
        dataDir: join(runtime.dataDir, "ca-dispatch"),
        key: requireDerivedKey(caJournalKey),
        production: runtime.production
      });
      caState = await CaWorkerStateStore.open({
        dataDir: join(runtime.dataDir, "ca-state"),
        key: requireDerivedKey(caStateKey),
        production: runtime.production
      });
    }
  } catch (error) {
    await Promise.all([
      journal?.close() ?? Promise.resolve(),
      caJournal?.close() ?? Promise.resolve(),
      caState?.close() ?? Promise.resolve()
    ]);
    throw error;
  } finally {
    journalKey.fill(0);
    caJournalKey?.fill(0);
    caStateKey?.fill(0);
  }

  const eoaJournal = requireEoaJournal(journal);
  let caProvider: CaWorkerProvider | undefined;
  try {
    const sdk = await createPortkeyEoaSdk({
      network: runtime.network,
      walletPasswordSource: runtime.walletPasswordSource,
      walletDir: runtime.walletDir,
      walletContextPath: runtime.walletContextPath,
      rpcUrls: runtime.rpcUrls,
      environment,
      production: runtime.production
    });
    const provider = new EoaWorkerProvider({ journal: eoaJournal, sdk });
    if (runtime.caEnabled) {
      const caSdk = await createPortkeyCaSdk({
        network: runtime.network,
        walletPasswordSource: requireCaPasswordSource(runtime.caWalletPasswordSource),
        homeDir: runtime.caHomeDir,
        rpcUrls: runtime.rpcUrls,
        environment,
        production: runtime.production
      });
      caProvider = new CaWorkerProvider({
        journal: requireCaJournal(caJournal),
        state: requireCaState(caState),
        sdk: caSdk
      });
      await caProvider.start();
    }
    const router = createProviderWorkerRpcRouter(provider, caProvider);
    const server = new ProviderWorkerServer({
      socketPath: runtime.socketPath,
      production: runtime.production,
      onDrainTimeout: () => {
        eoaJournal.seal();
        caJournal?.seal();
      },
      handler: async (request) => await router.handle(request)
    });
    await server.start();
    let stopped = false;
    return {
      stop: async () => {
        if (stopped) {
          return;
        }
        stopped = true;
        try {
          await server.stop();
        } finally {
          await caProvider?.close();
          await Promise.all([
            eoaJournal.close(),
            caJournal?.close() ?? Promise.resolve(),
            caState?.close() ?? Promise.resolve()
          ]);
        }
      }
    };
  } catch (error) {
    await caProvider?.close();
    await Promise.all([
      eoaJournal.close(),
      caJournal?.close() ?? Promise.resolve(),
      caState?.close() ?? Promise.resolve()
    ]);
    throw error;
  }
}

export interface ProviderWorkerRuntime {
  socketPath: string;
  dataDir: string;
  journalKeySource: string;
  walletPasswordSource: string;
  caEnabled: boolean;
  caWalletPasswordSource?: string;
  walletDir: string;
  walletContextPath: string;
  caHomeDir: string;
  network: "mainnet";
  rpcUrls: Readonly<{ AELF: string; tDVV: string }>;
  production: boolean;
}

export function loadProviderWorkerRuntime(environment: NodeJS.ProcessEnv): ProviderWorkerRuntime {
  const socketPath = requireSetting(environment, "PORTKEY_WORKER_SOCKET_PATH");
  const dataDir = requireSetting(environment, "PORTKEY_WORKER_DATA_DIR");
  const journalKeySource = requireSetting(environment, "PORTKEY_WORKER_JOURNAL_KEY_SOURCE");
  const walletPasswordSource = requireSetting(
    environment,
    "PORTKEY_EOA_WALLET_PASSWORD_SOURCE"
  );
  const production = environment.NODE_ENV === "production";
  const caEnabled = readBooleanSetting(environment, "PORTKEY_CA_ENABLED", false);
  const caWalletPasswordSource = caEnabled
    ? production
      ? requireSetting(environment, "PORTKEY_CA_WALLET_PASSWORD_SOURCE")
      : environment.PORTKEY_CA_WALLET_PASSWORD_SOURCE?.trim() || walletPasswordSource
    : undefined;
  const network = environment.PORTKEY_EOA_NETWORK?.trim() ?? "mainnet";
  if (network !== "mainnet") {
    throw new Error("Provider worker configuration is invalid");
  }
  return {
    socketPath,
    dataDir,
    journalKeySource,
    walletPasswordSource,
    caEnabled,
    ...(caWalletPasswordSource === undefined ? {} : { caWalletPasswordSource }),
    walletDir: environment.PORTKEY_EOA_WALLET_DIR?.trim() || join(dataDir, "eoa-wallets"),
    walletContextPath:
      environment.PORTKEY_EOA_WALLET_CONTEXT_PATH?.trim() ||
      join(dataDir, "eoa-wallet-context.json"),
    caHomeDir: environment.PORTKEY_CA_HOME_DIR?.trim() || join(dataDir, "ca-home"),
    network,
    rpcUrls: {
      AELF: requireHttpUrl(environment, "AELF_NODE_AELF_RPC_URL"),
      tDVV: requireHttpUrl(environment, "AELF_NODE_TDVV_RPC_URL")
    },
    production
  };
}

function requireDerivedKey(key: Buffer | undefined): Buffer {
  if (key === undefined) {
    throw new Error("Provider worker CA key is unavailable");
  }
  return key;
}

function requireCaPasswordSource(source: string | undefined): string {
  if (source === undefined) {
    throw new Error("Provider worker CA password source is unavailable");
  }
  return source;
}

function deriveWorkerKey(key: Uint8Array, purpose: string): Buffer {
  return createHash("sha256")
    .update("aelf-wallet-gateway-worker-v1\0")
    .update(purpose)
    .update("\0")
    .update(key)
    .digest();
}

function requireCaJournal(
  journal: EncryptedDispatchJournal | undefined
): EncryptedDispatchJournal {
  if (journal === undefined) {
    throw new Error("Provider worker CA journal is unavailable");
  }
  return journal;
}

function requireEoaJournal(
  journal: EncryptedDispatchJournal | undefined
): EncryptedDispatchJournal {
  if (journal === undefined) {
    throw new Error("Provider worker EOA journal is unavailable");
  }
  return journal;
}

function requireCaState(state: CaWorkerStateStore | undefined): CaWorkerStateStore {
  if (state === undefined) {
    throw new Error("Provider worker CA state is unavailable");
  }
  return state;
}

function requireSetting(environment: NodeJS.ProcessEnv, name: string): string {
  const value = environment[name]?.trim();
  if (value === undefined || value.length === 0 || /[\u0000\r\n]/u.test(value)) {
    throw new Error("Provider worker configuration is invalid");
  }
  return value;
}

function readBooleanSetting(
  environment: NodeJS.ProcessEnv,
  name: string,
  defaultValue: boolean
): boolean {
  const value = environment[name]?.trim().toLowerCase();
  if (value === undefined || value.length === 0) {
    return defaultValue;
  }
  if (value === "true" || value === "1") {
    return true;
  }
  if (value === "false" || value === "0") {
    return false;
  }
  throw new Error("Provider worker configuration is invalid");
}

function requireHttpUrl(environment: NodeJS.ProcessEnv, name: string): string {
  const value = requireSetting(environment, name);
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("unsupported protocol");
    }
    return url.toString().replace(/\/$/u, "");
  } catch {
    throw new Error("Provider worker configuration is invalid");
  }
}

if ((import.meta as ImportMeta & { main?: boolean }).main === true) {
  let running: RunningProviderWorker | undefined;
  const shutdown = async (): Promise<void> => {
    const current = running;
    running = undefined;
    await current?.stop();
  };
  try {
    running = await startProviderWorker();
    process.once("SIGTERM", () => void shutdown());
    process.once("SIGINT", () => void shutdown());
  } catch {
    process.stderr.write("Provider worker failed to start\n");
    process.exitCode = 1;
  }
}
