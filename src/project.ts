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

/** The configured program, or `blood` from PATH, or from where Blood gets installed on this system. */
export function findBlood(configured: string): string | undefined {
  if (configured) {
    const path = configured.replace(/^~(?=[\\/])/, homedir());
    return isAbsolute(path) && isExecutable(path) ? path : undefined;
  }
  // An app opened from the macOS Dock doesn't get the PATH set in the shell profile.
  const exe = process.platform === "win32" ? "blood.exe" : "blood";
  const dirs = (process.env.PATH ?? "").split(delimiter).filter(isAbsolute);
  return [...dirs, ...installDirs()].map((dir) => join(dir, exe)).find(isExecutable);
}

/** Where Blood's `install.ps1`, `install.sh` and manual install steps put the program. */
function installDirs(): string[] {
  const home = homedir();
  if (process.platform === "win32") {
    return [join(process.env.LOCALAPPDATA || join(home, "AppData", "Local"), "Programs", "Blood", "bin")];
  }
  return [
    join(process.env.BLOOD_HOME ?? "", "bin"),
    join(home, ".blood", "bin"),
    join(home, ".local", "bin"),
    join(home, ".local", "blood"),
  ].filter(isAbsolute);
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}
