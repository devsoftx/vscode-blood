import { readFileSync } from "node:fs";
import { join } from "node:path";
import libCoverage from "istanbul-lib-coverage";
import libReport from "istanbul-lib-report";
import reports from "istanbul-reports";

/** Merges coverage files into a report in the folder `name`, and fails below 100% unless `partial`. */
export function reportCoverage(files, name, partial = false) {
  const map = libCoverage.createCoverageMap();
  for (const file of files) map.merge(JSON.parse(readFileSync(file, "utf8")));
  const context = libReport.createContext({ dir: join(import.meta.dirname, "..", name), coverageMap: map });
  for (const kind of ["text", "html", "json"]) reports.create(kind).execute(context);
  const summary = map.getCoverageSummary();
  const low = ["statements", "branches", "functions", "lines"].filter((kind) => summary[kind].pct < 100);
  // Both files must be there: a file that never loads would otherwise go unnoticed.
  if (!partial && (low.length || map.files().length !== 2)) {
    throw new Error(`Coverage is below 100%: ${low.join(", ") || "a source file is missing"}`);
  }
}
