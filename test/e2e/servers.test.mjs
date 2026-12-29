import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { commandLines, until, windows, withWindow } from "./vscode.mjs";

const roots = (win) => win.starts().map(([, root]) => root);
const running = (win) => commandLines().filter((line) => line.includes(win.home) && /\blsp\s*$/.test(line)).length;

test("one server per project, restart, turning off, and closing", async () => {
  let closed;
  await withWindow({}, async (win) => {
    closed = win;
    await win.open("loose.blood");
    assert.equal(await win.hover(), "");
    assert.deepEqual(roots(win), [], "a file outside any package gets no server");

    await win.open("app/main.blood");
    await win.hoverShows(/app\.double/);
    await win.open("app/nested/main.blood");
    await win.hoverShows(/nested\.double/);
    await win.open("ws/one/main.blood");
    await win.hoverShows(/one\.double/);
    await win.open("ws/two/main.blood");
    await win.hoverShows(/two\.double/);
    assert.deepEqual(roots(win), ["app", "app/nested", "ws"]);
    assert.equal(running(win), 3);

    await win.run("Blood: Restart Language Server");
    await until("every server starts again", () => roots(win).slice(3).sort(), (all) => all.join() === "app,app/nested,ws");
    await win.hoverShows(/two\.double/);
    await until("the old servers are gone", () => running(win), (count) => count === 3);

    win.set({ "blood.server.enabled": false });
    await until("the servers stop", () => running(win), (count) => count === 0);
    assert.equal(await win.hover(), "");
    win.set({ "blood.server.enabled": undefined });
    await win.hoverShows(/two\.double/);
    assert.equal(await win.notifications("Blood").count(), 0);
  });
  await until("closing the window stops the servers", () => running(closed), (count) => count === 0);
});

/** A file that takes the place of Blood, as a setting. */
const instead = (text) => (home) => {
  const path = join(home, "instead.exe");
  writeFileSync(path, text(home), { mode: 0o755 });
  return { "blood.server.path": path };
};

test("a server that doesn't start is reported", () => withWindow({
  settings: instead(() => "#!/no/such/program\n"),
}, async (win) => {
  await win.open("app/main.blood");
  const message = "The Blood language server didn't start.";
  await win.notified(message);
  await win.answer(message);

  // VS Code ignores a request to show an output channel that was only just made.
  const output = win.page.locator(".part.panel").getByText("didn't start").first();
  await until("the command shows the output", async () => {
    await win.run("Blood: Show Language Server Output");
    return output.waitFor({ timeout: 5000 }).then(() => true, () => false);
  });
  await win.run("View: Hide Panel");
  await output.waitFor({ state: "hidden" });

  await win.run("Blood: Restart Language Server");
  await win.notified(message);
  await win.answer(message, "Show Output");
  await output.waitFor();

  win.set({ "blood.server.path": undefined });
  await win.open("app/main.blood");
  await win.hoverShows(/app\.double/);
}));

// These need a program that acts like a bad server, and a script can't be one on Windows.
const reply = '{"jsonrpc":"2.0","id":0,"result":{"capabilities":{}}}';
test("a stuck server doesn't block a restart", { skip: windows }, () => withWindow({
  settings: instead(() => `#!/bin/sh\nprintf 'Content-Length: ${reply.length}\\r\\n\\r\\n${reply}'\ncat >/dev/null\n`),
}, async (win) => {
  await win.open("app/main.blood");
  await until("the stuck server starts", () => win.starts().length);
  await win.page.waitForTimeout(1000);
  win.set({ "blood.server.path": undefined });
  await until("stopping it is reported", () => win.log().includes("Stopping the server failed"));
  await win.hoverShows(/app\.double/);
}));

test("restarting while a server is starting", { skip: windows }, () => withWindow({
  settings: instead((home) => `#!/bin/sh\nsleep 5\nexec '${home}/.blood/bin/blood' "$@"\n`),
}, async (win) => {
  await win.open("app/main.blood");
  await until("the slow server starts", () => win.starts().length);
  win.set({ "blood.server.path": undefined });
  await win.hoverShows(/app\.double/);
  await until("one server is left", () => running(win), (count) => count === 1);
  assert.equal(await win.notifications("Blood").count(), 0);
}));
