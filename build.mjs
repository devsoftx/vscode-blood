// Bundles the extension and its tests into dist/.
// With --coverage or BLOOD_COVERAGE=1, the code in src/ also counts what runs. If BLOOD_COVERAGE_DIR
// is set when that code runs, it keeps its counts in a file there.
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import * as esbuild from "esbuild";

const plugins = [];
let footer = "";
if (process.argv.includes("--coverage") || process.env.BLOOD_COVERAGE) {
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
        contents: instrumenter.instrumentSync(readFileSync(path, "utf8"), `src/${basename(path)}`),
        loader: "ts",
      }));
    },
  });
  footer = `if (process.env.BLOOD_COVERAGE_DIR) {
    const file = require("node:path").join(process.env.BLOOD_COVERAGE_DIR, process.pid + "-" + Date.now() + ".json");
    const fs = require("node:fs");
    // In one step, so a killed process never leaves half a file.
    const save = () => {
      fs.writeFileSync(file + ".tmp", JSON.stringify(globalThis.__coverage__));
      fs.renameSync(file + ".tmp", file);
    };
    setInterval(save, 200).unref();
    process.on("exit", save);
  }`;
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
  footer: { js: footer },
  sourcemap: true,
  logLevel: "info",
});
if (process.argv.includes("--watch")) {
  await context.watch();
} else {
  await context.rebuild();
  await context.dispose();
}
