"use strict";

// src/, scripts/ 하위 모든 .js를 `node --check`로 검사한다. (새 모듈 자동 포함)
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const TARGET_DIRS = ["src", "scripts", "test"];

function collect(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== "__pycache__") collect(full, out);
    } else if (entry.name.endsWith(".js")) {
      out.push(full);
    }
  }
  return out;
}

const files = TARGET_DIRS.flatMap((d) => collect(path.join(ROOT, d), []));
let failed = 0;
for (const file of files) {
  const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (result.status !== 0) {
    failed += 1;
    console.error(`[syntax] ${path.relative(ROOT, file)}\n${result.stderr}`);
  }
}
console.log(`[syntax] ${files.length} files checked, ${failed} failed`);
process.exit(failed ? 1 : 0);
