import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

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

/** Writes the Blood projects the tests open into `dir`. */
export function writeProjects(dir) {
  const write = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  write("app/package.blood", manifest("app"));
  write("app/main.blood", source("app"));
  write("app/nested/package.blood", manifest("nested"));
  write("app/nested/main.blood", source("nested"));
  write("ws/workspace.blood", `Workspace {\n    members: ["one", "two"]\n}\n`);
  for (const name of ["one", "two"]) {
    write(`ws/${name}/package.blood`, manifest(name));
    write(`ws/${name}/main.blood`, source(name));
  }
  write("loose.blood", source("loose"));
}
