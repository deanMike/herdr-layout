// herdr-switch's switch (tools/herdr-switch/switch.mjs), end to end on a temp git repo, a temp Herdr home and a
// stub herdr-app: links, keys, the result line, going back, and that every failure puts everything back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readlinkSync, existsSync, lstatSync, lutimesSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { switchTo, status, rollback } from "../../tools/herdr-switch/switch.mjs";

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
  assert.match(f.log(), new RegExp(`check ${f.live}/mods/a`));
  assert.match(f.log(), new RegExp(`check ${f.live}/mods/b`));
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

// Final review fixes.
test("C1: an unreadable keys.json refuses the switch and keeps the base", () => {
  const f = fixture();
  switchTo("two", {}, f.env);
  const base = readFileSync(`${f.home}/data/herdr-switch/base-keys.json`, "utf8");
  writeFileSync(`${f.home}/keys.json`, '{ "global": { "cmd-n": "space.new", } }');
  const before = capture(f);
  assert.throws(() => switchTo("main", {}, f.env), /keys\.json isn't valid JSON/);
  assert.equal(readFileSync(`${f.home}/data/herdr-switch/base-keys.json`, "utf8"), base);
  assert.equal(readFileSync(`${f.home}/keys.json`, "utf8"), before.keys);
});

test("C1: a missing keys.json (Herdr's reset) keeps the base keys", () => {
  const f = fixture();
  switchTo("two", {}, f.env);
  execFileSync("rm", [`${f.home}/keys.json`]);
  switchTo("main", {}, f.env);
  assert.equal(keysOf(f).global["cmd-n"], "space.new");
  assert.equal(keysOf(f).terminal["cmd-k"], "terminal.clear");
});

test("I1: a failure partway through linking puts a moved folder back", () => {
  const f = fixture();
  mkdirSync(`${f.home}/mods/a/x`, { recursive: true });
  execFileSync("chmod", ["a-w", `${f.home}/layouts`]);
  try {
    assert.throws(() => switchTo("two", {}, f.env), /switch failed/);
    assert.ok(existsSync(`${f.home}/mods/a/x`));
    assert.equal(isLink(`${f.home}/mods/a`), false);
  } finally { execFileSync("chmod", ["u+w", `${f.home}/layouts`]); }
});

test("I2: every rollback step runs even when one fails, and the cause is kept", () => {
  const ran = [];
  const err = rollback(new Error("herdr-app check failed for a"), "main", [
    ["checkout", () => { ran.push(1); throw new Error("git said no"); }],
    ["keys", () => { ran.push(2); }],
    ["stash", () => { ran.push(3); throw new Error("conflict"); }],
  ], "stash herdr-switch-1 (abc1234)");
  assert.deepEqual(ran, [1, 2, 3]);
  assert.match(err.message, /^switch failed, put back main: herdr-app check failed for a/);
  assert.match(err.message, /couldn't put back checkout: git said no/);
  assert.match(err.message, /couldn't put back stash: conflict/);
  assert.match(err.message, /herdr-switch-1/);
});

test("I3: commits on no branch in the live checkout are not left behind", () => {
  const f = fixture();
  git(f.repo, "checkout", "-q", "two");
  switchTo("two", {}, f.env); // detached
  write(`${f.live}/mods/b/new.js`, "// new");
  git(f.live, "add", "-A"); git(f.live, "commit", "-qm", "on no branch");
  const before = capture(f);
  assert.throws(() => switchTo("main", {}, f.env), /commits on no branch/);
  assert.equal(sha(f), before.sha);
});

test("I4: checks run before Herdr's links change", () => {
  const f = fixture();
  switchTo("two", {}, f.env);
  const old = new Date(2000, 0, 1);
  lutimesSync(`${f.home}/mods/a`, old, old);
  assert.throws(() => switchTo("main", {}, { ...f.env, STUB_FAIL_ON_CHECK: "a" }), /switch failed/);
  assert.match(f.log(), new RegExp(`check ${f.live}/mods/a`));
  // rollback touched the links so Herdr re-reads the branch that's back
  assert.ok(lstatSync(`${f.home}/mods/a`).mtimeMs > old.getTime() + 1000);
});

// A branch without a mod leaves its folder behind with only Herdr's git-ignored files (gpui-kit.d.ts,
// jsconfig.json, lib/): not a mod, so not checked.
test("listMods skips folders without a main.js", async () => {
  const { listMods } = await import("../../tools/herdr-switch/switch.mjs");
  const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const d = mkdtempSync(`${tmpdir()}/listmods-`);
  mkdirSync(`${d}/mods/real/lib`, { recursive: true }); writeFileSync(`${d}/mods/real/main.js`, "");
  mkdirSync(`${d}/mods/gone/lib`, { recursive: true }); writeFileSync(`${d}/mods/gone/jsconfig.json`, "{}");
  assert.deepEqual(listMods(d), ["real"]);
});

test("listMods keeps a mod with a mod.json and no main.js", async () => {
  const { listMods } = await import("../../tools/herdr-switch/switch.mjs");
  const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const d = mkdtempSync(`${tmpdir()}/listmods2-`);
  mkdirSync(`${d}/mods/edge-link`, { recursive: true }); writeFileSync(`${d}/mods/edge-link/mod.json`, "{}");
  assert.deepEqual(listMods(d), ["edge-link"]);
});
