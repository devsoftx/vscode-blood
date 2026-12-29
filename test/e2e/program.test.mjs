import assert from "node:assert/strict";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { bloodRoot, link, until, windows, withWindow } from "./vscode.mjs";

const exe = windows ? "blood.exe" : "blood";

async function finds(blood, expected) {
  await withWindow({ blood }, async (win) => {
    await win.open("app/main.blood");
    await win.hoverShows(/app\.double/);
    assert.deepEqual(win.starts(), [[join(win.home, expected, exe), "app"]]);
  });
}

test("finds Blood on PATH first", () => finds((home) => {
  link(bloodRoot, join(home, "on path"));
  link(bloodRoot, join(home, windows ? "local/Programs/Blood" : ".blood"));
  return { PATH: [process.env.PATH, join(home, "on path/bin")].reverse().join(delimiter) };
}, "on path/bin"));

if (windows) {
  test("finds Blood in %LOCALAPPDATA%", () => finds("default", "local/Programs/Blood/bin"));
  test("finds Blood when LOCALAPPDATA isn't set", () => finds((home) => {
    link(bloodRoot, join(home, "AppData/Local/Programs/Blood"));
    return { LOCALAPPDATA: undefined };
  }, "AppData/Local/Programs/Blood/bin"));
} else {
  test("finds Blood in $BLOOD_HOME", () => finds((home) => {
    link(bloodRoot, join(home, ".blood"));
    return { BLOOD_HOME: link(bloodRoot, join(home, "custom")) };
  }, "custom/bin"));
  test("finds Blood in ~/.blood", () => finds("default", ".blood/bin"));
  test("finds Blood in ~/.local/bin", () => finds((home) => {
    link(join(bloodRoot, "bin"), join(home, ".local/bin"));
  }, ".local/bin"));
  test("finds Blood in ~/.local/blood, without a PATH", () => finds((home) => {
    link(join(bloodRoot, "default"), join(home, ".local/blood"));
    return { PATH: undefined };
  }, ".local/blood"));
}

test("a missing program is reported once, and the buttons work", () => withWindow({ blood: "none" }, async (win) => {
  const missing = "Can't find the blood program";
  await win.open("app/main.blood");
  await win.notified(missing);
  await win.open("app/nested/main.blood");
  await win.page.waitForTimeout(1000);
  await win.notified(missing);

  await win.answer(missing, "Install Blood");
  const links = await until("the link opens", () => win.links(), (all) => all.length);
  assert.deepEqual(links, ["https://github.com/anomalyco/blood#get-started"]);

  await win.run("Blood: Restart Language Server");
  await win.notified(missing);
  await win.answer(missing);

  win.set({ "blood.server.path": "no/such/blood" });
  await win.notified("Nothing runnable is at: no/such/blood");
  await win.answer("Nothing runnable is at", "Open Settings");
  await win.page.locator(".settings-editor").getByText("Full path to the").first().waitFor();
  await win.page.keyboard.press("Escape");
  await win.page.locator(".settings-editor").waitFor({ state: "hidden" });
  assert.deepEqual(win.starts(), []);

  win.set({ "blood.server.path": join(win.home, "no such blood") });
  await win.notified("Nothing runnable is at: ");
  await win.answer("Nothing runnable is at");

  link(bloodRoot, join(win.home, "my blood"));
  win.set({ "blood.server.path": `~/my blood/bin/${exe}` });
  await until("the server starts", () => win.starts().length);
  assert.equal(win.starts()[0][0].replaceAll("\\", "/"), `${win.home}/my blood/bin/${exe}`.replaceAll("\\", "/"));
  await win.open("app/main.blood");
  await win.hoverShows(/app\.double/);
}));
