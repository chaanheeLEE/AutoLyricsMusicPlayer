"use strict";

const fs = require("node:fs");
const path = require("node:path");

const KEYWORDS = new Set([
  "await", "break", "case", "catch", "class", "const", "continue", "debugger",
  "default", "delete", "do", "else", "enum", "export", "extends", "false",
  "finally", "for", "function", "if", "import", "in", "instanceof", "let",
  "new", "null", "return", "static", "super", "switch", "this", "throw",
  "true", "try", "typeof", "undefined", "var", "void", "while", "with", "yield",
  "as", "from", "of", "get", "set", "async"
]);

// JS 언어 예약어 및 제어문 키워드 (식별자 참조에서 무조건 제외)
const RESERVED_WORDS = new Set([
  "await", "break", "case", "catch", "class", "const", "continue", "debugger",
  "default", "delete", "do", "else", "enum", "export", "extends", "false",
  "finally", "for", "function", "if", "import", "in", "instanceof", "new",
  "null", "return", "super", "switch", "this", "throw", "true", "try",
  "typeof", "undefined", "var", "void", "while", "with", "yield"
]);

const DEFAULT_GLOBALS = new Set([
  // JavaScript standard built-ins
  "Array", "ArrayBuffer", "BigInt", "Boolean", "DataView", "Date", "Error",
  "EvalError", "Float32Array", "Float64Array", "Function", "Infinity",
  "Int8Array", "Int16Array", "Int32Array", "Intl", "JSON", "Map", "Math",
  "NaN", "Number", "Object", "Promise", "Proxy", "RangeError", "ReferenceError",
  "Reflect", "RegExp", "Set", "SharedArrayBuffer", "String", "Symbol",
  "SyntaxError", "TypeError", "Uint8Array", "Uint8ClampedArray", "Uint16Array",
  "Uint32Array", "URIError", "WeakMap", "WeakSet", "decodeURI",
  "decodeURIComponent", "encodeURI", "encodeURIComponent", "eval", "globalThis",
  "isFinite", "isNaN", "parseFloat", "parseInt", "structuredClone",
  // Browser / Electron Renderer DOM & Web APIs
  "window", "self", "document", "navigator", "location", "history", "screen",
  "localStorage", "sessionStorage", "console", "performance", "crypto",
  "alert", "confirm", "prompt", "atob", "btoa", "fetch", "Headers", "Request",
  "Response", "AbortController", "AbortSignal", "URL", "URLSearchParams",
  "Blob", "File", "FileReader", "FormData", "Event", "CustomEvent",
  "KeyboardEvent", "MouseEvent", "InputEvent", "HTMLElement", "Element",
  "Node", "NodeList", "DOMParser", "Audio", "Image", "MediaMetadata",
  "ResizeObserver", "MutationObserver", "IntersectionObserver",
  "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
  "queueMicrotask", "setTimeout", "clearTimeout", "setInterval", "clearInterval",
  // CommonJS / UMD interop globals
  "module", "exports", "require", "arguments"
]);

const REGEX_PREV_KEYWORDS = new Set([
  "return", "throw", "case", "delete", "void", "typeof", "in", "instanceof",
  "new", "await", "yield", "else", "do", "of"
]);

function isIdentStart(ch) {
  return /[A-Za-z_$]/.test(ch);
}

function isIdentPart(ch) {
  return /[A-Za-z0-9_$]/.test(ch);
}

function isRegexAllowedAfter(prevToken) {
  if (!prevToken) return true;
  if (prevToken.type === "ident" && REGEX_PREV_KEYWORDS.has(prevToken.value)) {
    return true;
  }
  if (prevToken.type === "punct") {
    return !["]", "++", "--"].includes(prevToken.value) && prevToken.value !== ")";
  }
  if (prevToken.type === "paren_close") {
    // `if (cond) /re/` or `while (cond) /re/` vs `(a + b) / c`
    return Boolean(prevToken.isControlCondition);
  }
  return false;
}

/**
 * Tokenize JavaScript source while respecting strings, comments, regex literals,
 * and nested `${...}` expressions inside template literals.
 * @param {string} source
 * @returns {Array<{type: string, value: string, line: number}>}
 */
function tokenizeJS(source) {
  const src = String(source || "");
  const tokens = [];
  const len = src.length;
  let i = 0;
  let line = 1;
  let braceDepth = 0;
  const templateStack = [];
  const parenStack = [];

  function pushToken(token) {
    tokens.push(token);
  }

  function prevNonPunct() {
    return tokens.length > 0 ? tokens[tokens.length - 1] : null;
  }

  function readTemplateChunk(startLine) {
    const chunkLine = startLine;
    while (i < len) {
      const c = src[i];
      if (c === "\\") {
        if (src[i + 1] === "\r" && src[i + 2] === "\n") {
          line += 1;
          i += 3;
        } else {
          if (src[i + 1] === "\n") line += 1;
          i += 2;
        }
        continue;
      }
      if (c === "\n") {
        line += 1;
        i += 1;
        continue;
      }
      if (c === "`") {
        i += 1;
        pushToken({ type: "string", value: "`", line: chunkLine });
        return;
      }
      if (c === "$" && src[i + 1] === "{") {
        i += 2;
        pushToken({ type: "template_expr_start", value: "${", line: chunkLine });
        templateStack.push(braceDepth);
        return;
      }
      i += 1;
    }
    pushToken({ type: "string", value: "`", line: chunkLine });
  }

  while (i < len) {
    const ch = src[i];

    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\f" || ch === "\v") {
      i += 1;
      continue;
    }
    if (ch === "\n") {
      line += 1;
      i += 1;
      continue;
    }

    // Comments
    if (ch === "/" && src[i + 1] === "/") {
      i += 2;
      while (i < len && src[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      i += 2;
      while (i < len && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] === "\n") line += 1;
        i += 1;
      }
      i += 2;
      continue;
    }

    // Strings
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const startLine = line;
      i += 1;
      while (i < len && src[i] !== quote) {
        if (src[i] === "\\") {
          if (src[i + 1] === "\r" && src[i + 2] === "\n") {
            line += 1;
            i += 3;
          } else {
            if (src[i + 1] === "\n") line += 1;
            i += 2;
          }
          continue;
        }
        if (src[i] === "\n") line += 1;
        i += 1;
      }
      if (i < len) i += 1;
      pushToken({ type: "string", value: quote, line: startLine });
      continue;
    }

    // Template literals
    if (ch === "`") {
      const startLine = line;
      i += 1;
      readTemplateChunk(startLine);
      continue;
    }

    // Regex literal vs division operator
    if (ch === "/" && isRegexAllowedAfter(prevNonPunct())) {
      const startLine = line;
      i += 1;
      let inClass = false;
      while (i < len) {
        const rc = src[i];
        if (rc === "\\") {
          i += 2;
          continue;
        }
        if (rc === "[") {
          inClass = true;
          i += 1;
          continue;
        }
        if (rc === "]") {
          inClass = false;
          i += 1;
          continue;
        }
        if (rc === "/" && !inClass) {
          i += 1;
          while (i < len && /[a-zA-Z]/.test(src[i])) i += 1;
          break;
        }
        if (rc === "\n") {
          line += 1;
          i += 1;
          break;
        }
        i += 1;
      }
      pushToken({ type: "regex", value: "//", line: startLine });
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(src[i + 1] || ""))) {
      const startLine = line;
      const start = i;
      i += 1;
      while (i < len && /[0-9a-zA-Z_.]/.test(src[i])) {
        if ((src[i] === "e" || src[i] === "E") && (src[i + 1] === "+" || src[i + 1] === "-")) {
          i += 2;
          continue;
        }
        i += 1;
      }
      pushToken({ type: "number", value: src.slice(start, i), line: startLine });
      continue;
    }

    // Identifiers
    if (isIdentStart(ch)) {
      const startLine = line;
      const start = i;
      i += 1;
      while (i < len && isIdentPart(src[i])) i += 1;
      pushToken({ type: "ident", value: src.slice(start, i), line: startLine });
      continue;
    }

    // Track parens to recognize control statement closing paren (`if (...)`, `for (...)`, `while (...)`)
    if (ch === "(") {
      const prev = prevNonPunct();
      const isCtrl = Boolean(
        prev && prev.type === "ident" && ["if", "for", "while", "with"].includes(prev.value)
      );
      parenStack.push(isCtrl);
      i += 1;
      pushToken({ type: "punct", value: "(", line });
      continue;
    }
    if (ch === ")") {
      const isCtrl = parenStack.length > 0 ? parenStack.pop() : false;
      i += 1;
      pushToken({ type: "paren_close", value: ")", line, isControlCondition: isCtrl });
      continue;
    }

    // Braces & template `${...}` closing
    if (ch === "{") {
      braceDepth += 1;
      i += 1;
      pushToken({ type: "punct", value: "{", line });
      continue;
    }
    if (ch === "}") {
      if (templateStack.length > 0 && templateStack[templateStack.length - 1] === braceDepth) {
        const endLine = line;
        templateStack.pop();
        i += 1;
        pushToken({ type: "template_expr_end", value: "}`", line: endLine });
        readTemplateChunk(endLine);
        continue;
      }
      braceDepth = Math.max(0, braceDepth - 1);
      i += 1;
      pushToken({ type: "punct", value: "}", line });
      continue;
    }

    // Multi-char punctuators
    const three = src.slice(i, i + 3);
    if (three === "..." || three === "===" || three === "!==" || three === "**=" || three === "<<=" || three === ">>=") {
      i += 3;
      pushToken({ type: "punct", value: three, line });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (
      two === "?." || two === "=>" || two === "++" || two === "--" ||
      two === "==" || two === "!=" || two === "<=" || two === ">=" ||
      two === "&&" || two === "||" || two === "??" || two === "**" ||
      two === "+=" || two === "-=" || two === "*=" || two === "/=" ||
      two === "%=" || two === "<<" || two === ">>"
    ) {
      i += 2;
      pushToken({ type: "punct", value: two, line });
      continue;
    }

    i += 1;
    pushToken({ type: "punct", value: ch, line });
  }

  pushToken({ type: "eof", value: "", line });
  return tokens;
}

/**
 * Analyze tokenized JavaScript for undeclared identifier references and top-level
 * exported/declared globals (for multi-script `<script>` chains).
 */
function analyzeScript(source, { allowedGlobals = DEFAULT_GLOBALS } = {}) {
  const tokens = tokenizeJS(source);
  const len = tokens.length;

  const globalScope = { kind: "global", vars: new Set(), lexical: new Set() };
  const scopeStack = [globalScope];
  const exportedGlobals = new Set();
  const undeclared = [];

  function tok(idx) {
    return idx >= 0 && idx < len ? tokens[idx] : { type: "eof", value: "", line: 0 };
  }

  function isDeclared(name) {
    for (let s = scopeStack.length - 1; s >= 0; s -= 1) {
      const sc = scopeStack[s];
      if (sc.vars.has(name) || sc.lexical.has(name)) {
        return true;
      }
    }
    return allowedGlobals.has(name);
  }

  function declareVar(name) {
    if (!name || RESERVED_WORDS.has(name)) return;
    for (let s = scopeStack.length - 1; s >= 0; s -= 1) {
      if (scopeStack[s].kind === "function" || scopeStack[s].kind === "global") {
        scopeStack[s].vars.add(name);
        return;
      }
    }
    globalScope.vars.add(name);
  }

  function declareLexical(name) {
    if (!name || RESERVED_WORDS.has(name)) return;
    scopeStack[scopeStack.length - 1].lexical.add(name);
  }

  function recordRef(name, line) {
    if (!name || RESERVED_WORDS.has(name) || KEYWORDS.has(name) && name !== "let" && name !== "static" && name !== "as" && name !== "from" && name !== "of" && name !== "get" && name !== "set" && name !== "async") {
      // Allow contextual keywords (`as`, `from`, `of`, `get`, `set`, `async`, `static`, `let`) only when used as actual identifier refs;
      // actual keyword positions are skipped before calling recordRef.
      if (RESERVED_WORDS.has(name)) return;
    }
    if (!isDeclared(name)) {
      undeclared.push({ name, line });
    }
  }

  function pushScope(kind, preDeclared = []) {
    const sc = { kind, vars: new Set(preDeclared), lexical: new Set() };
    scopeStack.push(sc);
  }

  function popScope() {
    if (scopeStack.length > 1) {
      scopeStack.pop();
    }
  }

  // Parse destructuring or simple binding pattern starting at `idx`, adding declared names via `declFn`.
  // Recursively analyzes default value expressions (`= expr`) inside patterns!
  function parseBindingPattern(startIdx, declFn, stopAtSet) {
    let j = startIdx;
    const t = tok(j);
    if (t.type === "ident") {
      declFn(t.value);
      j += 1;
      if (tok(j).value === "=") {
        j = scanExpression(j + 1, stopAtSet);
      }
      return j;
    }
    if (t.value === "{") {
      j += 1;
      while (j < len && tok(j).value !== "}" && tok(j).type !== "eof") {
        if (tok(j).value === ",") {
          j += 1;
          continue;
        }
        if (tok(j).value === "...") {
          j += 1;
          j = parseBindingPattern(j, declFn, new Set([",", "}"]));
          continue;
        }
        if (tok(j).value === "[") {
          // Computed property name `[expr]: target`
          j = scanUntilMatching(j, "[", "]", true);
          if (tok(j).value === ":") {
            j = parseBindingPattern(j + 1, declFn, new Set([",", "}"]));
          }
          continue;
        }
        if (tok(j).type === "ident" || tok(j).type === "string" || tok(j).type === "number") {
          const propTok = tok(j);
          j += 1;
          if (tok(j).value === ":") {
            j = parseBindingPattern(j + 1, declFn, new Set([",", "}"]));
          } else if (propTok.type === "ident") {
            declFn(propTok.value);
            if (tok(j).value === "=") {
              j = scanExpression(j + 1, new Set([",", "}"]));
            }
          }
          continue;
        }
        j += 1;
      }
      if (tok(j).value === "}") j += 1;
      if (tok(j).value === "=") {
        j = scanExpression(j + 1, stopAtSet);
      }
      return j;
    }
    if (t.value === "[") {
      j += 1;
      while (j < len && tok(j).value !== "]" && tok(j).type !== "eof") {
        if (tok(j).value === ",") {
          j += 1;
          continue;
        }
        if (tok(j).value === "...") {
          j += 1;
        }
        j = parseBindingPattern(j, declFn, new Set([",", "]"]));
      }
      if (tok(j).value === "]") j += 1;
      if (tok(j).value === "=") {
        j = scanExpression(j + 1, stopAtSet);
      }
      return j;
    }
    return j;
  }

  // Parse parameter list `(...)`, returning `{ nextIdx, params }` while checking default expressions inside!
  function parseParamList(openParenIdx) {
    const params = [];
    pushScope("function");
    let j = openParenIdx + 1;
    while (j < len && tok(j).type !== "paren_close" && tok(j).type !== "eof") {
      if (tok(j).value === ",") {
        j += 1;
        continue;
      }
      if (tok(j).value === "...") {
        j += 1;
      }
      const next = parseBindingPattern(
        j,
        (name) => {
          params.push(name);
          declareVar(name);
        },
        new Set([",", ")"])
      );
      if (next === j) {
        j += 1;
      } else {
        j = next;
      }
    }
    if (tok(j).type === "paren_close") j += 1;
    popScope();
    return { nextIdx: j, params };
  }

  // Check if `(` starts an arrow function parameter list `( ... ) =>`
  function lookaheadArrowParams(openParenIdx) {
    let j = openParenIdx + 1;
    let pDepth = 1;
    let bDepth = 0;
    let brDepth = 0;
    while (j < len && pDepth > 0) {
      const v = tok(j).value;
      if (v === "(") pDepth += 1;
      else if (tok(j).type === "paren_close") pDepth -= 1;
      else if (v === "{") bDepth += 1;
      else if (v === "}") bDepth -= 1;
      else if (v === "[") brDepth += 1;
      else if (v === "]") brDepth -= 1;
      j += 1;
    }
    return tok(j).value === "=>" && bDepth === 0 && brDepth === 0;
  }

  // Two-pass simplicity? No, single recursive-descent statement/expression walker!
  // Let's write a clean recursive block/statement/expression analyzer that handles hoisting of
  // `function` and `var` per function/global scope accurately.

  function hoistDeclarationsInBody(bodyStartIdx, bodyEndIdx, targetVarSet) {
    // Scan only same function depth (skipping inside nested function/arrow/class bodies)
    let j = bodyStartIdx;
    let bDepth = 0;
    while (j < bodyEndIdx) {
      const t = tok(j);
      if (t.value === "{") {
        bDepth += 1;
        j += 1;
        continue;
      }
      if (t.value === "}") {
        bDepth -= 1;
        j += 1;
        continue;
      }
      if (t.type === "ident" && t.value === "function" && tok(j - 1).value !== "." && tok(j - 1).value !== "?.") {
        const prev = tok(j - 1);
        const isDecl = prev.value !== "=" && prev.value !== "(" && prev.value !== "," && prev.value !== ":" && prev.value !== "return";
        let nameIdx = j + 1;
        if (tok(nameIdx).value === "*") nameIdx += 1;
        if (isDecl && tok(nameIdx).type === "ident") {
          targetVarSet.add(tok(nameIdx).value);
        }
        // Skip function body `{...}` so inner `var`/`function` don't hoist out
        let k = nameIdx;
        while (k < bodyEndIdx && tok(k).value !== "(") k += 1;
        if (tok(k).value === "(") k = scanBalancedParen(k);
        if (tok(k).value === "{") k = scanMatchingBrace(k);
        j = k;
        continue;
      }
      if (t.type === "ident" && t.value === "var" && tok(j - 1).value !== "." && tok(j - 1).value !== "?.") {
        let k = j + 1;
        while (k < bodyEndIdx && tok(k).value !== ";" && tok(k).value !== "}" && tok(k).type !== "eof") {
          if (tok(k).type === "ident") {
            const p = tok(k + 1).value;
            // Collect bound identifiers cleanly using a dry run on pattern
            const next = parseBindingPatternDry(k, (n) => targetVarSet.add(n));
            if (next > k) {
              k = next;
              if (tok(k).value === "=") {
                k = skipExprShallow(k + 1, bodyEndIdx);
              }
              continue;
            }
          }
          k += 1;
        }
        j = k;
        continue;
      }
      j += 1;
    }
  }

  function scanBalancedParen(openIdx) {
    let j = openIdx + 1;
    let d = 1;
    while (j < len && d > 0) {
      if (tok(j).value === "(") d += 1;
      else if (tok(j).type === "paren_close") d -= 1;
      j += 1;
    }
    return j;
  }

  function scanMatchingBrace(openIdx) {
    let j = openIdx + 1;
    let d = 1;
    while (j < len && d > 0) {
      if (tok(j).value === "{") d += 1;
      else if (tok(j).value === "}") d -= 1;
      j += 1;
    }
    return j;
  }

  function scanUntilMatching(openIdx, openVal, closeVal, analyzeInside) {
    if (analyzeInside) {
      return scanExpression(openIdx + 1, new Set([closeVal])) + 1;
    }
    let j = openIdx + 1;
    let d = 1;
    while (j < len && d > 0) {
      if (tok(j).value === openVal) d += 1;
      else if (tok(j).value === closeVal) d -= 1;
      j += 1;
    }
    return j;
  }

  function parseBindingPatternDry(startIdx, onName) {
    let j = startIdx;
    const t = tok(j);
    if (t.type === "ident") {
      onName(t.value);
      return j + 1;
    }
    if (t.value === "{") {
      j += 1;
      while (j < len && tok(j).value !== "}") {
        if (tok(j).value === "," || tok(j).value === "...") { j += 1; continue; }
        if (tok(j).value === "[") { j = scanUntilMatching(j, "[", "]", false); if (tok(j).value === ":") j = parseBindingPatternDry(j + 1, onName); continue; }
        if (tok(j).type === "ident" || tok(j).type === "string" || tok(j).type === "number") {
          const prop = tok(j);
          j += 1;
          if (tok(j).value === ":") j = parseBindingPatternDry(j + 1, onName);
          else if (prop.type === "ident") onName(prop.value);
          if (tok(j).value === "=") j = skipExprShallow(j + 1, len);
          continue;
        }
        j += 1;
      }
      return tok(j).value === "}" ? j + 1 : j;
    }
    if (t.value === "[") {
      j += 1;
      while (j < len && tok(j).value !== "]") {
        if (tok(j).value === "," || tok(j).value === "...") { j += 1; continue; }
        const n = parseBindingPatternDry(j, onName);
        if (n === j) j += 1;
        else j = n;
        if (tok(j).value === "=") j = skipExprShallow(j + 1, len);
      }
      return tok(j).value === "]" ? j + 1 : j;
    }
    return startIdx;
  }

  function skipExprShallow(startIdx, maxIdx) {
    let j = startIdx;
    let p = 0;
    let b = 0;
    let br = 0;
    while (j < maxIdx) {
      const v = tok(j).value;
      if (v === "(") p += 1;
      else if (tok(j).type === "paren_close") { if (p === 0) break; p -= 1; }
      else if (v === "{") b += 1;
      else if (v === "}") { if (b === 0) break; b -= 1; }
      else if (v === "[") br += 1;
      else if (v === "]") { if (br === 0) break; br -= 1; }
      else if (p === 0 && b === 0 && br === 0 && (v === "," || v === ";")) break;
      j += 1;
    }
    return j;
  }

  // Pre-pass: record all top-level lexical/var/function/class declarations AND `window.X =` / `root.X =`
  hoistDeclarationsInBody(0, len - 1, globalScope.vars);
  for (const name of globalScope.vars) exportedGlobals.add(name);

  function collectTopLevelLexicals() {
    let j = 0;
    let depth = 0;
    while (j < len - 1) {
      const t = tok(j);
      if (t.value === "{") depth += 1;
      else if (t.value === "}") depth = Math.max(0, depth - 1);
      else if (depth === 0 && t.type === "ident" && (t.value === "const" || t.value === "let" || t.value === "class")) {
        if (t.value === "class" && tok(j + 1).type === "ident") {
          globalScope.lexical.add(tok(j + 1).value);
          exportedGlobals.add(tok(j + 1).value);
        } else if (t.value === "const" || t.value === "let") {
          let k = j + 1;
          while (k < len && tok(k).value !== ";" && tok(k).type !== "eof") {
            const next = parseBindingPatternDry(k, (n) => {
              globalScope.lexical.add(n);
              exportedGlobals.add(n);
            });
            if (next > k) {
              k = next;
              if (tok(k).value === "=") k = skipExprShallow(k + 1, len);
              if (tok(k).value === ",") { k += 1; continue; }
              break;
            }
            break;
          }
        }
      } else if (
        t.type === "ident" &&
        (t.value === "window" || t.value === "root" || t.value === "globalThis") &&
        tok(j + 1).value === "." &&
        tok(j + 2).type === "ident" &&
        tok(j + 3).value === "="
      ) {
        exportedGlobals.add(tok(j + 2).value);
      }
      j += 1;
    }
  }
  collectTopLevelLexicals();

  // Analyze block `{ ... }` from `openBraceIdx` (inclusive) to matching `}` (exclusive)
  function analyzeBlock(openBraceIdx, kind = "block", preParams = []) {
    const endBraceIdx = scanMatchingBrace(openBraceIdx);
    const hoistedVars = new Set(preParams);
    if (kind === "function") {
      hoistDeclarationsInBody(openBraceIdx + 1, endBraceIdx - 1, hoistedVars);
    }
    pushScope(kind, hoistedVars);
    let j = openBraceIdx + 1;
    while (j < endBraceIdx - 1) {
      j = analyzeStatement(j, endBraceIdx - 1);
    }
    popScope();
    return endBraceIdx;
  }

  function analyzeClassBody(openBraceIdx) {
    const endBraceIdx = scanMatchingBrace(openBraceIdx);
    let j = openBraceIdx + 1;
    while (j < endBraceIdx - 1) {
      const t = tok(j);
      if (t.value === ";" || t.type === "eof") { j += 1; continue; }
      if (t.type === "ident" && (t.value === "static" || t.value === "async" || t.value === "get" || t.value === "set") && tok(j + 1).value !== "(" && tok(j + 1).value !== "=") {
        j += 1;
        continue;
      }
      if (t.value === "*") {
        j += 1;
        continue;
      }
      if (t.value === "[") {
        // Computed method/field name
        j = scanExpression(j + 1, new Set(["]"])) + 1;
      } else if (t.type === "ident" || t.type === "string" || t.type === "number" || t.value === "#") {
        if (t.value === "#") j += 1;
        j += 1;
      } else {
        j += 1;
        continue;
      }
      if (tok(j).value === "(") {
        const { nextIdx, params } = parseParamList(j);
        j = nextIdx;
        if (tok(j).value === "{") {
          j = analyzeBlock(j, "function", params);
        }
      } else if (tok(j).value === "=") {
        j = scanExpression(j + 1, new Set([";", "}"]));
      }
    }
    return endBraceIdx;
  }

  function analyzeFunctionLike(startAfterKeywordIdx, isDecl) {
    let j = startAfterKeywordIdx;
    if (tok(j).value === "*") j += 1;
    let fnName = null;
    if (tok(j).type === "ident") {
      fnName = tok(j).value;
      if (isDecl) declareVar(fnName);
      j += 1;
    }
    if (tok(j).value !== "(") return j;
    const { nextIdx, params } = parseParamList(j);
    j = nextIdx;
    if (!isDecl && fnName) params.push(fnName);
    if (tok(j).value === "{") {
      j = analyzeBlock(j, "function", params);
    }
    return j;
  }

  function analyzeStatement(startIdx, maxIdx) {
    let j = startIdx;
    const t = tok(j);
    if (t.type === "eof" || j >= maxIdx) return maxIdx;
    if (t.value === ";") return j + 1;

    // Labeled statement: `ident :`
    if (t.type === "ident" && !RESERVED_WORDS.has(t.value) && tok(j + 1).value === ":") {
      return j + 2;
    }

    // Block `{ ... }`
    if (t.value === "{") {
      return analyzeBlock(j, "block");
    }

    // Function declaration
    if (t.type === "ident" && t.value === "function") {
      return analyzeFunctionLike(j + 1, true);
    }

    // Async function declaration
    if (t.type === "ident" && t.value === "async" && tok(j + 1).type === "ident" && tok(j + 1).value === "function") {
      return analyzeFunctionLike(j + 2, true);
    }

    // Class declaration
    if (t.type === "ident" && t.value === "class") {
      let k = j + 1;
      if (tok(k).type === "ident") {
        declareLexical(tok(k).value);
        k += 1;
      }
      if (tok(k).type === "ident" && tok(k).value === "extends") {
        k = scanExpression(k + 1, new Set(["{"]));
      }
      if (tok(k).value === "{") {
        return analyzeClassBody(k);
      }
      return k;
    }

    // Variable declarations (`const`, `let`, `var`)
    if (
      t.type === "ident" &&
      (t.value === "const" || t.value === "var" || (t.value === "let" && isLetDeclarationStart(j)))
    ) {
      const isVar = t.value === "var";
      const declFn = isVar ? declareVar : declareLexical;
      let k = j + 1;
      while (k < maxIdx && tok(k).value !== ";" && tok(k).type !== "eof") {
        const next = parseBindingPattern(k, declFn, new Set([",", ";", ")"]));
        if (next === k) break;
        k = next;
        if (tok(k).value === ",") {
          k += 1;
          continue;
        }
        break;
      }
      if (tok(k).value === ";") k += 1;
      return k;
    }

    // `for ( ... ) stmt` (creates block scope so `for (let/const x ...)` stays scoped)
    if (t.type === "ident" && t.value === "for") {
      let k = j + 1;
      if (tok(k).type === "ident" && tok(k).value === "await") k += 1;
      if (tok(k).value === "(") {
        pushScope("block");
        const parenEnd = scanBalancedParen(k);
        let p = k + 1;
        while (p < parenEnd - 1) {
          p = analyzeForHeaderPart(p, parenEnd - 1);
        }
        let bodyEnd = analyzeStatement(parenEnd, maxIdx);
        popScope();
        return bodyEnd;
      }
    }

    // `catch (err) { ... }` or `catch { ... }`
    if (t.type === "ident" && t.value === "catch") {
      let k = j + 1;
      pushScope("block");
      if (tok(k).value === "(") {
        const parenEnd = scanBalancedParen(k);
        parseBindingPattern(k + 1, declareLexical, new Set([")"]));
        k = parenEnd;
      }
      if (tok(k).value === "{") {
        k = analyzeBlock(k, "block");
      }
      popScope();
      return k;
    }

    // `break label` / `continue label`
    if (t.type === "ident" && (t.value === "break" || t.value === "continue")) {
      let k = j + 1;
      if (tok(k).type === "ident" && tok(k).line === t.line && !RESERVED_WORDS.has(tok(k).value)) {
        k += 1;
      }
      if (tok(k).value === ";") k += 1;
      return k;
    }

    // `if (...) stmt [else stmt]` / `while (...) stmt` / `switch (...) { ... }` / `do stmt while (...);` / `try` / `finally`
    if (t.type === "ident" && ["if", "while", "switch", "with"].includes(t.value)) {
      let k = j + 1;
      if (tok(k).value === "(") {
        const endP = scanExpression(k + 1, new Set([")"])) + 1;
        k = endP;
      }
      if (tok(k).value === "{") {
        return analyzeBlock(k, "block");
      }
      return analyzeStatement(k, maxIdx);
    }

    if (t.type === "ident" && (t.value === "else" || t.value === "try" || t.value === "finally" || t.value === "do")) {
      return analyzeStatement(j + 1, maxIdx);
    }

    if (t.type === "ident" && (t.value === "case" || t.value === "default")) {
      let k = j + 1;
      if (t.value === "case") {
        k = scanExpression(k, new Set([":"]));
      }
      if (tok(k).value === ":") k += 1;
      return k;
    }

    if (t.type === "ident" && (t.value === "return" || t.value === "throw")) {
      let k = j + 1;
      if (tok(k).line === t.line && tok(k).value !== ";" && tok(k).value !== "}") {
        k = scanExpression(k, new Set([";", "}"]));
      }
      if (tok(k).value === ";") k += 1;
      return k;
    }

    // Expression statement
    const afterExpr = scanExpression(j, new Set([";", "}"]));
    if (tok(afterExpr).value === ";") return afterExpr + 1;
    return afterExpr === j ? j + 1 : afterExpr;
  }

  function isLetDeclarationStart(letIdx) {
    const next = tok(letIdx + 1);
    return (next.type === "ident" && !RESERVED_WORDS.has(next.value)) || next.value === "{" || next.value === "[";
  }

  function analyzeForHeaderPart(startIdx, maxIdx) {
    const t = tok(startIdx);
    if (t.value === ";") return startIdx + 1;
    if (t.type === "ident" && (t.value === "const" || t.value === "var" || (t.value === "let" && isLetDeclarationStart(startIdx)))) {
      const declFn = t.value === "var" ? declareVar : declareLexical;
      let k = startIdx + 1;
      while (k < maxIdx && tok(k).value !== ";") {
        const next = parseBindingPattern(k, declFn, new Set([",", ";", "of", "in", ")"]));
        if (next === k) break;
        k = next;
        if (tok(k).type === "ident" && (tok(k).value === "of" || tok(k).value === "in")) {
          k = scanExpression(k + 1, new Set([";", ")"]));
          break;
        }
        if (tok(k).value === ",") { k += 1; continue; }
        break;
      }
      if (tok(k).value === ";") k += 1;
      return k;
    }
    const endIdx = scanExpression(startIdx, new Set([";", ")"]));
    return tok(endIdx).value === ";" ? endIdx + 1 : endIdx;
  }

  function scanObjectLiteral(openBraceIdx) {
    const endBraceIdx = scanMatchingBrace(openBraceIdx);
    let j = openBraceIdx + 1;
    while (j < endBraceIdx - 1) {
      const t = tok(j);
      if (t.value === ",") { j += 1; continue; }
      if (t.value === "...") {
        j = scanExpression(j + 1, new Set([",", "}"]));
        continue;
      }
      if ((t.type === "ident" && (t.value === "get" || t.value === "set" || t.value === "async")) && tok(j + 1).value !== ":" && tok(j + 1).value !== "," && tok(j + 1).value !== "(") {
        j += 1;
        continue;
      }
      if (t.value === "*") {
        j += 1;
        continue;
      }
      if (t.value === "[") {
        // Computed property key: `[expr]: value` or `[expr]() {}`
        j = scanExpression(j + 1, new Set(["]"])) + 1;
        if (tok(j).value === "(") {
          const { nextIdx, params } = parseParamList(j);
          j = nextIdx;
          if (tok(j).value === "{") j = analyzeBlock(j, "function", params);
        } else if (tok(j).value === ":") {
          j = scanExpression(j + 1, new Set([",", "}"]));
        }
        continue;
      }
      if (t.type === "ident" || t.type === "string" || t.type === "number") {
        const keyTok = t;
        j += 1;
        if (tok(j).value === "(") {
          // Object method shorthand `{ foo(a) { ... } }`
          const { nextIdx, params } = parseParamList(j);
          j = nextIdx;
          if (tok(j).value === "{") j = analyzeBlock(j, "function", params);
        } else if (tok(j).value === ":") {
          j = scanExpression(j + 1, new Set([",", "}"]));
        } else if (keyTok.type === "ident") {
          // Shorthand property `{ foo }` -> `foo` IS a variable reference!
          recordRef(keyTok.value, keyTok.line);
          if (tok(j).value === "=") {
            j = scanExpression(j + 1, new Set([",", "}"]));
          }
        }
        continue;
      }
      j += 1;
    }
    return endBraceIdx;
  }

  function scanExpression(startIdx, stopValues) {
    let j = startIdx;
    let parenDepth = 0;
    let bracketDepth = 0;
    let expectExprOperand = true;

    while (j < len) {
      const t = tok(j);
      if (t.type === "eof") break;
      if (parenDepth === 0 && bracketDepth === 0 && stopValues.has(t.value)) {
        break;
      }
      // ASI across newlines when statement stops at `}`
      if (t.value === "}" && parenDepth === 0 && bracketDepth === 0) break;

      if (t.value === "(") {
        if (expectExprOperand && lookaheadArrowParams(j)) {
          const { nextIdx, params } = parseParamList(j);
          j = nextIdx + 1; // skip `=>`
          if (tok(j).value === "{") {
            j = analyzeBlock(j, "function", params);
          } else {
            pushScope("function", params);
            j = scanExpression(j, stopValues);
            popScope();
          }
          expectExprOperand = false;
          continue;
        }
        parenDepth += 1;
        j += 1;
        expectExprOperand = true;
        continue;
      }
      if (t.type === "paren_close") {
        if (parenDepth === 0) break;
        parenDepth -= 1;
        j += 1;
        expectExprOperand = false;
        continue;
      }
      if (t.value === "[") {
        bracketDepth += 1;
        j += 1;
        expectExprOperand = true;
        continue;
      }
      if (t.value === "]") {
        if (bracketDepth === 0) break;
        bracketDepth -= 1;
        j += 1;
        expectExprOperand = false;
        continue;
      }
      if (t.value === "{") {
        j = scanObjectLiteral(j);
        expectExprOperand = false;
        continue;
      }
      if (t.type === "template_expr_start") {
        j = scanExpression(j + 1, new Set(["}`"]));
        if (tok(j).type === "template_expr_end") j += 1;
        expectExprOperand = false;
        continue;
      }
      if (t.type === "template_expr_end") {
        break;
      }

      // Property access `.prop` / `?.prop` -> prop name is never a variable reference
      if ((t.value === "." || t.value === "?.") && tok(j + 1).type === "ident") {
        j += 2;
        expectExprOperand = false;
        continue;
      }

      // `typeof ident` never throws ReferenceError in JS
      if (t.type === "ident" && t.value === "typeof") {
        if (tok(j + 1).type === "ident" && !RESERVED_WORDS.has(tok(j + 1).value) && tok(j + 2).value !== ".") {
          j += 2;
          expectExprOperand = false;
          continue;
        }
        j += 1;
        expectExprOperand = true;
        continue;
      }

      // Function expression `[async] function [name](...) { ... }`
      if (t.type === "ident" && t.value === "function") {
        j = analyzeFunctionLike(j + 1, false);
        expectExprOperand = false;
        continue;
      }
      if (t.type === "ident" && t.value === "async" && tok(j + 1).type === "ident" && tok(j + 1).value === "function") {
        j = analyzeFunctionLike(j + 2, false);
        expectExprOperand = false;
        continue;
      }
      if (t.type === "ident" && t.value === "async" && tok(j + 1).value === "(" && lookaheadArrowParams(j + 1)) {
        const { nextIdx, params } = parseParamList(j + 1);
        j = nextIdx + 1;
        if (tok(j).value === "{") {
          j = analyzeBlock(j, "function", params);
        } else {
          pushScope("function", params);
          j = scanExpression(j, stopValues);
          popScope();
        }
        expectExprOperand = false;
        continue;
      }

      // Single-param arrow function: `[async] ident => ...`
      if (t.type === "ident" && t.value === "async" && tok(j + 1).type === "ident" && tok(j + 2).value === "=>") {
        const param = tok(j + 1).value;
        j += 3;
        if (tok(j).value === "{") {
          j = analyzeBlock(j, "function", [param]);
        } else {
          pushScope("function", [param]);
          j = scanExpression(j, stopValues);
          popScope();
        }
        expectExprOperand = false;
        continue;
      }
      if (t.type === "ident" && !RESERVED_WORDS.has(t.value) && tok(j + 1).value === "=>") {
        const param = t.value;
        j += 2;
        if (tok(j).value === "{") {
          j = analyzeBlock(j, "function", [param]);
        } else {
          pushScope("function", [param]);
          j = scanExpression(j, stopValues);
          popScope();
        }
        expectExprOperand = false;
        continue;
      }

      // Class expression
      if (t.type === "ident" && t.value === "class") {
        let k = j + 1;
        let clsName = null;
        if (tok(k).type === "ident" && tok(k).value !== "extends") {
          clsName = tok(k).value;
          k += 1;
        }
        if (tok(k).type === "ident" && tok(k).value === "extends") {
          k = scanExpression(k + 1, new Set(["{"]));
        }
        if (tok(k).value === "{") {
          pushScope("block", clsName ? [clsName] : []);
          j = analyzeClassBody(k);
          popScope();
        } else {
          j = k;
        }
        expectExprOperand = false;
        continue;
      }

      if (t.type === "ident") {
        if (!RESERVED_WORDS.has(t.value) && !["as", "from", "of", "get", "set", "async", "let", "static"].includes(t.value)) {
          recordRef(t.value, t.line);
        } else if (t.value === "let" && !isLetDeclarationStart(j)) {
          // non-declaration identifier `let`
        } else if (["async", "get", "set", "from", "of", "as"].includes(t.value)) {
          // contextual keywords rarely appear as standalone undeclared refs, ignore only when used contextually
          const nextV = tok(j + 1).value;
          if (!["function", "(", "=>"].includes(nextV) && tok(j - 1).value !== "import" && tok(j - 1).value !== "export") {
            // If genuinely declared locally (e.g., variable named `from`), it passes anyway; if not and used as expression value, flag it:
            if (expectExprOperand && !["from", "of", "as"].includes(t.value)) {
              recordRef(t.value, t.line);
            }
          }
        }
        j += 1;
        expectExprOperand = false;
        continue;
      }

      if (t.type === "number" || t.type === "string" || t.type === "regex") {
        j += 1;
        expectExprOperand = false;
        continue;
      }

      // Punctuators
      j += 1;
      expectExprOperand = t.value !== "++" && t.value !== "--";
    }
    return j;
  }

  let cursor = 0;
  while (cursor < len - 1) {
    cursor = analyzeStatement(cursor, len - 1);
  }

  return { undeclared, exportedGlobals };
}

/**
 * Extract `<script src="...">` script file paths in DOM execution order from index.html.
 * @param {string} htmlPath
 * @returns {string[]}
 */
function parseScriptTagsFromHtml(htmlPath) {
  const html = fs.readFileSync(htmlPath, "utf8");
  const scripts = [];
  const regex = /<script\s+[^>]*src=["']([^"']+)["'][^>]*>/gi;
  let match;
  while ((match = regex.exec(html)) !== null) {
    const resolved = path.resolve(path.dirname(htmlPath), match[1]);
    scripts.push(resolved);
  }
  return scripts;
}

/**
 * Check all renderer scripts (`index.html` script chain + `floating.js`) for undeclared globals.
 * @param {string} rootDir
 */
function checkRendererGlobals(rootDir = path.resolve(__dirname, "..")) {
  const errors = [];
  const checkedFiles = [];

  const mainHtml = path.join(rootDir, "src", "renderer", "index.html");
  const scriptPaths = parseScriptTagsFromHtml(mainHtml);

  const accumulatedGlobals = new Set(DEFAULT_GLOBALS);
  for (const scriptPath of scriptPaths) {
    const source = fs.readFileSync(scriptPath, "utf8");
    const relPath = path.relative(rootDir, scriptPath).replace(/\\/g, "/");
    checkedFiles.push(relPath);
    const { undeclared, exportedGlobals } = analyzeScript(source, {
      allowedGlobals: accumulatedGlobals
    });
    for (const err of undeclared) {
      errors.push({ file: relPath, line: err.line, name: err.name });
    }
    for (const sym of exportedGlobals) {
      accumulatedGlobals.add(sym);
    }
  }

  const floatingPath = path.join(rootDir, "src", "renderer", "floating.js");
  if (fs.existsSync(floatingPath)) {
    const source = fs.readFileSync(floatingPath, "utf8");
    const relPath = path.relative(rootDir, floatingPath).replace(/\\/g, "/");
    checkedFiles.push(relPath);
    const { undeclared } = analyzeScript(source, { allowedGlobals: DEFAULT_GLOBALS });
    for (const err of undeclared) {
      errors.push({ file: relPath, line: err.line, name: err.name });
    }
  }

  return { checkedFiles, errors };
}

if (require.main === module) {
  const rootDir = path.resolve(__dirname, "..");
  const { checkedFiles, errors } = checkRendererGlobals(rootDir);
  if (errors.length > 0) {
    for (const err of errors) {
      console.error(`${err.file}:${err.line} - Undeclared identifier: ${err.name}`);
    }
    process.exit(1);
  }
  console.log(`[check-renderer-globals] OK (${checkedFiles.length} renderer scripts verified, 0 undeclared references)`);
}

module.exports = {
  tokenizeJS,
  analyzeScript,
  checkRendererGlobals,
  DEFAULT_GLOBALS
};
