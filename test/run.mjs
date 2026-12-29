// Builds throwaway Blood projects, then runs dist/test/suite.js inside a real VS Code.
// With --coverage, it also reports coverage of src/ and fails below 100%.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTests } from "@vscode/test-electron";
import { reportCoverage } from "./coverage.mjs";
import { downloadVSCode } from "./download.mjs";
import { writeProjects } from "./projects.mjs";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "blood-vscode-")));
writeProjects(join(dir, "files"));

const coverage = process.argv.includes("--coverage");
const coverageFile = join(dir, "coverage.json");

try {
  await runTests({
    vscodeExecutablePath: await downloadVSCode(),
    extensionDevelopmentPath: join(import.meta.dirname, ".."),
    extensionTestsPath: join(import.meta.dirname, "../dist/test/suite.js"),
    extensionTestsEnv: { BLOOD_TEST_FILES: join(dir, "files"), ...(coverage && { BLOOD_COVERAGE_FILE: coverageFile }) },
    launchArgs: [join(dir, "files"), "--disable-extensions", "--disable-workspace-trust", `--user-data-dir=${join(dir, "user")}`],
  });
} catch (error) {
  console.error(String(error));
  process.exitCode = 1;
} finally {
  if (coverage) {
    try {
      if (existsSync(coverageFile)) await reportCoverage([coverageFile], "coverage");
    } catch (error) {
      console.error(String(error));
      process.exitCode = 1;
    }
    // Don't leave the counting build where the normal one belongs.
    execFileSync(process.execPath, [join(import.meta.dirname, "../build.mjs")]);
  }
  rmSync(dir, { recursive: true, force: true });
}
