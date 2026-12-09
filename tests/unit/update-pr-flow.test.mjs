// bin/update-pr-flow: pr-flow from the marketplace's origin/main into Claude Code's plugin cache.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../bin/update-pr-flow");
const KEY = "pr-flow@mm-plugin-marketplace";
let t;

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

// A marketplace: origin (bare) with pr-flow at `version` on main; the clone sits on another branch, as the owner's does.
function marketplace(version) {
  const work = path.join(t, "src");
  fs.mkdirSync(work, { recursive: true });
  git(work, "init", "-q", "-b", "main");
  write(path.join(work, "plugins/pr-flow/.claude-plugin/plugin.json"), JSON.stringify({ name: "pr-flow", version, hooks: "./generated/claude/hooks/hooks.json" }));
  write(path.join(work, "plugins/pr-flow/generated/claude/hooks/hooks.json"), JSON.stringify({ hooks: { PreToolUse: [
    { matcher: "Bash", hooks: [{ type: "command", command: "node \"${CLAUDE_PLUGIN_ROOT}/scripts/guard.mjs\"" }] }] } }));
  write(path.join(work, "plugins/pr-flow/scripts/pr-flow.mjs"), "console.log('pr-flow')\n");
  write(path.join(work, "plugins/other/x.txt"), "not ours\n");
  git(work, "add", "-A"); git(work, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "v");
  git(t, "clone", "-q", "--bare", work, "origin.git");
  git(t, "clone", "-q", "origin.git", "mk");
  git(path.join(t, "mk"), "checkout", "-q", "-b", "stale-feature");
  return path.join(t, "mk");
}

function run(...args) {
  const env = { ...process.env, HOME: t, PR_FLOW_MARKETPLACE: path.join(t, "mk") };
  delete env.CLAUDE_CONFIG_DIR;
  try {
    return { code: 0, out: execFileSync("node", [SCRIPT, ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) };
  } catch (e) { return { code: e.status, out: `${e.stdout}${e.stderr}` }; }
}

const claude = () => path.join(t, ".claude");
const installed = () => path.join(claude(), "plugins/installed_plugins.json");
const settings = () => path.join(claude(), "settings.json");

beforeEach(() => {
  t = fs.mkdtempSync(path.join(os.tmpdir(), "update-pr-flow-"));
  marketplace("0.67.2");
  write(installed(), JSON.stringify({ version: 2, plugins: {
    [KEY]: [{ scope: "user", installPath: path.join(claude(), "plugins/cache/mm-plugin-marketplace/pr-flow/0.24.0"), version: "0.24.0", installedAt: "2026-11-05T16:41:08.651Z", lastUpdated: "2026-11-06T18:43:15.154Z", gitCommitSha: "d0694bf" }],
    "other@mm-plugin-marketplace": [{ scope: "user", version: "1.0.0", installPath: "/x" }] } }, null, 2));
  write(settings(), JSON.stringify({ model: "opus", enabledPlugins: { [KEY]: false, "other@mm-plugin-marketplace": true } }, null, 2));
  fs.chmodSync(settings(), 0o600);
});

test("copies pr-flow from origin/main into the plugin cache, and only pr-flow", () => {
  const r = run();
  assert.equal(r.code, 0, r.out);
  const dir = path.join(claude(), "plugins/cache/mm-plugin-marketplace/pr-flow/0.67.2");
  assert.ok(fs.existsSync(path.join(dir, "scripts/pr-flow.mjs")));
  assert.ok(!fs.existsSync(path.join(dir, "x.txt")) && !fs.existsSync(path.join(dir, "plugins")));
  assert.match(r.out, /0\.24\.0 → 0\.67\.2/);
});

test("registers it as Claude Code would, keeping installedAt and every other plugin", () => {
  run();
  const d = readJson(installed());
  const [e] = d.plugins[KEY];
  assert.equal(e.version, "0.67.2");
  assert.equal(e.installPath, path.join(claude(), "plugins/cache/mm-plugin-marketplace/pr-flow/0.67.2"));
  assert.equal(e.installedAt, "2026-11-05T16:41:08.651Z");
  assert.equal(e.gitCommitSha, git(path.join(t, "mk"), "rev-parse", "origin/main"));
  assert.ok(Date.parse(e.lastUpdated) > Date.parse("2026-12-01"));
  assert.deepEqual(d.plugins["other@mm-plugin-marketplace"], [{ scope: "user", version: "1.0.0", installPath: "/x" }]);
});

test("enables pr-flow and leaves the rest of settings.json, and its permissions, as they were", () => {
  run();
  const s = readJson(settings());
  assert.equal(s.model, "opus");
  assert.deepEqual(s.enabledPlugins, { [KEY]: true, "other@mm-plugin-marketplace": true });
  assert.equal(fs.statSync(settings()).mode & 0o777, 0o600);
});

test("backs up both files once, and a second run changes nothing", () => {
  const before = { i: fs.readFileSync(installed(), "utf8"), s: fs.readFileSync(settings(), "utf8") };
  run();
  const after = { i: fs.readFileSync(installed(), "utf8"), s: fs.readFileSync(settings(), "utf8") };
  const again = run();
  assert.equal(again.code, 0);
  assert.match(again.out, /already/);
  assert.equal(fs.readFileSync(installed(), "utf8"), after.i);
  assert.equal(fs.readFileSync(settings(), "utf8"), after.s);
  assert.equal(fs.readFileSync(`${installed()}.bak-update-pr-flow`, "utf8"), before.i);
  assert.equal(fs.readFileSync(`${settings()}.bak-update-pr-flow`, "utf8"), before.s);
  assert.equal(fs.statSync(`${settings()}.bak-update-pr-flow`).mode & 0o777, 0o600);
});

test("leaves the marketplace clone on its branch", () => {
  run();
  assert.equal(git(path.join(t, "mk"), "branch", "--show-current"), "stale-feature");
});

test("a symlinked settings.json stays a symlink", () => {
  const real = path.join(t, "dotfiles.json");
  fs.renameSync(settings(), real);
  fs.symlinkSync(real, settings());
  run();
  assert.ok(fs.lstatSync(settings()).isSymbolicLink());
  assert.equal(readJson(real).enabledPlugins[KEY], true);
});

test("--dry-run says what it would do and writes nothing", () => {
  const before = fs.readFileSync(settings(), "utf8");
  const r = run("--dry-run");
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /would/);
  assert.equal(fs.readFileSync(settings(), "utf8"), before);
  assert.ok(!fs.existsSync(path.join(claude(), "plugins/cache/mm-plugin-marketplace/pr-flow/0.67.2")));
});

test("refuses invalid JSON and changes nothing", () => {
  fs.writeFileSync(settings(), "{ nope");
  const r = run();
  assert.equal(r.code, 1);
  assert.match(r.out, /isn't valid JSON/);
  assert.ok(!fs.existsSync(path.join(claude(), "plugins/cache/mm-plugin-marketplace/pr-flow/0.67.2")));
});

test("lists the hooks pr-flow runs in every Claude session, also in a dry run", () => {
  for (const args of [["--dry-run"], []]) {
    const r = run(...args);
    assert.match(r.out, /hooks .*every Claude session/i);
    assert.match(r.out, /PreToolUse \(Bash\): node "\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/guard\.mjs"/);
  }
});
