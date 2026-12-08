// One-time move from a copied install to links (--adopt), and keeping Herdr in step with edits made in the live
// checkout: Herdr reloads a mod only when something under its own folder changes, and an edit behind a link
// doesn't count, so --reload touches every link once and --watch touches a mod's link whenever its files change.
import { existsSync, rmSync, readdirSync, lstatSync, readlinkSync, lutimesSync, watch as fsWatch } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { mergeKeys, subtractKeys } from "./keys.mjs";
import { paths, readJson, readJsonStrict, writeJsonAtomic, readState, writeState } from "./state.mjs";
import { switchTo } from "./switch.mjs";

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

export function adopt(env = process.env, { dryRun = false } = {}) {
  const p = paths(env);
  if (existsSync(p.base)) throw new Error(`already adopted (${p.base} exists)`);
  const branch = git(p.repo, "symbolic-ref", "--quiet", "--short", "HEAD");
  if (dryRun) {
    const mods = git(p.repo, "ls-tree", "--name-only", `${branch}:mods`).split("\n").filter(Boolean);
    const from = existsSync(p.preInstall) ? p.preInstall : "keys.json minus the repo's keys";
    return { line: `would adopt: live checkout ${p.live} at ${branch}; base keys from ${from}; ${mods.length} mods (${mods.join(", ")}) linked, copied folders moved to ${path.dirname(p.backup)}` };
  }
  if (!existsSync(p.live)) git(p.repo, "worktree", "add", "--quiet", "--detach", p.live, branch);
  const repoKeys = JSON.parse(git(p.repo, "show", `${branch}:keys.json`));
  const current = readJsonStrict(path.join(p.home, "keys.json"), {});
  const base = existsSync(p.preInstall) ? readJson(p.preInstall, {}) : subtractKeys(current, repoKeys);
  writeJsonAtomic(p.base, base);
  // What the copied install wrote, so keys the owner changed since then are folded into the base by the switch.
  writeState(p, { ...readState(p), lastKeys: mergeKeys(base, repoKeys).keys });
  try {
    return switchTo(branch, { fromLabel: "(copied install)" }, env);
  } catch (e) {
    writeState(p, {});
    rmSync(p.base, { force: true });
    throw e;
  }
}

// Every link in Herdr's mods/ and layouts/ that points into the live checkout.
function ourLinks(p) {
  const out = [];
  for (const dir of ["mods", "layouts"]) {
    let names = [];
    try { names = readdirSync(path.join(p.home, dir)); } catch { continue; }
    for (const name of names) {
      const at = path.join(p.home, dir, name);
      try {
        if (lstatSync(at).isSymbolicLink() && path.resolve(path.dirname(at), readlinkSync(at)).startsWith(path.resolve(p.live) + path.sep)) out.push(at);
      } catch { /* gone */ }
    }
  }
  return out;
}

// Files Herdr writes into mod folders itself, and hidden ones: Herdr doesn't reload for them, and neither do we
// (touching the link for them could make Herdr rewrite them, round and round).
const herdrsOwn = (file) => {
  const parts = file.split(path.sep);
  const base = parts.at(-1);
  return base === "jsconfig.json" || base.endsWith(".d.ts") || parts.some((x) => x.startsWith(".") || x === "node_modules");
};

const touch = (at) => { const now = new Date(); lutimesSync(at, now, now); };

export function reload(env = process.env) {
  const links = ourLinks(paths(env));
  links.forEach(touch);
  return links.length;
}

// Watches the live checkout until the returned function is called.
export function watch(env = process.env, { onTouch = () => {} } = {}) {
  const p = paths(env);
  const pending = new Map();
  const watcher = fsWatch(p.live, { recursive: true }, (_event, file) => {
    if (!file) return;
    const [dir, name] = file.split(path.sep);
    if ((dir !== "mods" && dir !== "layouts") || !name) return;
    if (herdrsOwn(file)) return;
    const at = path.join(p.home, dir, name);
    clearTimeout(pending.get(at));
    pending.set(at, setTimeout(() => {
      pending.delete(at);
      if (ourLinks(p).includes(at)) { touch(at); onTouch(`${dir}/${name}`); }
    }, 200));
  });
  return () => { watcher.close(); for (const t of pending.values()) clearTimeout(t); };
}
