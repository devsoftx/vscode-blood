import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import * as vscode from "vscode";
import { findBlood, findProject } from "../src/project";

const files = process.env.BLOOD_TEST_FILES!;
const open = async (path: string) => {
  const document = await vscode.workspace.openTextDocument(join(files, path));
  return { document, editor: await vscode.window.showTextDocument(document) };
};
const errors = (uri: vscode.Uri) => vscode.languages.getDiagnostics(uri).filter((d) => d.source === "blood");

async function until<T>(what: string, probe: () => T | Thenable<T>, ok: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const value = await probe();
    if (ok(value)) return value;
    if (Date.now() > deadline) throw new Error(`timed out: ${what}; last value: ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** Roots of the running `blood lsp` processes under the test folder (Linux only). */
function serverRoots(): string[] | undefined {
  if (process.platform !== "linux") return undefined;
  const script = `for p in /proc/[0-9]*; do tr '\\0' ' ' < $p/cmdline 2>/dev/null | grep -q 'blood lsp' && readlink $p/cwd; done; true`;
  const out = execFileSync("sh", ["-c", script], { encoding: "utf8" });
  return out.split("\n").filter((line) => line === files || line.startsWith(`${files}/`)).map((line) => line.slice(files.length + 1)).sort();
}

const hover = (document: vscode.TextDocument) =>
  vscode.commands.executeCommand<vscode.Hover[]>(
    "vscode.executeHoverProvider", document.uri, document.positionAt(document.getText().indexOf("double(21)") + 1));
const hoverText = (hovers: vscode.Hover[]) =>
  hovers.flatMap((h) => h.contents).map((c) => (typeof c === "string" ? c : c.value)).join("\n");

const settings = () => vscode.workspace.getConfiguration("blood.server");
const setPath = (path: string | undefined) => settings().update("path", path, vscode.ConfigurationTarget.Global);

/** Replaces a property until the returned function is called. */
function stub(target: object, key: string, descriptor: PropertyDescriptor): () => void {
  const original = Object.getOwnPropertyDescriptor(target, key)!;
  Object.defineProperty(target, key, { configurable: true, ...descriptor });
  return () => Object.defineProperty(target, key, original);
}

/** Records error messages, and answers each one with `choice`. */
function answerErrors(choice?: string): { messages: string[]; restore: () => void } {
  const messages: string[] = [];
  const value = async (message: string) => { messages.push(message); return choice; };
  return { messages, restore: stub(vscode.window, "showErrorMessage", { value }) };
}

/** Records the commands the extension runs that match `id`, without running them. */
function catchCommand(id: string): { calls: unknown[][]; restore: () => void } {
  const calls: unknown[][] = [];
  const original = vscode.commands.executeCommand;
  const value = (command: string, ...args: unknown[]) =>
    command === id ? Promise.resolve(void calls.push(args)) : original(command, ...args);
  return { calls, restore: stub(vscode.commands, "executeCommand", { value }) };
}

/** Sets environment variables (`undefined` removes one) until the returned function is called. */
function setEnv(values: Record<string, string | undefined>): () => void {
  const apply = (env: Record<string, string | undefined>) => {
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  const original = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  apply(values);
  return () => apply(original);
}

async function withScript(body: string, use: (path: string, dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "blood-script-"));
  try {
    const path = join(dir, "blood");
    writeFileSync(path, body, { mode: 0o755 });
    await use(path, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const tests: Record<string, () => Promise<void>> = {
  // Must run first: it replaces the trust event before the extension subscribes to it.
  async "nothing starts until the folder is trusted"() {
    const extension = vscode.extensions.getExtension("fabricio-rojas.blood-language-server")!;
    assert.equal(extension.isActive, false);
    let grant: (() => void) | undefined;
    const restoreEvent = stub(vscode.workspace, "onDidGrantWorkspaceTrust", {
      value: (listener: () => void) => { grant = listener; return { dispose() {} }; },
    });
    const restoreTrust = stub(vscode.workspace, "isTrusted", { get: () => false });
    let document: vscode.TextDocument;
    try {
      ({ document } = await open("app/main.blood"));
      await extension.activate();
      assert.equal((await hover(document)).length, 0);
      assert.deepEqual(serverRoots() ?? [], []);
    } finally {
      restoreTrust();
      restoreEvent();
    }
    grant!();
    await until("hover once trusted", () => hover(document), (h) => h.length === 1);
  },

  async "finds the project and the program"() {
    assert.equal(findProject(join(files, "ws/one/main.blood")), join(files, "ws"));
    assert.equal(findProject(join(files, "app/nested/main.blood")), join(files, "app/nested"));
    assert.equal(findProject(join(files, "loose.blood")), undefined);
    assert.equal(findBlood("/no/such/blood"), undefined);
    assert.equal(findBlood("blood"), undefined);
    const path = process.env.PATH;
    try {
      process.env.PATH = "";
      assert.equal(findBlood(""), join(homedir(), ".blood/bin/blood"));
      delete process.env.PATH;
      assert.equal(findBlood(""), join(homedir(), ".blood/bin/blood"));
      assert.equal(findBlood("~/.blood/bin/blood"), join(homedir(), ".blood/bin/blood"));
      assert.equal(findBlood(files), undefined, "a folder isn't a program");
      await withScript("", async (script, dir) => {
        process.env.PATH = dir;
        assert.equal(findBlood(""), script);
        const restore = stub(process, "platform", { value: "win32" });
        try {
          writeFileSync(join(dir, "blood.exe"), "", { mode: 0o755 });
          assert.equal(findBlood(""), join(dir, "blood.exe"));
        } finally {
          restore();
        }
      });
    } finally {
      process.env.PATH = path;
    }
  },

  async "finds Blood where each system installs it"() {
    const home = mkdtempSync(join(tmpdir(), "blood-home-"));
    const local = join(home, "local app data");
    const root = join(home, "custom root");
    const restoreEnv = setEnv({ PATH: "", HOME: home, USERPROFILE: home, LOCALAPPDATA: local, BLOOD_HOME: root });
    const install = (dir: string, exe: string) => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, exe), "", { mode: 0o755 });
      return join(dir, exe);
    };
    try {
      for (const platform of ["darwin", "linux"]) {
        const restore = stub(process, "platform", { value: platform });
        try {
          // From last to first choice: each one wins over those before it.
          for (const dir of [".local/blood", ".local/bin", ".blood/bin", "custom root/bin"]) {
            const path = install(join(home, dir), "blood");
            assert.equal(findBlood(""), path);
          }
          process.env.BLOOD_HOME = "relative";
          assert.equal(findBlood(""), join(home, ".blood/bin/blood"));
          process.env.BLOOD_HOME = root;
        } finally {
          restore();
        }
        for (const dir of [".local", ".blood", "custom root"]) rmSync(join(home, dir), { recursive: true });
      }

      const restore = stub(process, "platform", { value: "win32" });
      try {
        assert.equal(findBlood(""), undefined);
        const fallback = install(join(home, "AppData/Local/Programs/Blood/bin"), "blood.exe");
        assert.equal(findBlood(""), undefined, "LOCALAPPDATA wins over the default location");
        const path = install(join(local, "Programs/Blood/bin"), "blood.exe");
        assert.equal(findBlood(""), path);
        delete process.env.LOCALAPPDATA;
        assert.equal(findBlood(""), fallback);
      } finally {
        restore();
      }
    } finally {
      restoreEnv();
      rmSync(home, { recursive: true, force: true });
    }
  },

  async "hover, definition, symbols and folding"() {
    const { document } = await open("app/main.blood");
    assert.equal(document.languageId, "blood");
    const hovers = await until("hover", () => hover(document), (h) => h.length > 0);
    assert.equal(hovers.length, 1);
    assert.match(hoverText(hovers), /app\.double[\s\S]*Doubles a number/);

    const call = document.positionAt(document.getText().indexOf("double(21)") + 1);
    const [target] = await vscode.commands.executeCommand<(vscode.Location & vscode.LocationLink)[]>(
      "vscode.executeDefinitionProvider", document.uri, call);
    assert.equal((target.range ?? target.targetRange).start.line, 3);

    const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
      "vscode.executeDocumentSymbolProvider", document.uri);
    assert.deepEqual(symbols.map((s) => s.name), ["double", "main"]);

    const folds = await vscode.commands.executeCommand<vscode.FoldingRange[]>(
      "vscode.executeFoldingRangeProvider", document.uri);
    assert.ok(folds.some((f) => f.start === 3));

    const found = await vscode.commands.executeCommand<vscode.SymbolInformation[]>(
      "vscode.executeWorkspaceSymbolProvider", "double");
    assert.ok(found.some((s) => s.name.includes("double")));
  },

  async "errors appear and clear while typing"() {
    const { document, editor } = await open("app/main.blood");
    await until("clean start", () => errors(document.uri), (e) => e.length === 0);
    const at = document.positionAt(document.getText().indexOf("n * 2"));
    await editor.edit((edit) => edit.replace(new vscode.Range(at, at.translate(0, 5)), '"x"'));
    const [error] = await until("error", () => errors(document.uri), (e) => e.length > 0);
    assert.equal(error.range.start.line, 4);
    assert.match(error.message, /u64/);
    await editor.edit((edit) => edit.replace(new vscode.Range(at, at.translate(0, 3)), "n * 2"));
    await until("error cleared", () => errors(document.uri), (e) => e.length === 0);
    await document.save();
  },

  async "a nested package gets answers only from its own server"() {
    const { document } = await open("app/nested/main.blood");
    const hovers = await until("nested hover", () => hover(document), (h) => h.length > 0);
    assert.equal(hovers.length, 1);
    assert.match(hoverText(hovers), /nested\.double/);

    const call = document.positionAt(document.getText().indexOf("double(21)") + 1);
    const count = async (command: string, ...args: unknown[]) =>
      (await vscode.commands.executeCommand<unknown[]>(command, document.uri, ...args)).length;
    assert.equal(await count("vscode.executeDefinitionProvider", call), 1);
    assert.equal(await count("vscode.executeDocumentSymbolProvider"), 2);
    assert.ok((await count("vscode.executeFoldingRangeProvider")) > 0);
  },

  async "edits, saves and closes reach only the file's own server"() {
    const { document, editor } = await open("app/nested/main.blood");
    const at = document.positionAt(document.getText().indexOf("n * 2"));
    await editor.edit((edit) => edit.replace(new vscode.Range(at, at.translate(0, 5)), '"x"'));
    await until("nested error", () => errors(document.uri), (e) => e.length > 0);
    assert.equal(errors(document.uri).length, 1);
    await editor.edit((edit) => edit.replace(new vscode.Range(at, at.translate(0, 3)), "n * 2"));
    assert.ok(await document.save());
    await until("nested error cleared", () => errors(document.uri), (e) => e.length === 0);
    // Changing the language closes the file for the servers.
    const plain = await vscode.languages.setTextDocumentLanguage(document, "plaintext");
    assert.equal((await hover(plain)).length, 0);
    const again = await vscode.languages.setTextDocumentLanguage(plain, "blood");
    await until("hover after reopening", () => hover(again), (h) => h.length === 1);
  },

  async "a file outside any package gets no server and no error"() {
    const shown = answerErrors();
    try {
      const { document } = await open("loose.blood");
      assert.equal(document.languageId, "blood");
      assert.equal((await hover(document)).length, 0);
      assert.ok(!serverRoots()?.includes(""));
      assert.deepEqual(shown.messages, []);
    } finally {
      shown.restore();
    }
  },

  async "workspace members share one server"() {
    for (const name of ["one", "two"]) {
      const { document } = await open(`ws/${name}/main.blood`);
      const hovers = await until(`${name} hover`, () => hover(document), (h) => h.length > 0);
      assert.match(hoverText(hovers), new RegExp(`${name}\\.double`));
    }
    const roots = serverRoots();
    if (roots) assert.deepEqual(roots, ["app", "app/nested", "ws"]);
  },

  async "restart brings the servers back without leaving old ones"() {
    await Promise.all([1, 2].map(() => vscode.commands.executeCommand("blood.restartServer")));
    const { document } = await open("app/main.blood");
    await until("hover after restart", () => hover(document), (h) => h.length === 1);
    const roots = serverRoots();
    if (roots) await until("old servers gone", () => serverRoots()!, (r) => new Set(r).size === r.length);
  },

  async "turning the setting off stops the servers"() {
    const config = vscode.workspace.getConfiguration("blood.server");
    const { document } = await open("app/main.blood");
    await config.update("enabled", false, vscode.ConfigurationTarget.Global);
    await until("no hover", () => hover(document), (h) => h.length === 0);
    if (serverRoots()) await until("no servers", () => serverRoots()!, (r) => r.length === 0);
    await config.update("enabled", undefined, vscode.ConfigurationTarget.Global);
    await until("hover again", () => hover(document), (h) => h.length === 1);
  },

  async "the path setting is used"() {
    if (process.platform === "win32") return;
    const dir = mkdtempSync(join(tmpdir(), "blood-path-"));
    const mark = join(dir, "used");
    const wrapper = join(dir, "my blood");
    writeFileSync(wrapper, `#!/bin/sh\ntouch '${mark}'\nexec '${findBlood("")}' "$@"\n`, { mode: 0o755 });
    const config = vscode.workspace.getConfiguration("blood.server");
    try {
      const { document } = await open("app/main.blood");
      await config.update("path", wrapper, vscode.ConfigurationTarget.Global);
      await until("wrapper used", () => execFileSync("ls", [dir], { encoding: "utf8" }), (l) => l.includes("used"));
      await until("hover through wrapper", () => hover(document), (h) => h.length === 1);
    } finally {
      await config.update("path", undefined, vscode.ConfigurationTarget.Global);
      rmSync(dir, { recursive: true, force: true });
    }
  },

  async "a missing program is reported once, with working buttons"() {
    const settingsPage = catchCommand("workbench.action.openSettings");
    const opened: string[] = [];
    const restoreOpen = stub(vscode.env, "openExternal", {
      value: async (uri: vscode.Uri) => { opened.push(uri.toString()); return true; },
    });
    let restoreEnv = () => {};
    let errors = answerErrors("Open Settings");
    try {
      await setPath("/no/such/blood");
      await until("settings opened", () => settingsPage.calls.length, (n) => n > 0);
      assert.deepEqual(settingsPage.calls, [["blood.server.path"]]);
      assert.equal(errors.messages.length, 1);
      assert.match(errors.messages[0], /\/no\/such\/blood/);
      errors.restore();

      restoreEnv = setEnv({ PATH: "", HOME: files, USERPROFILE: files, LOCALAPPDATA: files, BLOOD_HOME: undefined });
      errors = answerErrors("Install Blood");
      await setPath(undefined);
      await until("install page opened", () => opened.length, (n) => n > 0);
      assert.match(opened[0], /github\.com\/anomalyco\/blood/);
      assert.equal(errors.messages.length, 1);
      assert.match(errors.messages[0], /Can't find/);
      errors.restore();

      errors = answerErrors(undefined);
      await vscode.commands.executeCommand("blood.restartServer");
      assert.equal(errors.messages.length, 1);
      assert.equal(opened.length, 1);
      assert.equal(settingsPage.calls.length, 1);
    } finally {
      errors.restore();
      restoreOpen();
      settingsPage.restore();
      restoreEnv();
    }
    await vscode.commands.executeCommand("blood.restartServer");
    const { document } = await open("app/main.blood");
    await until("hover once found", () => hover(document), (h) => h.length === 1);
  },

  async "a server that fails to start is reported"() {
    if (process.platform === "win32") return;
    await withScript("#!/bin/sh\nexit 3\n", async (script) => {
      for (const choice of [undefined, "Show Output"]) {
        const errors = answerErrors(choice);
        try {
          await setPath(script);
          await vscode.commands.executeCommand("blood.restartServer");
          assert.ok(errors.messages.includes("The Blood language server didn't start."), errors.messages.join("; "));
        } finally {
          errors.restore();
        }
      }
      await setPath(undefined);
    });
    await vscode.commands.executeCommand("blood.showOutput");
    await vscode.commands.executeCommand("blood.restartServer");
    const { document } = await open("app/main.blood");
    await until("hover after recovery", () => hover(document), (h) => h.length === 1);
  },

  async "a server that ignores shutdown doesn't block a restart"() {
    if (process.platform === "win32") return;
    const reply = '{"jsonrpc":"2.0","id":0,"result":{"capabilities":{}}}';
    const body = `#!/bin/sh\nprintf 'Content-Length: ${reply.length}\\r\\n\\r\\n${reply}'\ncat >/dev/null\n`;
    await withScript(body, async (script) => {
      await setPath(script);
      await vscode.commands.executeCommand("blood.restartServer");
      await setPath(undefined);
      await vscode.commands.executeCommand("blood.restartServer");
    });
    const { document } = await open("app/main.blood");
    await until("hover after a stuck server", () => hover(document), (h) => h.length === 1);
  },

  async "restarting while a server is still starting stops it cleanly"() {
    if (process.platform === "win32") return;
    await withScript(`#!/bin/sh\nsleep 1\nexec '${findBlood("")}' "$@"\n`, async (script) => {
      await setPath(script);
      await vscode.commands.executeCommand("blood.restartServer");
      mkdirSync(join(files, "slow"));
      writeFileSync(join(files, "slow/package.blood"), 'Package { name: "slow" }\n');
      writeFileSync(join(files, "slow/main.blood"), "namespace slow\n");
      const shown = answerErrors();
      try {
        await open("slow/main.blood");
        await vscode.commands.executeCommand("blood.restartServer");
        const roots = serverRoots();
        if (roots) assert.deepEqual(roots.filter((root) => root === "slow"), ["slow"]);
        // The client kills a server it couldn't stop after 2 seconds, which would show an error.
        await new Promise((resolve) => setTimeout(resolve, 1500));
        assert.deepEqual(shown.messages, []);
      } finally {
        shown.restore();
      }
      await setPath(undefined);
      await vscode.commands.executeCommand("blood.restartServer");
    });
  },

  // Must run last: the extension doesn't start servers again after this.
  async "shutting down stops every server for good"() {
    const extension = vscode.extensions.getExtension("fabricio-rojas.blood-language-server")!;
    // The module VS Code already loaded, not a second copy.
    const main = module.require(join(extension.extensionPath, "dist/extension.js")) as { deactivate(): Promise<void> };
    await main.deactivate();
    if (serverRoots()) await until("no servers", () => serverRoots()!, (r) => r.length === 0);
    mkdirSync(join(files, "late"));
    writeFileSync(join(files, "late/package.blood"), 'Package { name: "late" }\n');
    writeFileSync(join(files, "late/main.blood"), "namespace late\n");
    const { document } = await open("late/main.blood");
    assert.equal((await hover(document)).length, 0);
    assert.deepEqual(serverRoots() ?? [], []);
  },
};

export async function run(): Promise<void> {
  let failed = 0;
  for (const [name, test] of Object.entries(tests)) {
    const start = Date.now();
    try {
      await test();
      console.log(`ok   ${name} (${Date.now() - start} ms)`);
    } catch (error) {
      failed++;
      console.log(`FAIL ${name}\n${error instanceof Error ? error.stack : error}`);
    }
  }
  const report = process.env.BLOOD_COVERAGE_FILE;
  if (report) writeFileSync(report, JSON.stringify((globalThis as { __coverage__?: object }).__coverage__));
  if (failed) throw new Error(`${failed} test(s) failed`);
}
