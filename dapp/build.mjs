import { existsSync, readFileSync, writeFileSync } from "node:fs";
import * as esbuild from "esbuild";

// The blueprint is generated, not committed (the repository ignores it), so a
// fresh clone builds it from the on-chain component the same way off-chain does.
const blueprintPath = "../blueprint/plutus.json";
const generatedPath = "src/repo/blueprint.generated.ts";
if (existsSync(blueprintPath)) {
  const blueprint = JSON.parse(readFileSync(blueprintPath, "utf8"));
  writeFileSync(
    generatedPath,
    '// generated from blueprint/plutus.json by build.mjs\nimport type { Blueprint } from "./contract.js";\n\nexport const bundledBlueprint: Blueprint | null = ' +
      JSON.stringify(blueprint) +
      ";\n",
  );
  console.log(`bundled ${blueprint.validators?.length ?? 0} validators from ${blueprintPath}`);
}

// Two bundles on purpose:
//   app.js     — the page, the replay, the wallet panel's UI. Small.
//   wallet.js  — MeshJS and the project's own transaction builders. Loaded only
//                when someone connects a wallet, so reading the page is cheap.
await esbuild.build({
  entryPoints: { app: "src/app.ts", wallet: "src/wallet.ts" },
  outdir: ".",
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  minify: true,
  sourcemap: false,
  logLevel: "info",
  alias: {
    stream: "stream-browserify",
    crypto: "crypto-browserify",
    events: "events",
  },
  inject: ["./shim.js"],
  define: { global: "globalThis" },
});
