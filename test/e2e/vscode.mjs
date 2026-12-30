// Drives one VS Code window with its own settings, home folder and copy of the test projects.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveCliArgsFromVSCodeExecutablePath } from "@vscode/test-electron";
import { _electron } from "playwright-core";
import { writeProjects } from "../projects.mjs";

export const windows = process.platform === "win32";
const exe = windows ? "blood.exe" : "blood";
const asRoot = process.getuid?.() === 0 ? ["--no-sandbox"] : [];

/** The folder Blood's installer made. */
export const bloodRoot = windows ? join(process.env.LOCALAPPDATA, "Programs", "Blood") : join(homedir(), ".blood");
// Without folders that have Blood, so that a test decides where it's found.
const cleanPath = process.env.PATH.split(delimiter).filter((dir) => !existsSync(join(dir, exe))).join(delimiter);

export function installExtension(code, vsix, extensions) {
  const [cli] = resolveCliArgsFromVSCodeExecutablePath(code);
  const args = ["--install-extension", vsix, `--extensions-dir=${extensions}`, `--user-data-dir=${extensions}-user`, ...asRoot];
  if (windows) execFileSync(`"${cli}"`, args.map((arg) => `"${arg}"`), { stdio: "inherit", shell: true });
  else execFileSync(cli, args, { stdio: "inherit" });
}

export async function until(what, probe, ok = Boolean, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await probe();
    if (ok(value)) return value;
    if (Date.now() > deadline) throw new Error(`timed out: ${what}; last value: ${JSON.stringify(value)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** Fails if `work` takes longer than `timeout`. Playwright waits forever for some things. */
async function within(what, work, timeout = 30_000) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out: ${what}`)), timeout);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Makes `path` lead to the folder `target`, and returns `path`. */
export function link(target, path) {
  mkdirSync(dirname(path), { recursive: true });
  // On Windows, only a junction needs no special rights.
  symlinkSync(realpathSync(target), path, "junction");
  return path;
}

/** Command lines of the running programs. */
export function commandLines() {
  const [command, ...args] = windows
    ? ["powershell", "-NoProfile", "-Command", "(Get-CimInstance Win32_Process).CommandLine"]
    : ["ps", "-A", "-ww", "-o", "args="];
  return execFileSync(command, args, { encoding: "utf8", maxBuffer: 1 << 26 }).split(/\r?\n/);
}

/**
 * Runs `use` with a new window. `blood` says where Blood is in the home folder: "default" for the
 * installer's place, "none", or a function that puts it somewhere and returns environment variables.
 * `settings` can be a function that gets the home folder too.
 */
export async function withWindow({ blood = "default", settings = {}, trust = true, files = {}, args = [] }, use) {
  const dir = realpathSync(mkdtempSync(join(process.env.E2E_DIR, "w-")));
  const home = join(dir, "home");
  const folder = join(dir, "files");
  const user = join(dir, "user");
  mkdirSync(join(user, "User"), { recursive: true });
  mkdirSync(join(home, "local"), { recursive: true });
  writeProjects(folder);
  for (const [path, text] of Object.entries(files)) writeFileSync(join(folder, path), text);

  const env = {
    ...process.env, PATH: cleanPath, BLOOD_HOME: undefined, HOME: home,
    // Stops VS Code from replacing PATH with the login shell's.
    VSCODE_CLI: "1",
    ...(windows && { USERPROFILE: home, LOCALAPPDATA: join(home, "local") }),
  };
  if (blood === "default") link(bloodRoot, windows ? join(home, "local/Programs/Blood") : join(home, ".blood"));
  else if (blood !== "none") Object.assign(env, blood(home));
  for (const key of Object.keys(env)) {
    if (env[key] === undefined) delete env[key];
    // Windows ignores case, so `Path` would hide this PATH.
    else if (key !== "PATH" && key.toUpperCase() === "PATH") delete env[key];
  }

  const win = new Window({ dir, home, folder, user });
  win.set({ "security.workspace.trust.enabled": !trust, ...(typeof settings === "function" ? settings(home) : settings) });
  const app = await _electron.launch({
    executablePath: process.env.E2E_CODE,
    args: [
      `--extensions-dir=${join(process.env.E2E_DIR, "extensions")}`, `--user-data-dir=${user}`,
      "--skip-welcome", "--skip-release-notes", "--disable-updates", "--disable-telemetry", "--disable-gpu", ...asRoot, ...args, folder,
    ],
    env,
  });
  // Playwright forgets the process once it ends.
  const code = app.process();
  try {
    win.page = await app.firstWindow();
    await win.page.waitForSelector(".monaco-workbench .statusbar-item", { timeout: 60_000 });
    // Links to other programs end here, so that no browser opens.
    await within("reaching VS Code's main process", app.evaluate(({ shell }) => {
      globalThis.openedLinks = [];
      shell.openExternal = async (url) => void globalThis.openedLinks.push(url);
    }));
    win.links = () => within("reading the opened links", app.evaluate(() => globalThis.openedLinks));
    await use(win);
    await within("the test passed, but VS Code didn't quit", app.close());
  } catch (error) {
    const shots = join(import.meta.dirname, "../../test-results");
    mkdirSync(shots, { recursive: true });
    const name = `${process.platform}-${Date.now()}`;
    await win.page?.screenshot({ path: join(shots, `${name}.png`) }).catch(() => {});
    throw new Error(`${error.message}\nScreenshot: test-results/${name}.png\nThe extension's log:\n${win.log().slice(-3000)}`, { cause: error });
  } finally {
    // A test that failed can leave the window open. Quitting could wait for an answer, so it isn't asked.
    if (code.exitCode === null) code.kill("SIGKILL");
  }
}

class Window {
  #settings = {
    "chat.disableAIFeatures": true,
    "editor.minimap.enabled": false,
    "extensions.ignoreRecommendations": true,
    "telemetry.telemetryLevel": "off",
    "window.dialogStyle": "custom",
    "workbench.quickOpen.closeOnFocusLost": false,
    "workbench.startupEditor": "none",
  };

  constructor(paths) {
    Object.assign(this, paths);
  }

  /** Changes settings the way a person does in settings.json. `undefined` removes one. */
  set(changes) {
    Object.assign(this.#settings, changes);
    writeFileSync(join(this.user, "User/settings.json"), JSON.stringify(this.#settings, undefined, 2));
  }

  /** What the extension wrote to its output channel. */
  log() {
    const logs = join(this.user, "logs");
    if (!existsSync(logs)) return "";
    return readdirSync(logs, { recursive: true })
      .filter((file) => file.endsWith("Blood Language Server.log"))
      .map((file) => readFileSync(join(logs, file), "utf8")).join("");
  }

  /** The servers started so far, as [program, project folder]. */
  starts() {
    return [...this.log().matchAll(/Starting (.+) lsp in (.+?)\r?$/gm)].map(([, program, root]) => [
      program, root.slice(this.folder.length + 1).replaceAll("\\", "/"),
    ]);
  }

  /** Types into the box at the top, and returns the choices once the one named `label` is there. */
  async #quick(text, label) {
    for (let tries = 5; ; tries--) {
      await this.#type(text);
      try {
        return await until(`"${label}" for ${text}`, () => this.#rows.evaluateAll((all) => all.map((row) => row.ariaLabel ?? "")),
          (labels) => this.#find(labels, label) >= 0, 10_000);
      } catch (error) {
        if (!tries) throw error;
        // The list is made when the box opens, and just after VS Code starts it can miss some commands.
        await this.page.keyboard.press("Escape");
        await this.page.locator(".quick-input-widget").waitFor({ state: "hidden" });
      }
    }
  }

  async #type(text) {
    const input = this.page.locator(".quick-input-widget input[type=text]").first();
    await until("the quick input opens", async () => {
      if (await input.isVisible()) return true;
      await this.page.keyboard.press("F1");
      await this.page.waitForTimeout(300);
      return input.isVisible();
    });
    await input.fill(text);
  }

  get #rows() {
    return this.page.locator(".quick-input-list .monaco-list-row");
  }

  // A command's name can be followed by a comma and its keys. A file or symbol can have more after a space.
  #find(labels, label) {
    const ends = /^[a-z]/.test(label) ? [",", " "] : [","];
    return labels.findIndex((text) => text === label || ends.some((end) => text.startsWith(label + end)));
  }

  async #choose(text, label) {
    const labels = await this.#quick(text, label);
    // By its label, because the list can still change.
    await this.page.locator(`.quick-input-list .monaco-list-row[aria-label=${JSON.stringify(labels[this.#find(labels, label)])}]`).click();
    await this.page.locator(".quick-input-widget").waitFor({ state: "hidden" });
  }

  async choices(text, label) {
    const labels = await this.#quick(text, label);
    await this.page.keyboard.press("Escape");
    await this.page.locator(".quick-input-widget").waitFor({ state: "hidden" });
    return labels;
  }

  async run(command) {
    await this.#choose(`>${command}`, command);
  }

  async open(path) {
    const file = join(this.folder, path);
    await this.#choose(file, path.split("/").at(-1));
    const uri = pathToFileURL(file).href;
    await until(`${path} is open`, () => this.page.evaluate((end) =>
      [...document.querySelectorAll(".editor-group-container.active .monaco-editor[data-uri]")]
        .some((editor) => decodeURIComponent(editor.dataset.uri).toLowerCase().endsWith(end)),
    decodeURIComponent(uri).toLowerCase().slice(-(path.length + 7))));
  }

  /** Puts the cursor at a place in the open file. */
  async goto(line, column = 1) {
    await this.#type(`:${line}:${column}`);
    await this.page.keyboard.press("Enter");
    await this.page.locator(".quick-input-widget").waitFor({ state: "hidden" });
    await this.cursorAt(line);
  }

  async cursorAt(line) {
    await until(`the cursor is on line ${line}`,
      () => this.page.locator("[id='status.editor.selection']").innerText().catch(() => ""),
      (text) => text.startsWith(`Ln ${line},`));
  }

  /** The visible lines of the open file, by number. */
  async lines() {
    return this.page.evaluate(() => {
      const editor = document.querySelector(".editor-group-container.active .editor-instance .monaco-editor");
      const top = (element) => Number.parseFloat(element.style.top);
      const texts = new Map([...editor.querySelectorAll(".view-lines > .view-line")]
        .map((line) => [top(line), line.textContent.replaceAll("\u00a0", " ")]));
      return Object.fromEntries([...editor.querySelectorAll(".margin-view-overlays > div")]
        .map((row) => [row.querySelector(".line-numbers")?.textContent, texts.get(top(row))])
        .filter(([number]) => number));
    });
  }

  async lineIs(number, text) {
    await until(`line ${number} is ${text}`, async () => (await this.lines())[number], (line) => line === text);
  }

  type(text) {
    return this.page.keyboard.type(text, { delay: 20 });
  }

  squiggles() {
    return this.page.locator(".editor-instance .squiggly-error").count();
  }

  /** The hover text for the call of `double` on line 9. */
  async hover() {
    await this.goto(9, 33);
    await this.run("Show or Focus Hover");
    const text = await this.page.locator(".monaco-resizable-hover:visible, .monaco-editor .monaco-hover:visible").first().innerText({ timeout: 2000 }).catch(() => "");
    await this.page.keyboard.press("Escape");
    return text;
  }

  async hoverShows(pattern) {
    assert.match(await until(`hover shows ${pattern}`, () => this.hover(), (text) => pattern.test(text), 60_000), pattern);
  }

  notifications(text) {
    return this.page.locator(".notifications-toasts .notification-list-item").filter({ hasText: text });
  }

  async notified(text) {
    await this.notifications(text).first().waitFor();
    assert.equal(await this.notifications(text).count(), 1);
  }

  /** Clicks a button in the notification, or closes it. */
  async answer(text, button) {
    const item = this.notifications(text).first();
    // Not by position, because another notification can move this one at any time.
    const target = button ? item.getByRole("button", { name: button }) : item.locator(".codicon-notifications-clear");
    await target.dispatchEvent("click");
    await item.waitFor({ state: "hidden" });
  }
}
