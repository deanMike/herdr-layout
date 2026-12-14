// herdr-switch's links (tools/herdr-switch/links.mjs): Herdr's mods/ and layouts/ entries for the layout point
// into the live checkout; Herdr's own entries, and anything the owner put there that isn't ours, are left alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, readlinkSync, existsSync, lstatSync, readdirSync, lutimesSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readShipped, planLinks, applyLinks, snapshotLinks, restoreLinks } from "../../tools/herdr-switch/links.mjs";

function fixture({ shipped = {} } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "herdr-switch-links-"));
  const home = path.join(root, "home"), live = path.join(root, "live");
  for (const d of [`${home}/mods`, `${home}/layouts`, `${live}/mods/a`, `${live}/layouts`]) mkdirSync(d, { recursive: true });
  writeFileSync(`${live}/mods/a/main.js`, "");
  writeFileSync(`${live}/layouts/workbench.json`, "{}");
  writeFileSync(`${home}/installed.json`, JSON.stringify({ agents: {}, "layout:main": {}, ...shipped }));
  mkdirSync(`${home}/mods/agents`);
  writeFileSync(`${home}/layouts/main.json`, "{}");
  return { root, home, live, backup: path.join(root, "backup") };
}
const ops = (plan) => plan.map((a) => `${a.op} ${path.basename(a.path)}`);

test("shipped names come from installed.json", () => {
  const f = fixture();
  assert.deepEqual([...readShipped(f.home)].sort(), ["agents", "layout:main"]);
  assert.equal(readShipped(path.join(f.root, "nowhere")).size, 0);
});

test("links each branch mod and layout", () => {
  const f = fixture();
  const plan = planLinks({ home: f.home, live: f.live, shipped: readShipped(f.home) });
  assert.deepEqual(ops(plan).sort(), ["link a", "link workbench.json"]);
  applyLinks(plan, f.backup);
  assert.equal(readlinkSync(`${f.home}/mods/a`), `${f.live}/mods/a`);
  assert.equal(readlinkSync(`${f.home}/layouts/workbench.json`), `${f.live}/layouts/workbench.json`);
});

test("a link already right is touched, so Herdr reloads what changed behind it", () => {
  const f = fixture();
  symlinkSync(`${f.live}/mods/a`, `${f.home}/mods/a`);
  lutimesSync(`${f.home}/mods/a`, new Date(2000, 0, 1), new Date(2000, 0, 1));
  const plan = planLinks({ home: f.home, live: f.live, shipped: readShipped(f.home) });
  assert.ok(ops(plan).includes("touch a"));
  applyLinks(plan, f.backup);
  assert.ok(lstatSync(`${f.home}/mods/a`).mtimeMs > new Date(2001, 0, 1).getTime());
});

test("a mod the branch dropped is unlinked", () => {
  const f = fixture();
  symlinkSync(`${f.live}/mods/gone`, `${f.home}/mods/gone`);
  const plan = planLinks({ home: f.home, live: f.live, shipped: readShipped(f.home) });
  assert.ok(ops(plan).includes("unlink gone"));
  applyLinks(plan, f.backup);
  assert.equal(existsSync(`${f.home}/mods/gone`) || isLink(`${f.home}/mods/gone`), false);
});

test("foreign entries are left alone", () => {
  const f = fixture();
  mkdirSync(`${f.home}/mods/mine-only`);
  symlinkSync("/elsewhere", `${f.home}/mods/x`);
  const plan = planLinks({ home: f.home, live: f.live, shipped: readShipped(f.home) });
  for (const name of ["mine-only", "x", "agents", "main.json"]) assert.ok(!plan.some((a) => path.basename(a.path) === name), name);
});

test("a branch mod whose place holds a link elsewhere is an error", () => {
  const f = fixture();
  symlinkSync("/elsewhere", `${f.home}/mods/a`);
  const plan = planLinks({ home: f.home, live: f.live, shipped: readShipped(f.home) });
  assert.ok(plan.some((a) => a.op === "error" && /not ours/.test(a.reason)));
});

test("a real folder with a branch mod's name is backed up", () => {
  const f = fixture();
  mkdirSync(`${f.home}/mods/a`); writeFileSync(`${f.home}/mods/a/old.js`, "old");
  const plan = planLinks({ home: f.home, live: f.live, shipped: readShipped(f.home) });
  assert.deepEqual(ops(plan).filter((o) => o.endsWith(" a")), ["backup a", "link a"]);
  applyLinks(plan, f.backup);
  assert.ok(existsSync(`${f.backup}/mods/a/old.js`));
  assert.equal(readlinkSync(`${f.home}/mods/a`), `${f.live}/mods/a`);
});

test("a shipped name is an error and nothing is applied", () => {
  const f = fixture({ shipped: { a: {} } });
  const plan = planLinks({ home: f.home, live: f.live, shipped: readShipped(f.home) });
  const before = readdirSync(`${f.home}/mods`).sort();
  assert.throws(() => applyLinks(plan, f.backup), /shipped by Herdr/);
  assert.deepEqual(readdirSync(`${f.home}/mods`).sort(), before);
  assert.equal(isLink(`${f.home}/layouts/workbench.json`), false);
});

test("snapshot and restore round-trip", () => {
  const f = fixture();
  symlinkSync(`${f.live}/mods/old`, `${f.home}/mods/old`);
  const snap = snapshotLinks(f.home);
  applyLinks(planLinks({ home: f.home, live: f.live, shipped: readShipped(f.home) }), f.backup);
  restoreLinks(f.home, snap);
  assert.deepEqual(snapshotLinks(f.home), snap);
});

function isLink(p) { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } }

test("restore puts a folder moved aside back", () => {
  const f = fixture();
  mkdirSync(`${f.home}/mods/a`); writeFileSync(`${f.home}/mods/a/old.js`, "old");
  const snap = snapshotLinks(f.home);
  const moved = applyLinks(planLinks({ home: f.home, live: f.live, shipped: readShipped(f.home) }), f.backup);
  restoreLinks(f.home, snap, moved);
  assert.equal(isLink(`${f.home}/mods/a`), false);
  assert.ok(existsSync(`${f.home}/mods/a/old.js`));
});

test("planLinks unlinks a mod whose folder has only Herdr's leftovers (no main.js)", () => {
  const d = mkdtempSync(path.join(tmpdir(), "links-left-"));
  const home = path.join(d, "home"), live = path.join(d, "live");
  mkdirSync(path.join(home, "mods"), { recursive: true }); mkdirSync(path.join(live, "mods/real"), { recursive: true });
  mkdirSync(path.join(live, "mods/gone/lib"), { recursive: true });
  writeFileSync(path.join(live, "mods/real/main.js"), ""); writeFileSync(path.join(live, "mods/gone/jsconfig.json"), "{}");
  symlinkSync(path.join(live, "mods/gone"), path.join(home, "mods/gone"));
  const acts = planLinks({ home, live, shipped: new Set() });
  assert.ok(acts.some((a) => a.op === "unlink" && a.path === path.join(home, "mods/gone")));
  assert.ok(!acts.some((a) => a.op === "link" && a.path === path.join(home, "mods/gone")));
});

// Final review: a link-handler mod has link.js and mod.json, no main.js; it is still a mod.
test("planLinks links a mod with a mod.json and no main.js (a link handler)", () => {
  const d = mkdtempSync(path.join(tmpdir(), "links-linkjs-"));
  const home = path.join(d, "home"), live = path.join(d, "live");
  mkdirSync(path.join(home, "mods"), { recursive: true }); mkdirSync(path.join(live, "mods/edge-link"), { recursive: true });
  writeFileSync(path.join(live, "mods/edge-link/link.js"), ""); writeFileSync(path.join(live, "mods/edge-link/mod.json"), "{}");
  const acts = planLinks({ home, live, shipped: new Set() });
  assert.ok(acts.some((a) => a.op === "link" && a.path === path.join(home, "mods/edge-link")));
});
