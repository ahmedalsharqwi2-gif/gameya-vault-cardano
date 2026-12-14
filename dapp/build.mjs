import * as esbuild from "esbuild";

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
