import { mkdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "esbuild";

const outputDirectory = resolve("dist/provider-skills");

await rm(outputDirectory, { recursive: true, force: true });
await mkdir(outputDirectory, { recursive: true });

await Promise.all([
  bundle("scripts/provider-skill-entrypoints/aelfscan.ts", "aelfscan-agent-skills.mjs", "esm"),
  bundle("scripts/provider-skill-entrypoints/portkey-eoa.ts", "portkey-eoa-agent-skills.mjs", "esm", [
    portkeyReadOnlyAddressPlugin()
  ]),
  bundle("scripts/provider-skill-entrypoints/aelf-node.ts", "aelf-node-skill.cjs", "cjs")
]);

async function bundle(entryPoint, outputFile, format, plugins = []) {
  await build({
    entryPoints: [resolve(entryPoint)],
    outfile: resolve(outputDirectory, outputFile),
    bundle: true,
    format,
    platform: "node",
    target: "node20",
    logLevel: "warning",
    legalComments: "none",
    plugins
  });
}

function portkeyReadOnlyAddressPlugin() {
  return {
    name: "portkey-read-only-address",
    setup(buildContext) {
      // The official query module needs only these address helpers; aliasing them keeps wallet/signing code out.
      buildContext.onResolve({ filter: /^\.\/aelf\.js$/ }, (args) => {
        if (!args.importer.includes("@portkey/eoa-agent-skills/lib/api")) {
          return undefined;
        }
        return { path: resolve("scripts/provider-skill-entrypoints/portkey-address.ts") };
      });
    }
  };
}
