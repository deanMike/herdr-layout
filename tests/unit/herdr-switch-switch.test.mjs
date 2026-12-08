// herdr-switch's switch (tools/herdr-switch/switch.mjs), end to end on a temp git repo, a temp Herdr home and a
// stub herdr-app: links, keys, the result line, going back, and that every failure puts everything back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readlinkSync, existsSync, lstatSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { switchTo, status } from "../../tools/herdr-switch/switch.mjs";

const STUB = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures/herdr-app-stub.sh");
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const write = (file, text) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };
const BASE = { global: { "cmd-n": "space.new" }, terminal: { "cmd-k": "terminal.clear" } };

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), "herdr-switch-"));
  const repo = path.join(root, "repo"), live = path.join(root, "live"), home = path.join(root, "home");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "t@t"); git(repo, "config", "user.name", "t");
  write(`${repo}/mods/a/main.js`, "// a");
  write(`${repo}/layouts/workbench.json`, "{}");
  write(`${repo}/keys.json`, JSON.stringify({ global: { "cmd-.": "mod.open:zen" } }));
  git(repo, "add", "-A"); git(repo, "commit", "-qm", "main");
  git(repo, "checkout", "-qb", "two");
  write(`${repo}/mods/b/main.js`, "// b");
  write(`${repo}/keys.json`, JSON.stringify({ global: { "cmd-n": "mod.open:new-space", "cmd-y": "mod.open:b" } }));
  git(repo, "add", "-A"); git(repo, "commit", "-qm", "two");
  git(repo, "checkout", "-q", "--detach");
  git(repo, "worktree", "add", "-q", live, "main");
  write(`${home}/installed.json`, JSON.stringify({ agents: {}, "layout:main": {} }));
  mkdirSync(`${home}/mods`); mkdirSync(`${home}/layouts`);
  write(`${home}/keys.json`, JSON.stringify(BASE, null, 2));
  write(`${home}/data/herdr-switch/base-keys.json`, JSON.stringify(BASE));
  const env = { ...process.env, HERDR_APP_HOME: home, HERDR_SWITCH_LIVE: live, HERDR_SWITCH_HERDR_APP: STUB, STUB_LOG: path.join(root, "stub.log") };
  return { root, repo, live, home, env, log: () => (existsSync(env.STUB_LOG) ? readFileSync(env.STUB_LOG, "utf8") : "") };
}
const keysOf = (f) => JSON.parse(readFileSync(`${f.home}/keys.json`, "utf8"));
const isLink = (p) => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };
const sha = (f) => git(f.live, "rev-parse", "HEAD");

function assertUnchanged(f, before) {
  assert.equal(sha(f), before.sha);
  assert.equal(existsSync(`${f.home}/mods/b`) || isLink(`${f.home}/mods/b`), false);
  assert.equal(readFileSync(`${f.home}/keys.json`, "utf8"), before.keys);
}
const capture = (f) => ({ sha: sha(f), keys: readFileSync(`${f.home}/keys.json`, "utf8") });

test("switch links the branch and merges its keys", () => {
  const f = fixture();
  const { line } = switchTo("two", {}, f.env);
  assert.equal(readlinkSync(`${f.home}/mods/b`), `${f.live}/mods/b`);
  assert.equal(keysOf(f).global["cmd-y"], "mod.open:b");
  assert.equal(keysOf(f)["layout:workbench"]["cmd-n"], "mod.open:new-space");
  assert.equal(keysOf(f).global["cmd-n"], "space.new");
  assert.match(line, /^herdr: main → two \(2 mods, \d+ keys changed\)$/);
  assert.match(f.log(), new RegExp(`check ${f.home}/mods/a`));
  assert.match(f.log(), new RegExp(`check ${f.home}/mods/b`));
  assert.match(f.log(), /do layout\.switch \{"name":"workbench"\}/);
});

test("dash goes back", () => {
  const f = fixture();
  switchTo("two", {}, f.env);
  const { line } = switchTo("-", {}, f.env);
  assert.equal(isLink(`${f.home}/mods/b`), false);
  assert.equal(keysOf(f).global["cmd-y"], undefined);
  assert.match(line, /^herdr: two → main \(1 mods, \d+ keys changed\)$/);
});

test("dash without previous", () => {
  const f = fixture();
  assert.throws(() => switchTo("-", {}, f.env), /no previous branch/);
});

test("check failure rolls back exactly", () => {
  const f = fixture();
  const before = capture(f);
  assert.throws(() => switchTo("two", {}, { ...f.env, STUB_FAIL_ON_CHECK: "b" }), /switch failed, put back main: .*b/);
  assertUnchanged(f, before);
  assert.equal(isLink(`${f.home}/mods/a`), false); // there were no links before
});

test("unknown branch changes nothing", () => {
  const f = fixture();
  const before = capture(f);
  assert.throws(() => switchTo("nope", {}, f.env), /unknown branch nope/);
  assertUnchanged(f, before);
});

test("dirty checkout refused", () => {
  const f = fixture();
  write(`${f.live}/mods/a/scratch.js`, "// wip");
  const before = capture(f);
  assert.throws(() => switchTo("two", {}, f.env), /uncommitted changes/);
  assertUnchanged(f, before);
  const { notice } = switchTo("two", { force: true }, f.env);
  assert.match(notice, /stashed as herdr-switch-/);
  assert.equal(readlinkSync(`${f.home}/mods/b`), `${f.live}/mods/b`);
});

test("branch checked out elsewhere runs detached", () => {
  const f = fixture();
  git(f.repo, "checkout", "-q", "two");
  const { line, notice } = switchTo("two", {}, f.env);
  assert.match(line, /^herdr: main → two /);
  assert.match(notice, /running two@[0-9a-f]{7} detached/);
  assert.equal(sha(f), git(f.repo, "rev-parse", "two"));
});

test("owner's key edit survives two switches", () => {
  const f = fixture();
  switchTo("two", {}, f.env);
  const k = keysOf(f); k.global["cmd-shift-y"] = "mod.open:beads";
  writeFileSync(`${f.home}/keys.json`, JSON.stringify(k));
  switchTo("main", {}, f.env);
  switchTo("two", {}, f.env);
  assert.equal(keysOf(f).global["cmd-shift-y"], "mod.open:beads");
});

test("dry run writes nothing", () => {
  const f = fixture();
  const before = capture(f);
  const { line } = switchTo("two", { dryRun: true }, f.env);
  assert.match(line, /would switch main → two/);
  assertUnchanged(f, before);
  assert.equal(f.log(), "");
});

test("status names the branch and lists the branches", () => {
  const f = fixture();
  switchTo("two", {}, f.env);
  const s = status(f.env);
  assert.match(s, /running two/);
  assert.match(s, /\* two/);
  assert.match(s, /  main/);
});

test("a forced switch that fails puts the stashed edits back", () => {
  const f = fixture();
  write(`${f.live}/mods/a/scratch.js`, "// wip");
  assert.throws(() => switchTo("two", { force: true }, { ...f.env, STUB_FAIL_ON_CHECK: "b" }), /switch failed/);
  assert.equal(readFileSync(`${f.live}/mods/a/scratch.js`, "utf8"), "// wip");
});
