// herdr-switch's one-time move from a copied install to links (tools/herdr-switch/adopt.mjs), the reload and
// watch helpers (Herdr only notices an edit behind a link when the link itself is touched), and the command line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readlinkSync, existsSync, lstatSync, lutimesSync, readdirSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { adopt, reload, watch } from "../../tools/herdr-switch/adopt.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STUB = path.join(HERE, "fixtures/herdr-app-stub.sh");
const BIN = path.join(HERE, "../../bin/herdr-switch");
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const write = (file, text) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };
const PRE = { global: { "cmd-n": "space.new" } };
const REPO_KEYS = { global: { "cmd-n": "mod.open:new-space", "cmd-.": "mod.open:zen" } };
const INSTALLED = { global: { "cmd-n": "space.new", "cmd-.": "mod.open:zen" }, "layout:workbench": { "cmd-n": "mod.open:new-space" } };

// A copied install, as today: real mod folders in Herdr's home, keys merged, the repo on branch `mine`.
function fixture({ preInstall = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "herdr-adopt-"));
  const repo = path.join(root, "repo"), live = path.join(root, "live"), home = path.join(root, "home");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "t@t"); git(repo, "config", "user.name", "t");
  write(`${repo}/mods/a/main.js`, "// a");
  write(`${repo}/layouts/workbench.json`, "{}");
  write(`${repo}/keys.json`, JSON.stringify(REPO_KEYS));
  git(repo, "add", "-A"); git(repo, "commit", "-qm", "main");
  git(repo, "checkout", "-qb", "mine");
  write(`${home}/installed.json`, JSON.stringify({ agents: {} }));
  write(`${home}/mods/a/main.js`, "// copied a");
  write(`${home}/layouts/workbench.json`, "{}");
  write(`${home}/keys.json`, JSON.stringify(INSTALLED));
  if (preInstall) write(`${home}/data/herdr-switch/pre-install-keys.json`, JSON.stringify(PRE));
  const env = { ...process.env, HERDR_APP_HOME: home, HERDR_SWITCH_LIVE: live, HERDR_SWITCH_REPO: repo, HERDR_SWITCH_HERDR_APP: STUB, STUB_LOG: path.join(root, "stub.log") };
  return { root, repo, live, home, env };
}
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const backups = (home) => readdirSync(`${home}/data/herdr-switch/backup`);

test("adopt uses the pre-install backup as base", () => {
  const f = fixture();
  const { line, notice } = adopt(f.env);
  assert.match(line, /^herdr: \(copied install\) → mine \(1 mods, 0 keys changed\)$/);
  assert.match(notice, /running mine@[0-9a-f]{7} detached/);
  assert.deepEqual(json(`${f.home}/data/herdr-switch/base-keys.json`), PRE);
  assert.equal(readlinkSync(`${f.home}/mods/a`), `${f.live}/mods/a`);
  assert.equal(readlinkSync(`${f.home}/layouts/workbench.json`), `${f.live}/layouts/workbench.json`);
  const [stamp] = backups(f.home);
  assert.equal(readFileSync(`${f.home}/data/herdr-switch/backup/${stamp}/mods/a/main.js`, "utf8"), "// copied a");
  assert.deepEqual(json(`${f.home}/keys.json`), INSTALLED);
});

test("adopt keeps a key the owner added after the install", () => {
  const f = fixture();
  write(`${f.home}/keys.json`, JSON.stringify({ ...INSTALLED, global: { ...INSTALLED.global, "cmd-shift-y": "mod.open:beads" } }));
  adopt(f.env);
  assert.equal(json(`${f.home}/data/herdr-switch/base-keys.json`).global["cmd-shift-y"], "mod.open:beads");
  assert.equal(json(`${f.home}/keys.json`).global["cmd-shift-y"], "mod.open:beads");
});

test("adopt without a backup subtracts the repo's keys", () => {
  const f = fixture({ preInstall: false });
  adopt(f.env);
  assert.deepEqual(json(`${f.home}/data/herdr-switch/base-keys.json`), PRE);
});

test("adopt twice refuses", () => {
  const f = fixture();
  adopt(f.env);
  assert.throws(() => adopt(f.env), /already adopted/);
});

test("reload touches every link into the live checkout", () => {
  const f = fixture();
  adopt(f.env);
  const old = new Date(2000, 0, 1);
  lutimesSync(`${f.home}/mods/a`, old, old);
  assert.equal(reload(f.env), 2);
  assert.ok(lstatSync(`${f.home}/mods/a`).mtimeMs > old.getTime() + 1000);
});

test("watch touches a mod's link when a file in it changes", async () => {
  const f = fixture();
  adopt(f.env);
  const old = new Date(2000, 0, 1);
  lutimesSync(`${f.home}/mods/a`, old, old);
  const stop = watch(f.env);
  try {
    await new Promise((r) => setTimeout(r, 200));
    writeFileSync(`${f.live}/mods/a/main.js`, "// edited");
    const deadline = Date.now() + 3000;
    while (lstatSync(`${f.home}/mods/a`).mtimeMs < old.getTime() + 1000 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    assert.ok(lstatSync(`${f.home}/mods/a`).mtimeMs > old.getTime() + 1000);
  } finally { stop(); }
});

test("cli with no args prints the status", () => {
  const f = fixture();
  adopt(f.env);
  const r = spawnSync(BIN, [], { env: f.env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /running mine@[0-9a-f]{7} detached/);
  assert.match(r.stdout, /\* mine/);
  assert.match(r.stdout, /  main/);
});

test("cli reports an error on stderr with exit 1", () => {
  const f = fixture();
  adopt(f.env);
  const r = spawnSync(BIN, ["nope"], { env: f.env, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /unknown branch nope/);
});

test("adopt dry run writes nothing", () => {
  const f = fixture();
  const { line } = adopt(f.env, { dryRun: true });
  assert.match(line, /would adopt: live checkout .* at mine; base keys from .*pre-install-keys\.json; 1 mods/);
  assert.equal(existsSync(f.live), false);
  assert.equal(existsSync(`${f.home}/data/herdr-switch/base-keys.json`), false);
  assert.equal(lstatSync(`${f.home}/mods/a`).isSymbolicLink(), false);
});

test("I5: watch ignores the files Herdr writes into mod folders", async () => {
  const f = fixture();
  adopt(f.env);
  const old = new Date(2000, 0, 1);
  lutimesSync(`${f.home}/mods/a`, old, old);
  const stop = watch(f.env);
  try {
    await new Promise((r) => setTimeout(r, 200));
    writeFileSync(`${f.live}/mods/a/jsconfig.json`, "{}");
    writeFileSync(`${f.live}/mods/a/gpui-kit.d.ts`, "");
    mkdirSync(`${f.live}/mods/a/.cache`); writeFileSync(`${f.live}/mods/a/.cache/x`, "");
    await new Promise((r) => setTimeout(r, 700));
    assert.ok(lstatSync(`${f.home}/mods/a`).mtimeMs < old.getTime() + 1000);
  } finally { stop(); }
});
