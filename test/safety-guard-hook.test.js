"use strict";

const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  evaluateHookPayload,
  evaluateCommand,
  evaluateFilePath
} = require("../.agents/hooks/safety-guard");

const HOOK_SCRIPT = path.resolve(__dirname, "..", ".agents", "hooks", "safety-guard.js");
const WORKSPACE = path.resolve(__dirname, "..");

test("allows normal git, npm, and quoted commit messages", () => {
  const allowedCommands = [
    "git status",
    "git push -u origin develop",
    "git push origin feature/main-fix",
    'git commit -m "block git push --force, git reset --hard, main, .env"',
    "git reset --soft HEAD~1",
    "git tag",
    "git tag -l",
    "git tag -d v1.3.0",
    "git add .env.example",
    "npm run check",
    "npm test"
  ];

  for (const cmd of allowedCommands) {
    assert.deepEqual(evaluateCommand(cmd), { decision: "allow" }, `Expected allow for: ${cmd}`);
  }
});

test("denies prohibited git commands including chained segments and global flags", () => {
  const deniedCommands = [
    "git push origin main",
    "git push origin HEAD:main",
    "git push origin develop:refs/heads/main",
    "git push --force origin develop",
    "git push -f origin develop",
    "git push --force-with-lease origin develop",
    "git push -fu origin develop",
    "git push origin +HEAD:develop",
    "git -C repo reset --hard HEAD~1",
    "git tag v1.3.1",
    'git tag -a v1.4.0 -m "release"',
    "git add .env",
    "git add config/.env.local",
    "npm test; git push origin main"
  ];

  for (const cmd of deniedCommands) {
    const result = evaluateCommand(cmd);
    assert.equal(result.decision, "deny", `Expected deny for: ${cmd}`);
    assert.ok(result.reason && result.reason.length > 0);
  }
});

test("guards .env* and workspace artifact directories while allowing safe paths", () => {
  const deniedPaths = [
    path.join(WORKSPACE, ".env"),
    path.join(WORKSPACE, ".env.local"),
    path.join(WORKSPACE, "dist", "AutoLyricsPlayer Setup.exe"),
    path.join(WORKSPACE, "bin", "win32", "transcribe.exe"),
    path.join(WORKSPACE, "node_modules", "pkg", "index.js"),
    path.join(WORKSPACE, "lyrics-cache", "track.json")
  ];

  for (const p of deniedPaths) {
    const result = evaluateFilePath(p, [WORKSPACE]);
    assert.equal(result.decision, "deny", `Expected deny for path: ${p}`);
  }

  const allowedPaths = [
    path.join(WORKSPACE, ".env.example"),
    path.join(WORKSPACE, "src", "main", "main.js"),
    path.join(path.dirname(WORKSPACE), "outside-artifacts", "dist", "report.md")
  ];

  for (const p of allowedPaths) {
    assert.deepEqual(evaluateFilePath(p, [WORKSPACE]), { decision: "allow" }, `Expected allow for path: ${p}`);
  }
});

test("evaluateHookPayload handles edit_file and CLI subprocess enforces strict JSON + fail-open", () => {
  assert.equal(
    evaluateHookPayload({
      toolCall: { name: "edit_file", args: { Path: path.join(WORKSPACE, ".env") } },
      workspacePaths: [WORKSPACE]
    }).decision,
    "deny"
  );

  // CLI: deny case
  const denyProc = spawnSync(process.execPath, [HOOK_SCRIPT], {
    input: JSON.stringify({
      toolCall: { name: "run_command", args: { CommandLine: "git push origin main" } },
      workspacePaths: [WORKSPACE]
    }),
    encoding: "utf8"
  });
  assert.equal(denyProc.status, 0);
  const denyJson = JSON.parse(denyProc.stdout);
  assert.deepEqual(Object.keys(denyJson).sort(), ["decision", "reason"]);
  assert.equal(denyJson.decision, "deny");

  // CLI: allow case
  const allowProc = spawnSync(process.execPath, [HOOK_SCRIPT], {
    input: JSON.stringify({
      toolCall: { name: "run_command", args: { CommandLine: "git status" } },
      workspacePaths: [WORKSPACE]
    }),
    encoding: "utf8"
  });
  assert.equal(allowProc.status, 0);
  assert.deepEqual(JSON.parse(allowProc.stdout), { decision: "allow" });

  // CLI: malformed JSON fails open
  const badProc = spawnSync(process.execPath, [HOOK_SCRIPT], {
    input: "{not valid json",
    encoding: "utf8"
  });
  assert.equal(badProc.status, 0);
  assert.deepEqual(JSON.parse(badProc.stdout), { decision: "allow" });
});
