"use strict";

const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { collectFiles, checkCssSyntax } = require("../scripts/check-syntax");

const ROOT = path.resolve(__dirname, "..");

test("checkCssSyntax accepts valid CSS constructs", () => {
  const css = `
    @import "./variables.css";
    @charset "UTF-8";
    @namespace url(http://www.w3.org/1999/xhtml);
    @layer reset, base;

    /* comment with braces { } parens ( ) quotes ' " and ; */
    :root {
      --bg: color-mix(in srgb, #123456 80%, transparent);
      --label: "hello \\"world\\" \\\ncontinued";
    }

    .icon-quoted {
      background-image: url("data:image/svg+xml;charset=UTF-8,%3Csvg%3E%3C/svg%3E");
    }

    .icon-unquoted {
      background-image: url(data:image/svg+xml;charset=utf-8,<svg xmlns='http://www.w3.org/2000/svg'/>);
    }

    .my-url\\:item {
      content: "a;b{c}d";
    }

    @media (max-width: 900px) {
      .panel {
        display: flex;
      }
    }

    @keyframes pulse {
      0% { opacity: 0.5; }
      100% { opacity: 1; }
    }
  `;

  assert.deepEqual(checkCssSyntax(css), []);
});

test("checkCssSyntax catches PR #16 playlist.css premature closing brace regression", () => {
  const css = [
    ".library-sort-select {",
    "  font-size: 0.78rem;",
    "  flex-shrink: 0;",
    "  cursor: pointer;",
    "}",
    "",
    ".library-sort-select:focus:not(:focus-visible) {",
    "  outline: none;",
    "}",
    "  appearance: none;",
    "  -webkit-appearance: none;",
    "  background-position: right 8px center;",
    "}"
  ].join("\n");

  const errors = checkCssSyntax(css);
  assert.deepEqual(
    errors.map((e) => [e.line, e.message]),
    [
      [10, "Unexpected top-level declaration outside selector block"],
      [11, "Unexpected top-level declaration outside selector block"],
      [12, "Unexpected top-level declaration outside selector block"],
      [13, "Unexpected closing brace '}'"]
    ]
  );
});

test("checkCssSyntax reports exact lines for unbalanced braces, parens, comments, strings, and url()", () => {
  assert.deepEqual(checkCssSyntax(".a {\n  color: red;\n"), [
    { line: 1, message: "Unclosed brace '{'" }
  ]);
  assert.deepEqual(checkCssSyntax(".a {}\n}\n"), [
    { line: 2, message: "Unexpected closing brace '}'" }
  ]);
  assert.deepEqual(checkCssSyntax(".a {\n  width: calc(100% - 10px;\n}\n"), [
    { line: 2, message: "Unclosed parenthesis '('" }
  ]);
  assert.deepEqual(checkCssSyntax(".a {\n  width: 10px);\n}\n"), [
    { line: 2, message: "Unexpected closing parenthesis ')'" }
  ]);
  assert.deepEqual(checkCssSyntax(".a {}\n/* unclosed\ncomment"), [
    { line: 2, message: "Unclosed block comment '/*'" }
  ]);
  assert.deepEqual(checkCssSyntax('.a {\n  content: "oops\n}\n'), [
    { line: 2, message: 'Unclosed string literal "' }
  ]);
  assert.deepEqual(checkCssSyntax(".a {\n  background: url(foo.png;\n"), [
    { line: 2, message: "Unclosed url(...)" },
    { line: 1, message: "Unclosed brace '{'" }
  ]);
});

test("all repository CSS files under src/ pass checkCssSyntax", () => {
  const cssFiles = collectFiles(path.join(ROOT, "src"), ".css", []);
  assert.ok(cssFiles.length >= 1);

  for (const file of cssFiles) {
    const source = fs.readFileSync(file, "utf8");
    const rel = path.relative(ROOT, file);
    assert.deepEqual(checkCssSyntax(source), [], `CSS syntax errors in ${rel}`);
  }
});
