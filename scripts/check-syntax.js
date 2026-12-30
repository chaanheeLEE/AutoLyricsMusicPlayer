"use strict";

// src/, scripts/, test/ 하위 모든 .js를 `node --check`로, src/ 하위 모든 .css를 무의존 구문 검사로 검증한다.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const JS_TARGET_DIRS = ["src", "scripts", "test"];
const CSS_TARGET_DIRS = ["src"];

function collectFiles(dir, ext, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== "__pycache__") {
        collectFiles(full, ext, out);
      }
    } else if (entry.name.endsWith(ext)) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Lightweight dependency-free CSS syntax checker.
 * Detects unclosed comments/strings/url(...), unbalanced `{}`/`()`,
 * and top-level declarations outside selector blocks.
 * @param {string} source
 * @returns {Array<{ line: number, message: string }>}
 */
function checkCssSyntax(source) {
  const src = String(source || "");
  const len = src.length;
  const errors = [];
  const braceStack = [];
  const parenStack = [];
  let line = 1;
  let i = 0;
  let topStmt = "";
  let topStmtStartLine = 1;

  function appendTopChar(ch, currentLine) {
    if (braceStack.length !== 0 || parenStack.length !== 0) return;
    if (topStmt.length === 0) {
      if (/\s/.test(ch)) return;
      topStmtStartLine = currentLine;
    }
    topStmt += ch;
  }

  while (i < len) {
    const ch = src[i];

    // Line endings
    if (ch === "\r") {
      if (src[i + 1] === "\n") {
        appendTopChar(" ", line);
        i += 2;
      } else {
        appendTopChar(" ", line);
        i += 1;
      }
      line += 1;
      continue;
    }
    if (ch === "\n") {
      appendTopChar(" ", line);
      line += 1;
      i += 1;
      continue;
    }

    // Block comments /* ... */
    if (ch === "/" && src[i + 1] === "*") {
      const startLine = line;
      i += 2;
      let closed = false;
      while (i < len) {
        if (src[i] === "*" && src[i + 1] === "/") {
          i += 2;
          closed = true;
          break;
        }
        if (src[i] === "\r") {
          i += src[i + 1] === "\n" ? 2 : 1;
          line += 1;
          continue;
        }
        if (src[i] === "\n") {
          line += 1;
        }
        i += 1;
      }
      if (!closed) {
        errors.push({ line: startLine, message: "Unclosed block comment '/*'" });
      }
      continue;
    }

    // Strings '...' or "..."
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const startLine = line;
      appendTopChar(ch, line);
      i += 1;
      let closed = false;
      while (i < len) {
        const sc = src[i];
        if (sc === "\\") {
          if (src[i + 1] === "\r") {
            i += src[i + 2] === "\n" ? 3 : 2;
            line += 1;
            continue;
          }
          if (src[i + 1] === "\n") {
            i += 2;
            line += 1;
            continue;
          }
          appendTopChar(sc, line);
          if (i + 1 < len) appendTopChar(src[i + 1], line);
          i += 2;
          continue;
        }
        if (sc === quote) {
          appendTopChar(sc, line);
          i += 1;
          closed = true;
          break;
        }
        if (sc === "\n" || sc === "\r") {
          // Leave newline for the outer loop to increment `line`
          break;
        }
        appendTopChar(sc, line);
        i += 1;
      }
      if (!closed) {
        errors.push({ line: startLine, message: `Unclosed string literal ${quote}` });
      }
      continue;
    }

    // Backslash escape outside strings (e.g., \. \: \))
    if (ch === "\\") {
      appendTopChar(ch, line);
      if (i + 1 < len) {
        if (src[i + 1] === "\r") {
          i += src[i + 2] === "\n" ? 3 : 2;
          line += 1;
          continue;
        }
        if (src[i + 1] === "\n") {
          i += 2;
          line += 1;
          continue;
        }
        appendTopChar(src[i + 1], line);
        i += 2;
      } else {
        i += 1;
      }
      continue;
    }

    // Case-insensitive url(...) with identifier boundary (ignore my-url()
    if (
      (ch === "u" || ch === "U") &&
      src.slice(i, i + 4).toLowerCase() === "url(" &&
      (i === 0 || !/[A-Za-z0-9_-]/.test(src[i - 1]))
    ) {
      const urlStartLine = line;
      appendTopChar("url(", line);
      i += 4;
      while (i < len && /[ \t\f]/.test(src[i])) {
        i += 1;
      }
      if (src[i] === "\r" || src[i] === "\n") {
        // Consume leading whitespace including newlines
        while (i < len && /\s/.test(src[i])) {
          if (src[i] === "\r") {
            i += src[i + 1] === "\n" ? 2 : 1;
            line += 1;
          } else if (src[i] === "\n") {
            i += 1;
            line += 1;
          } else {
            i += 1;
          }
        }
      }
      if (src[i] === "'" || src[i] === '"') {
        // Quoted url("...") — let normal loop handle string and closing ')'
        parenStack.push(urlStartLine);
        continue;
      }
      // Unquoted url(...) — consume until matching unescaped ')'
      let closed = false;
      while (i < len) {
        const uc = src[i];
        if (uc === "\\") {
          if (src[i + 1] === "\r") {
            i += src[i + 2] === "\n" ? 3 : 2;
            line += 1;
            continue;
          }
          if (src[i + 1] === "\n") {
            i += 2;
            line += 1;
            continue;
          }
          i += 2;
          continue;
        }
        if (uc === "\r") {
          i += src[i + 1] === "\n" ? 2 : 1;
          line += 1;
          continue;
        }
        if (uc === "\n") {
          line += 1;
          i += 1;
          continue;
        }
        if (uc === ")") {
          appendTopChar(")", line);
          i += 1;
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) {
        errors.push({ line: urlStartLine, message: "Unclosed url(...)" });
      }
      continue;
    }

    if (ch === "(") {
      appendTopChar(ch, line);
      parenStack.push(line);
      i += 1;
      continue;
    }
    if (ch === ")") {
      if (parenStack.length === 0) {
        errors.push({ line, message: "Unexpected closing parenthesis ')'" });
      } else {
        parenStack.pop();
      }
      appendTopChar(ch, line);
      i += 1;
      continue;
    }
    if (ch === "{") {
      topStmt = "";
      braceStack.push(line);
      i += 1;
      continue;
    }
    if (ch === "}") {
      if (braceStack.length === 0) {
        errors.push({ line, message: "Unexpected closing brace '}'" });
        topStmt = "";
      } else {
        braceStack.pop();
        if (braceStack.length === 0) {
          topStmt = "";
        }
      }
      i += 1;
      continue;
    }
    if (ch === ";") {
      if (braceStack.length === 0 && parenStack.length === 0) {
        const trimmed = topStmt.trim();
        if (trimmed && !trimmed.startsWith("@")) {
          errors.push({
            line: topStmtStartLine,
            message: "Unexpected top-level declaration outside selector block"
          });
        }
        topStmt = "";
      }
      i += 1;
      continue;
    }

    appendTopChar(ch, line);
    i += 1;
  }

  for (const openLine of braceStack) {
    errors.push({ line: openLine, message: "Unclosed brace '{'" });
  }
  for (const openLine of parenStack) {
    errors.push({ line: openLine, message: "Unclosed parenthesis '('" });
  }

  return errors;
}

function main() {
  const jsFiles = JS_TARGET_DIRS.flatMap((d) => collectFiles(path.join(ROOT, d), ".js", []));
  const cssFiles = CSS_TARGET_DIRS.flatMap((d) => collectFiles(path.join(ROOT, d), ".css", []));
  let failed = 0;

  for (const file of jsFiles) {
    const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
    if (result.status !== 0) {
      failed += 1;
      console.error(`[syntax] ${path.relative(ROOT, file)}\n${result.stderr}`);
    }
  }

  for (const file of cssFiles) {
    const source = fs.readFileSync(file, "utf8");
    const cssErrors = checkCssSyntax(source);
    if (cssErrors.length > 0) {
      failed += 1;
      const rel = path.relative(ROOT, file);
      for (const err of cssErrors) {
        console.error(`[syntax] ${rel}:${err.line} - ${err.message}`);
      }
    }
  }

  console.log(`[syntax] ${jsFiles.length} js files, ${cssFiles.length} css files checked, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

if (require.main === module) {
  main();
}

module.exports = { collectFiles, checkCssSyntax };
