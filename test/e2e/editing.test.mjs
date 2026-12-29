import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { until, withWindow } from "./vscode.mjs";

// Each entry is code, a part of it, and the scope that part must have.
const samples = [
  ["#!/usr/bin/env blood", "#!", "comment.line.number-sign.blood"],
  ["/// Docs", "Docs", "comment.line.documentation.blood"],
  ["// Note", "Note", "comment.line.double-slash.blood"],
  ["@derive(Json)", "@", "punctuation.definition.annotation.blood"],
  ["@derive(Json)", "derive", "entity.name.attribute.blood"],
  ["@derive(Json)", "Json", "meta.annotation.arguments.blood"],
  ['let a = "x\\n"', "\\n", "constant.character.escape.blood"],
  ['let a = "$$5"', "$$", "constant.character.escape.blood"],
  ['let a = b"x"', 'b"', "storage.type.string.blood"],
  ['let a = r#"x"#', "x", "string.quoted.double.raw.blood"],
  ['let a = "text"', "text", "string.quoted.double.blood"],
  ["let a = 'c'", "c'", "constant.character.blood"],
  ["let r#fn = 1", "r#fn", "variable.other.blood"],
  ['let a = "${b}"', "${", "punctuation.section.embedded.begin.blood"],
  ['let a = "${b}"', "b}", "meta.embedded.line.blood"],
  ['let a = "${b}"', '}"', "punctuation.section.embedded.end.blood"],
  ['let a = "$name"', "$name", "variable.interpolation.blood"],
  ["quote { $(name) }", "$(name)", "variable.interpolation.blood"],
  ["fn f() {}", "fn", "storage.type.blood"],
  ["pub fn f() {}", "pub", "storage.modifier.blood"],
  ["if a { b }", "if", "keyword.control.blood"],
  ["fn f() requires a { b }", "requires", "keyword.other.blood"],
  ["return a", "return", "keyword.control.blood"],
  ["race { a }", "race", "keyword.control.blood"],
  ["let a = b", "let", "keyword.other.blood"],
  ["let a = true", "true", "constant.language.blood"],
  ["self.a", "self", "variable.language.blood"],
  ["let a = 0xffu8", "0xffu8", "constant.numeric.blood"],
  ["let a: u64 = b", "u64", "support.type.primitive.blood"],
  ["call(a)", "call", "entity.name.function.blood"],
  ["let a = .Red", ".Red", "variable.other.enummember.blood"],
  ["let a: Color = b", "Color", "entity.name.type.blood"],
  ["let a = b + c", "+", "keyword.operator.blood"],
  ['let a = """\n    block\n    """', "block", "string.quoted.triple.blood"],
];

test("highlights every kind of code in the grammar", () => {
  const grammar = JSON.parse(readFileSync(join(import.meta.dirname, "../../grammar/blood.tmLanguage.json"), "utf8"));
  const names = new Set();
  const collect = (value) => {
    if (!value || typeof value !== "object") return;
    for (const [key, item] of Object.entries(value)) {
      if (key === "name" && typeof item === "string") names.add(item);
      else collect(item);
    }
  };
  collect(grammar.repository);
  assert.deepEqual([...names].filter((name) => !samples.some(([, , scope]) => scope === name)), [], "no sample for these");

  let line = 1;
  const places = samples.map(([code, part, scope]) => {
    const before = code.slice(0, code.indexOf(part)).split("\n");
    const place = { line: line + before.length - 1, column: before.at(-1).length + 1, code, part, scope };
    line += code.split("\n").length;
    return place;
  });
  return withWindow({ files: { "colors.blood": `${samples.map(([code]) => code).join("\n")}\n` } }, async (win) => {
    await win.open("colors.blood");
    await win.goto(1);
    await win.run("Developer: Inspect Editor Tokens and Scopes");
    const widget = win.page.locator(".token-inspect-widget");
    const wrong = [];
    for (const { line, column, code, part, scope } of places) {
      await win.goto(line, column);
      // The scopes come right after the cursor moves.
      const text = await until("the scopes", () => widget.innerText(), (all) => all.includes(scope), 3000)
        .catch(() => widget.innerText());
      if (!text.split(/\s+/).includes(scope)) wrong.push({ code, part, scope, text });
    }
    assert.deepEqual(wrong, []);
  });
});

test("brackets, quotes, comments, indents and breakpoints", () => withWindow({
  blood: "none", settings: { "blood.server.enabled": false }, files: { "indent.blood": "\n", "edit.blood": "\n\n\n\n\"a \"\n\nabc\n\nlet a = b\n" },
}, async (win) => {
  await win.open("indent.blood");
  await win.type("fn f() {\nx");
  await win.lineIs(2, "    x");
  await win.lineIs(3, "}");

  await win.open("edit.blood");
  for (const [line, open, closed] of [[1, "(", "()"], [2, "[", "[]"], [3, "{", "{}"], [4, '"', '""']]) {
    await win.goto(line);
    await win.type(open);
    await win.lineIs(line, closed);
  }
  // Inside a string, a quote only closes it.
  await win.goto(5, 3);
  await win.type('"');
  await win.lineIs(5, '"a" "');
  // Opening a bracket or quote around a selection keeps the selected text.
  for (const [open, text] of [["(", "(abc)"], ["[", "([abc])"], ["{", "([{abc}])"], ['"', '([{"abc"}])']]) {
    await win.goto(7, 1 + (text.length - 5) / 2);
    for (let i = 0; i < 3; i++) await win.page.keyboard.press("Shift+ArrowRight");
    await win.type(open);
    await win.lineIs(7, text);
  }
  await win.goto(9);
  await win.run("Toggle Line Comment");
  await win.lineIs(9, "// let a = b");
  await win.run("Toggle Line Comment");
  await win.lineIs(9, "let a = b");
  await win.run("Debug: Toggle Breakpoint");
  await win.page.locator(".editor-instance [class*=codicon-debug-breakpoint]").first().waitFor();
}));
