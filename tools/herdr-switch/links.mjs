// Herdr's mods/<name> and layouts/<name>.json entries for the layout are symlinks into the live checkout.
// planLinks works out what a switch must change; applyLinks does it. Herdr's own (shipped) entries, and anything
// in Herdr's folders that doesn't point into the live checkout, are never touched.
//
// Herdr reloads a mod when something under its own folder changes, and macOS doesn't report changes behind a
// link, so every link the branch keeps is touched on each switch: that is what makes Herdr re-read it.
import { readFileSync, readdirSync, lstatSync, readlinkSync, symlinkSync, unlinkSync, renameSync, mkdirSync, lutimesSync, existsSync } from "node:fs";
import path from "node:path";

const KINDS = [
  // A mod is a folder with a mod.json or a main.js (Herdr's leftovers have neither); one a branch lacks keeps only Herdr's git-ignored files, and is unlinked.
  { dir: "mods", entries: (live) => list(`${live}/mods`).filter((n) => isDir(`${live}/mods/${n}`) && (existsSync(`${live}/mods/${n}/mod.json`) || existsSync(`${live}/mods/${n}/main.js`))), shippedName: (n) => n },
  { dir: "layouts", entries: (live) => list(`${live}/layouts`).filter((n) => n.endsWith(".json")), shippedName: (n) => `layout:${n.replace(/\.json$/, "")}` },
];

export function readShipped(home) {
  try { return new Set(Object.keys(JSON.parse(readFileSync(path.join(home, "installed.json"), "utf8")))); }
  catch { return new Set(); }
}

export function planLinks({ home, live, shipped }) {
  const actions = [];
  for (const kind of KINDS) {
    const wanted = new Set(kind.entries(live));
    for (const name of wanted) {
      const dest = path.join(home, kind.dir, name), target = path.join(live, kind.dir, name);
      if (shipped.has(kind.shippedName(name))) { actions.push({ op: "error", path: dest, reason: `${kind.dir}/${name} is shipped by Herdr` }); continue; }
      const st = lstatOrNull(dest);
      if (!st) actions.push({ op: "link", path: dest, target });
      else if (st.isSymbolicLink()) {
        const now = path.resolve(path.dirname(dest), readlinkSync(dest));
        if (now === target) actions.push({ op: "touch", path: dest });
        else if (inside(now, live)) actions.push({ op: "link", path: dest, target });
        else actions.push({ op: "error", path: dest, reason: `${kind.dir}/${name} is a link to ${now}, not ours` });
      } else actions.push({ op: "backup", path: dest }, { op: "link", path: dest, target });
    }
    for (const name of list(path.join(home, kind.dir))) {
      const dest = path.join(home, kind.dir, name);
      if (wanted.has(name) || !lstatOrNull(dest)?.isSymbolicLink()) continue;
      if (inside(path.resolve(path.dirname(dest), readlinkSync(dest)), live)) actions.push({ op: "unlink", path: dest });
    }
  }
  return actions;
}

// Does the plan. The folders it moves aside ({ from, to }) are pushed into `moved` as it goes, so a rollback can
// put them back even when a later action fails.
export function applyLinks(actions, backupDir, moved = []) {
  const errors = actions.filter((a) => a.op === "error");
  if (errors.length) throw new Error(errors.map((a) => a.reason).join("; "));
  for (const a of actions) {
    if (a.op === "backup") {
      const to = path.join(backupDir, path.basename(path.dirname(a.path)), path.basename(a.path));
      mkdirSync(path.dirname(to), { recursive: true });
      renameSync(a.path, to);
      moved.push({ from: a.path, to });
    } else if (a.op === "link") {
      if (lstatOrNull(a.path)) unlinkSync(a.path);
      symlinkSync(a.target, a.path);
    } else if (a.op === "touch") {
      const now = new Date();
      lutimesSync(a.path, now, now);
    } else if (a.op === "unlink") unlinkSync(a.path);
  }
  return moved;
}

// Touch links so Herdr re-reads what is behind them.
export function touchLinks(paths) {
  const now = new Date();
  for (const p of paths) { try { lutimesSync(p, now, now); } catch { /* gone */ } }
}

// Every link in Herdr's mods/ and layouts/, by path, with its target.
export function snapshotLinks(home) {
  const snap = {};
  for (const kind of KINDS) {
    for (const name of list(path.join(home, kind.dir))) {
      const p = path.join(home, kind.dir, name);
      if (lstatOrNull(p)?.isSymbolicLink()) snap[p] = readlinkSync(p);
    }
  }
  return snap;
}

// Back to a snapshot: links not in it go, links in it are remade, and folders moved aside come back.
export function restoreLinks(home, snap, moved = []) {
  for (const p of Object.keys(snapshotLinks(home))) if (!(p in snap)) unlinkSync(p);
  for (const [p, target] of Object.entries(snap)) {
    const st = lstatOrNull(p);
    if (st?.isSymbolicLink() && readlinkSync(p) === target) continue;
    if (st?.isSymbolicLink()) unlinkSync(p);
    if (!lstatOrNull(p)) symlinkSync(target, p);
  }
  for (const { from, to } of [...moved].reverse()) {
    if (lstatOrNull(from)?.isSymbolicLink()) unlinkSync(from);
    if (existsSync(to) && !lstatOrNull(from)) renameSync(to, from);
  }
}

function list(dir) { try { return readdirSync(dir).filter((n) => !n.startsWith(".")); } catch { return []; } }
function lstatOrNull(p) { try { return lstatSync(p); } catch { return null; } }
function isDir(p) { try { return lstatSync(p).isDirectory(); } catch { return false; } }
function inside(p, dir) { return p.startsWith(path.resolve(dir) + path.sep); }
