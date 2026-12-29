// Bundles the extension and its tests into dist/.
// With --coverage, the code in src/ also counts what runs, for `npm run coverage`.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as esbuild from "esbuild";

const plugins = [];
if (process.argv.includes("--coverage")) {
  const { createInstrumenter } = await import("istanbul-lib-instrument");
  const source = join(import.meta.dirname, "src");
  const instrumenter = createInstrumenter({
    esModules: true,
    parserPlugins: ["typescript"],
    coverageGlobalScope: "globalThis",
    coverageGlobalScopeFunc: false,
  });
  plugins.push({
    name: "coverage",
    setup(build) {
      build.onLoad({ filter: /\.ts$/ }, ({ path }) => (dirname(path) !== source ? undefined : {
        contents: instrumenter.instrumentSync(readFileSync(path, "utf8"), path),
        loader: "ts",
      }));
    },
  });
}

const context = await esbuild.context({
  absWorkingDir: import.meta.dirname,
  entryPoints: { extension: "src/extension.ts", "test/suite": "test/suite.ts" },
  outdir: "dist",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  external: ["vscode"],
  plugins,
  sourcemap: true,
  logLevel: "info",
});
if (process.argv.includes("--watch")) {
  await context.watch();
} else {
  await context.rebuild();
  await context.dispose();
}
