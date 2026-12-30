"use strict";

const path = require("node:path");

const FORBIDDEN_ARTIFACT_DIRS = new Set([
  "dist",
  "bin",
  "build",
  "node_modules",
  "lyrics-cache",
  "__pycache__"
]);

const ENV_FILE_RE = /^\.env(\..+)?$/i;
const ENV_SAFE_RE = /^\.env\.(example|sample)$/i;
const VERSION_TAG_RE = /^v\d/i;

const GIT_GLOBAL_VALUE_FLAGS = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--super-prefix",
  "--config-env"
]);

const PUSH_VALUE_FLAGS = new Set([
  "-o",
  "--push-option",
  "--repo",
  "--receive-pack",
  "--exec"
]);

const TAG_NON_CREATE_FLAGS = new Set([
  "-l",
  "--list",
  "-d",
  "--delete",
  "-v",
  "--verify",
  "-n",
  "--contains",
  "--no-contains",
  "--merged",
  "--no-merged",
  "--points-at",
  "--sort",
  "--format"
]);

const TAG_VALUE_FLAGS = new Set([
  "-m",
  "-F",
  "-u",
  "--message",
  "--file",
  "--local-user"
]);

/**
 * Split a shell command line into segments on `;`, `&&`, `||`, `|`, and newlines
 * while ignoring separators inside single or double quotes.
 */
function splitShellSegments(commandLine) {
  const input = String(commandLine || "");
  const segments = [];
  let current = "";
  let quote = null;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const next = input[i + 1];

    if (quote) {
      current += ch;
      if (ch === "\\" && quote === '"' && i + 1 < input.length) {
        current += next;
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }

    if (ch === ";" || ch === "\n" || ch === "\r") {
      if (current.trim()) segments.push(current.trim());
      current = "";
      continue;
    }

    if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
      if (current.trim()) segments.push(current.trim());
      current = "";
      i += 1;
      continue;
    }

    if (ch === "|") {
      if (current.trim()) segments.push(current.trim());
      current = "";
      continue;
    }

    current += ch;
  }

  if (current.trim()) segments.push(current.trim());
  return segments;
}

/**
 * Tokenize a single shell command segment, stripping surrounding quotes
 * without destroying backslashes in Windows paths outside double-quote escapes.
 */
function tokenizeSegment(segment) {
  const input = String(segment || "");
  const tokens = [];
  let token = "";
  let hasToken = false;
  let quote = null;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const next = input[i + 1];

    if (quote) {
      if (ch === "\\" && quote === '"' && (next === '"' || next === "\\" || next === "$")) {
        token += next;
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
        continue;
      }
      token += ch;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(token);
        token = "";
        hasToken = false;
      }
      continue;
    }

    token += ch;
    hasToken = true;
  }

  if (hasToken) tokens.push(token);
  return tokens;
}

function getBasename(rawPath) {
  const normalized = String(rawPath || "").replace(/[\\/]+$/, "");
  if (!normalized) return "";
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] || "";
}

function isProtectedEnvFile(rawPath) {
  const base = getBasename(rawPath);
  return ENV_FILE_RE.test(base) && !ENV_SAFE_RE.test(base);
}

function parseGitSubcommand(tokens) {
  if (tokens.length === 0) return null;
  const cmd = getBasename(tokens[0]).toLowerCase();
  if (cmd !== "git" && cmd !== "git.exe") return null;

  let i = 1;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (GIT_GLOBAL_VALUE_FLAGS.has(tok)) {
      i += 2;
      continue;
    }
    if (tok.startsWith("--git-dir=") || tok.startsWith("--work-tree=") || tok.startsWith("--namespace=")) {
      i += 1;
      continue;
    }
    if (tok === "--no-pager" || tok === "--paginate" || tok === "-p" || tok === "-P" || tok === "--bare") {
      i += 1;
      continue;
    }
    if (tok.startsWith("-")) {
      i += 1;
      continue;
    }
    return { sub: tok.toLowerCase(), rest: tokens.slice(i + 1) };
  }
  return null;
}

function checkGitPush(rest) {
  const positionals = [];
  let skipNext = false;
  let endOfFlags = false;

  for (const tok of rest) {
    if (skipNext) {
      skipNext = false;
      continue;
    }
    if (!endOfFlags && tok === "--") {
      endOfFlags = true;
      continue;
    }
    if (!endOfFlags && tok.startsWith("-")) {
      if (
        tok === "--force" ||
        tok === "-f" ||
        tok === "--force-with-lease" ||
        tok.startsWith("--force-with-lease=") ||
        tok === "--force-if-includes"
      ) {
        return {
          decision: "deny",
          reason: "Blocked force push (AGENTS.md prohibits --force/-f pushes on shared branches)."
        };
      }
      // Combined short flags like -fu, -uf, -fuv
      if (!tok.startsWith("--") && /^-[a-zA-Z]*f[a-zA-Z]*$/.test(tok)) {
        return {
          decision: "deny",
          reason: `Blocked force push flag "${tok}" (AGENTS.md prohibits force pushes).`
        };
      }
      if (PUSH_VALUE_FLAGS.has(tok)) {
        skipNext = true;
      }
      continue;
    }
    positionals.push(tok);
  }

  // First positional is usually remote; refspecs follow (or check all positionals for safety).
  for (let i = 0; i < positionals.length; i += 1) {
    const ref = positionals[i];
    if (ref.startsWith("+")) {
      return {
        decision: "deny",
        reason: `Blocked forced refspec "${ref}" (AGENTS.md prohibits force pushes).`
      };
    }
    if (i >= 1) {
      const target = ref.includes(":") ? ref.slice(ref.indexOf(":") + 1) : ref;
      if (target === "main" || target === "refs/heads/main") {
        return {
          decision: "deny",
          reason: "Blocked direct push to main (commit to develop and open a PR instead)."
        };
      }
    }
  }

  return null;
}

function checkGitReset(rest) {
  for (const tok of rest) {
    if (tok === "--") break;
    if (tok === "--hard") {
      return {
        decision: "deny",
        reason: "Blocked `git reset --hard` (destructive reset is prohibited by AGENTS.md)."
      };
    }
  }
  return null;
}

function checkGitTag(rest) {
  if (rest.length === 0) return null;

  const positionals = [];
  let skipNext = false;
  let endOfFlags = false;

  for (const tok of rest) {
    if (skipNext) {
      skipNext = false;
      continue;
    }
    if (!endOfFlags && tok === "--") {
      endOfFlags = true;
      continue;
    }
    if (!endOfFlags && tok.startsWith("-")) {
      const flagName = tok.includes("=") ? tok.slice(0, tok.indexOf("=")) : tok;
      if (TAG_NON_CREATE_FLAGS.has(flagName)) {
        return null;
      }
      if (TAG_VALUE_FLAGS.has(tok)) {
        skipNext = true;
      }
      continue;
    }
    positionals.push(tok);
  }

  if (positionals.length > 0 && VERSION_TAG_RE.test(positionals[0])) {
    return {
      decision: "deny",
      reason: `Blocked manual version tag creation "${positionals[0]}" (release.yml creates v* tags on merge to main).`
    };
  }
  return null;
}

function checkGitAdd(rest) {
  let endOfFlags = false;
  for (const tok of rest) {
    if (!endOfFlags && tok === "--") {
      endOfFlags = true;
      continue;
    }
    if (!endOfFlags && tok.startsWith("-")) {
      continue;
    }
    if (isProtectedEnvFile(tok)) {
      return {
        decision: "deny",
        reason: `Blocked staging protected env file "${tok}" (never commit .env* files).`
      };
    }
  }
  return null;
}

function evaluateCommand(commandLine) {
  const segments = splitShellSegments(commandLine);
  for (const seg of segments) {
    const tokens = tokenizeSegment(seg);
    const parsed = parseGitSubcommand(tokens);
    if (!parsed) continue;

    let result = null;
    if (parsed.sub === "push") result = checkGitPush(parsed.rest);
    else if (parsed.sub === "reset") result = checkGitReset(parsed.rest);
    else if (parsed.sub === "tag") result = checkGitTag(parsed.rest);
    else if (parsed.sub === "add") result = checkGitAdd(parsed.rest);

    if (result) return result;
  }
  return { decision: "allow" };
}

function evaluateFilePath(filePath, workspacePaths = []) {
  const raw = String(filePath || "").trim();
  if (!raw) return { decision: "allow" };

  if (isProtectedEnvFile(raw)) {
    return {
      decision: "deny",
      reason: `Blocked modifying protected env file "${getBasename(raw)}" (.env* files are prohibited).`
    };
  }

  const absTarget = path.resolve(raw);
  const workspaces = Array.isArray(workspacePaths) ? workspacePaths : [];
  for (const ws of workspaces) {
    if (!ws || typeof ws !== "string") continue;
    const absWs = path.resolve(ws);
    const rel = path.relative(absWs, absTarget);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) continue;

    const firstSegment = rel.split(/[\\/]/)[0].toLowerCase();
    if (FORBIDDEN_ARTIFACT_DIRS.has(firstSegment)) {
      return {
        decision: "deny",
        reason: `Blocked modifying protected artifact/dependency directory "${firstSegment}/".`
      };
    }
  }

  return { decision: "allow" };
}

function evaluateHookPayload(payload) {
  if (!payload || typeof payload !== "object") {
    return { decision: "allow" };
  }
  const toolCall = payload.toolCall || {};
  const toolName = String(toolCall.name || "").toLowerCase();
  const args = toolCall.args && typeof toolCall.args === "object" ? toolCall.args : {};

  if (toolName === "run_command") {
    return evaluateCommand(args.CommandLine || args.command || "");
  }

  if (
    toolName === "write_file" ||
    toolName === "edit_file" ||
    toolName === "write_to_file" ||
    toolName === "replace_file_content" ||
    toolName === "multi_replace_file_content"
  ) {
    const filePath = args.Path || args.TargetFile || args.path || "";
    return evaluateFilePath(filePath, payload.workspacePaths || []);
  }

  return { decision: "allow" };
}

function main() {
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    raw += chunk;
  });
  process.stdin.on("end", () => {
    try {
      const payload = raw.trim() ? JSON.parse(raw) : {};
      const decision = evaluateHookPayload(payload);
      process.stdout.write(JSON.stringify(decision));
    } catch (err) {
      process.stderr.write(`[safety-guard] fail-open: ${err && err.message ? err.message : String(err)}\n`);
      process.stdout.write(JSON.stringify({ decision: "allow" }));
    }
    process.exit(0);
  });
}

if (require.main === module) {
  main();
}

module.exports = {
  evaluateHookPayload,
  evaluateCommand,
  evaluateFilePath,
  splitShellSegments,
  tokenizeSegment
};
