// Builds throwaway Blood projects, then runs dist/test/suite.js inside a real VS Code.
// With --coverage, it also reports coverage of src/ and fails below 100%.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runTests } from "@vscode/test-electron";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "blood-vscode-")));
const write = (path, text) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const manifest = (name) => `Package {\n    name: "${name}"\n    entry: "${name}.main"\n    caps: [.Stdio]\n}\n`;
const source = (name) => `namespace ${name}

/// Doubles a number.
pub fn double(n: u64) -> u64 {
    n * 2
}

pub fn main() needs { std.sys.Stdio } fails { std.sys.IoError } {
    std.sys.Stdio.write_out("\${double(21)}\\n")?
}
`;
write("files/app/package.blood", manifest("app"));
write("files/app/main.blood", source("app"));
write("files/app/nested/package.blood", manifest("nested"));
write("files/app/nested/main.blood", source("nested"));
write("files/ws/workspace.blood", `Workspace {\n    members: ["one", "two"]\n}\n`);
for (const name of ["one", "two"]) {
  write(`files/ws/${name}/package.blood`, manifest(name));
  write(`files/ws/${name}/main.blood`, source(name));
}

write("files/loose.blood", source("loose"));

const coverage = process.argv.includes("--coverage");
const coverageFile = join(dir, "coverage.json");

async function reportCoverage() {
  const [{ default: lib }, { default: report }, { default: reports }] = await Promise.all([
    import("istanbul-lib-coverage"), import("istanbul-lib-report"), import("istanbul-reports"),
  ]);
  const map = lib.createCoverageMap(JSON.parse(readFileSync(coverageFile, "utf8")));
  const context = report.createContext({ dir: join(import.meta.dirname, "../coverage"), coverageMap: map });
  for (const kind of ["text", "html"]) reports.create(kind).execute(context);
  const summary = map.getCoverageSummary();
  const low = ["statements", "branches", "functions", "lines"].filter((kind) => summary[kind].pct < 100);
  // Both files must be there: a file that never loads would otherwise go unnoticed.
  if (low.length || map.files().length !== 2) {
    throw new Error(`Coverage is below 100%: ${low.join(", ") || "a source file is missing"}`);
  }
}

try {
  await runTests({
    version: process.env.VSCODE_VERSION ?? "stable",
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
      if (existsSync(coverageFile)) await reportCoverage();
    } catch (error) {
      console.error(String(error));
      process.exitCode = 1;
    }
    // Don't leave the counting build where the normal one belongs.
    execFileSync(process.execPath, [join(import.meta.dirname, "../build.mjs")]);
  }
  rmSync(dir, { recursive: true, force: true });
}
