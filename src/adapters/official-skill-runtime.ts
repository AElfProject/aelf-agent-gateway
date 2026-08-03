import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type OfficialSkillName = "aelfscan" | "portkey-eoa" | "aelf-node";
export type ReadProviderRuntimeMode = "official-sdk" | "compatibility-http" | "injected";

export interface ReadProviderRuntimeReadiness {
  mode: ReadProviderRuntimeMode;
  status: "ready" | "unavailable";
}

const bundleFiles: Record<OfficialSkillName, string> = {
  aelfscan: "aelfscan-agent-skills.mjs",
  "portkey-eoa": "portkey-eoa-agent-skills.mjs",
  "aelf-node": "aelf-node-skill.cjs"
};

interface OfficialSkillCallContext {
  signal: AbortSignal;
  fetchImpl: typeof fetch;
}

const callContext = new AsyncLocalStorage<OfficialSkillCallContext>();
let baseFetch: typeof fetch | undefined;

const abortAwareFetch: typeof fetch = async (input, init) => {
  const context = callContext.getStore();
  if (context === undefined) {
    if (baseFetch === undefined) {
      throw new Error("Provider fetch bridge is unavailable");
    }
    return await baseFetch(input, init);
  }

  const signal =
    init?.signal == null ? context.signal : AbortSignal.any([context.signal, init.signal]);
  return await context.fetchImpl(input, { ...init, signal });
};

export class OfficialSkillRuntimeUnavailableError extends Error {
  constructor(readonly skill: OfficialSkillName, cause?: unknown) {
    super(`Bundled official ${skill} runtime is unavailable`, { cause });
    this.name = "OfficialSkillRuntimeUnavailableError";
  }
}

export function getOfficialSkillRuntimeReadiness(skill: OfficialSkillName): ReadProviderRuntimeReadiness {
  return {
    mode: "official-sdk",
    status: existsSync(fileURLToPath(resolveBundleUrl(skill))) ? "ready" : "unavailable"
  };
}

export function compatibilityHttpRuntimeReadiness(configured: boolean): ReadProviderRuntimeReadiness {
  return {
    mode: "compatibility-http",
    status: configured ? "ready" : "unavailable"
  };
}

export function injectedRuntimeReadiness(): ReadProviderRuntimeReadiness {
  return { mode: "injected", status: "ready" };
}

export async function loadOfficialSkillBundle(skill: OfficialSkillName): Promise<Record<string, unknown>> {
  try {
    const loaded: unknown = await import(resolveBundleUrl(skill).href);
    if (!isRecord(loaded)) {
      throw new Error("Official skill bundle did not export an object");
    }
    return loaded;
  } catch (error) {
    throw new OfficialSkillRuntimeUnavailableError(skill, error);
  }
}

export async function runOfficialSkillWithSignal<T>(signal: AbortSignal, operation: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  const fetchImpl = installAbortAwareFetch();
  return await callContext.run({ signal, fetchImpl }, async () => {
    const result = await operation();
    signal.throwIfAborted();
    return result;
  });
}

function resolveBundleUrl(skill: OfficialSkillName): URL {
  const compiledUrl = new URL(`../../provider-skills/${bundleFiles[skill]}`, import.meta.url);
  if (existsSync(fileURLToPath(compiledUrl))) {
    return compiledUrl;
  }
  return new URL(`../../dist/provider-skills/${bundleFiles[skill]}`, import.meta.url);
}

function installAbortAwareFetch(): typeof fetch {
  if (globalThis.fetch === abortAwareFetch) {
    if (baseFetch === undefined) {
      throw new Error("Provider fetch bridge has no base implementation");
    }
    return baseFetch;
  }
  const fetchImpl = globalThis.fetch.bind(globalThis);
  baseFetch ??= fetchImpl;
  globalThis.fetch = abortAwareFetch;
  return fetchImpl;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
