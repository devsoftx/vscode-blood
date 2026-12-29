import assert from "node:assert/strict";
import { test } from "node:test";
import { until, withWindow } from "./vscode.mjs";

test("nothing starts until the folder is trusted", () => withWindow({ trust: false }, async (win) => {
  await win.open("app/main.blood");
  await win.page.locator(".view-line span[class^=mtk]", { hasText: "namespace" }).first().waitFor();
  assert.equal(await win.hover(), "");
  assert.deepEqual(win.starts(), []);
  await win.page.getByRole("button", { name: "Manage", exact: true }).first().click();
  await win.page.locator(".workspace-trust-editor").getByRole("button", { name: "Trust", exact: true }).first().click();
  await until("the server starts", () => win.starts().length);
  await win.page.keyboard.press("Escape");
  await win.open("app/main.blood");
  await win.hoverShows(/app\.double[\s\S]*Doubles a number/);
}));

test("hover, definition, symbols, folding, errors and the message log", () => withWindow({
  settings: { "blood.trace.server": "messages" }, args: ["--log", "local.blood-language-server:trace"],
}, async (win) => {
  await win.open("app/main.blood");
  await win.hoverShows(/app\.double[\s\S]*Doubles a number/);

  await win.goto(9, 33);
  await win.run("Go to Definition");
  await win.cursorAt(4);

  const symbols = await win.choices("@", "double");
  assert.equal(symbols.length, 2);
  assert.match(symbols[1], /main/);
  await win.choices("#double", "app.double");

  await win.goto(4);
  await win.run("Fold");
  await until("the function is folded", async () => !("5" in await win.lines()));
  assert.match(win.log(), /textDocument\/foldingRange/, "the server says what to fold");
  await win.run("Unfold");
  await win.lineIs(5, "    n * 2");

  assert.equal(await win.squiggles(), 0);
  await win.goto(5, 10);
  await win.type(" + missing");
  await until("an error appears", () => win.squiggles());
  for (let i = 0; i < " + missing".length; i++) await win.page.keyboard.press("Backspace");
  await until("the error is gone", async () => (await win.squiggles()) === 0);

  // The setting only counts when the output channel's level is Trace, as `args` sets it here.
  assert.doesNotMatch(win.log(), /Params: /);
  win.set({ "blood.trace.server": "verbose" });
  await until("the log has the messages' contents", async () => {
    await win.hover();
    return /Params: /.test(win.log());
  });
  assert.equal(win.starts().length, 1, "changing the log setting doesn't restart the server");
}));
