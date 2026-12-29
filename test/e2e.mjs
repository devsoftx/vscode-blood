// Installs the packaged .vsix in a real VS Code and uses it through the window, like a person would.
// The extension's code isn't touched: no stubs, and no access to its internals.
// With --coverage, the .vsix is built to count what runs in src/. Lines for one system only run there, so
// `node test/e2e.mjs --merge <folder>` joins the counts from every system and fails below 100%.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { downloadAndUnzipVSCode } from "@vscode/test-electron";
import { reportCoverage } from "./coverage.mjs";
import { installExtension } from "./e2e/vscode.mjs";

const root = join(import.meta.dirname, "..");
const jsonFiles = (dir) =>
  readdirSync(dir, { recursive: true }).filter((file) => file.endsWith(".json")).map((file) => join(dir, file));

const merge = process.argv.indexOf("--merge");
if (merge >= 0) {
  reportCoverage(jsonFiles(process.argv[merge + 1]), "coverage-e2e");
} else {
  const coverage = process.argv.includes("--coverage");
  const only = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "blood-e2e-")));
  try {
    const vsix = join(dir, "blood.vsix");
    const vsce = join(root, "node_modules/@vscode/vsce/vsce");
    execFileSync(process.execPath, [vsce, "package", "--no-dependencies", "--skip-license", "-o", vsix], {
      cwd: root, stdio: "inherit", env: { ...process.env, ...(coverage && { BLOOD_COVERAGE: "1" }) },
    });
    const code = await downloadAndUnzipVSCode(process.env.VSCODE_VERSION ?? "stable");
    installExtension(code, vsix, join(dir, "extensions"));
    mkdirSync(join(dir, "coverage"));

    const tests = readdirSync(join(import.meta.dirname, "e2e"))
      .filter((file) => file.endsWith(".test.mjs") && (!only.length || only.some((name) => file.startsWith(name))))
      .map((file) => join(import.meta.dirname, "e2e", file));
    const { status } = spawnSync(process.execPath, ["--test", "--test-concurrency=3", "--test-reporter=spec", ...tests], {
      stdio: "inherit",
      env: {
        ...process.env,
        E2E_DIR: dir,
        E2E_CODE: code,
        ...(coverage && { BLOOD_COVERAGE_DIR: join(dir, "coverage") }),
      },
    });
    process.exitCode = status ?? 1;
    if (coverage) reportCoverage(jsonFiles(join(dir, "coverage")), "coverage-e2e", true);
  } finally {
    // Don't leave the counting build where the normal one belongs.
    if (coverage) execFileSync(process.execPath, [join(root, "build.mjs")]);
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
}
