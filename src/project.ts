import { accessSync, constants, existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";

/**
 * The root of the project a file belongs to. `workspace.blood` wins over a nearer `package.blood`,
 * so members share their workspace's server. `blood lsp` can't serve a file outside any package.
 */
export function findProject(file: string): string | undefined {
  return findUp(dirname(file), "workspace.blood") ?? findUp(dirname(file), "package.blood");
}

function findUp(start: string, name: string): string | undefined {
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, name))) return dir;
    if (dirname(dir) === dir) return undefined;
  }
}

/** The configured program, or `blood` from PATH, or the installer's default location. */
export function findBlood(configured: string): string | undefined {
  if (configured) {
    const path = configured.replace(/^~(?=[\\/])/, homedir());
    return isAbsolute(path) && isExecutable(path) ? path : undefined;
  }
  // An app opened from the macOS Dock doesn't get the PATH set in the shell profile.
  const exe = process.platform === "win32" ? "blood.exe" : "blood";
  const dirs = (process.env.PATH ?? "").split(delimiter).filter(isAbsolute);
  return [...dirs, join(homedir(), ".blood", "bin")].map((dir) => join(dir, exe)).find(isExecutable);
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}
