// A switch: make the running Herdr use another branch of the fork. In order: refuse a dirty live checkout, check
// the branch out there, point Herdr's mods and layouts at it, rebuild keys.json, `herdr-app check` every linked mod,
// re-read the layout. Any failure after the first change puts the checkout, the links and both key files back.
import { readFileSync, writeFileSync, existsSync, readdirSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { mergeKeys, foldEdits, countChanged } from "./keys.mjs";
import { readShipped, planLinks, applyLinks, snapshotLinks, restoreLinks, touchLinks } from "./links.mjs";
import * as g from "./git.mjs";
import { paths, readJson, readJsonStrict, writeJsonAtomic, readState, writeState } from "./state.mjs";

const label = (h) => h.branch ?? h.sha.slice(0, 7);
const readBytes = (file) => (existsSync(file) ? readFileSync(file) : null);
const putBytes = (file, bytes) => { if (bytes === null) rmSync(file, { force: true }); else writeFileSync(file, bytes); };
// A mod is a folder with a mod.json or a main.js (a link handler has link.js and no main.js); a branch without it leaves only Herdr's git-ignored files behind (not a mod).
export const listMods = (live) => readdirSync(path.join(live, "mods"), { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith(".") && (existsSync(path.join(live, "mods", d.name, "mod.json")) || existsSync(path.join(live, "mods", d.name, "main.js")))).map((d) => d.name);

// The layout the branch is for: its first layouts/*.json that Herdr doesn't ship.
function layoutName(files, shipped) {
  const name = files.filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).find((n) => !shipped.has(`layout:${n}`));
  return name ?? "workbench";
}

// A failed switch: every step that puts something back runs, even when an earlier one fails, and the error says
// what caused the failure, what couldn't be put back, and where stashed edits are.
export function rollback(cause, old, steps, keep) {
  const failed = [];
  for (const [what, step] of steps) {
    try { step(); } catch (e) { failed.push(`couldn't put back ${what}: ${e.message}`); }
  }
  return new Error([`switch failed, put back ${old}: ${cause.message}`, ...failed, ...(keep ? [keep] : [])].join("\n"));
}

const check = (p, env, folder, mod) => {
  try { execFileSync(p.herdrApp, ["check", folder], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }
  catch (e) { throw new Error(`herdr-app check failed for ${mod}: ${(e.stderr || e.stdout || e.message).toString().trim()}`); }
};

export function switchTo(target, { force = false, dryRun = false, fromLabel } = {}, env = process.env) {
  const p = paths(env);
  const st = readState(p);
  if (target === "-") {
    if (!st.previous) throw new Error("no previous branch");
    target = st.previous;
  }
  const before = g.head(p.live);
  const old = fromLabel ?? st.current ?? label(before);
  if (!before.branch && !g.onSomeRef(p.live, before.sha)) {
    throw new Error(`the live checkout has commits on no branch (${before.sha.slice(0, 7)}): keep them with git -C ${p.live} switch -c <name>, then switch`);
  }
  const dirty = g.isDirty(p.live);
  if (dirty && !force && !dryRun) throw new Error(`the live checkout ${p.live} has uncommitted changes: commit them there, or use --force to stash them`);
  g.resolveBranch(p.live, target);
  if (!existsSync(p.base)) throw new Error("not set up yet: run herdr-switch --adopt first");
  const keysFile = path.join(p.home, "keys.json");
  // Read before changing anything: an unreadable file stops the switch here, rather than being taken as "no keys".
  const current = readJsonStrict(keysFile, st.lastKeys ?? {});
  const base = foldEdits(readJsonStrict(p.base, {}), st.lastKeys ?? null, current);
  const shipped = readShipped(p.home);
  const detach = g.checkedOutElsewhere(p.live, target);

  if (dryRun) {
    const mods = g.lsTree(p.live, target, "mods");
    const layout = layoutName(g.lsTree(p.live, target, "layouts"), shipped);
    const { keys } = mergeKeys(base, JSON.parse(g.show(p.live, target, "keys.json") ?? "{}"), `layout:${layout}`);
    return { line: `would switch ${old} → ${target} (${mods.length} mods: ${mods.join(", ")}; ${countChanged(current, keys)} keys changed; layout ${layout})${detach ? "; detached" : ""}` };
  }

  const notices = [];
  let stashed = null, keep = null;
  if (dirty) {
    const tag = `herdr-switch-${Date.now()}`;
    stashed = g.stash(p.live, tag);
    keep = `your edits in ${p.live} were stashed as ${tag} (git -C ${p.live} stash apply ${stashed.slice(0, 7)})`;
    notices.push(keep);
  }

  const saved = { keys: readBytes(keysFile), base: readBytes(p.base), links: snapshotLinks(p.home) };
  const moved = [];
  try {
    g.checkout(p.live, target, { detach });
    // Checked in the live checkout first: Herdr's links aren't touched (so nothing reloads) until every mod passes.
    const mods = listMods(p.live);
    for (const mod of mods) check(p, env, path.join(p.live, "mods", mod), mod);
    applyLinks(planLinks({ home: p.home, live: p.live, shipped }), p.backup, moved);
    const layout = layoutName(readdirSync(path.join(p.live, "layouts")), shipped);
    const { keys } = mergeKeys(base, readJsonStrict(path.join(p.live, "keys.json"), {}), `layout:${layout}`);
    writeJsonAtomic(p.base, base);
    writeJsonAtomic(keysFile, keys);
    execFileSync(p.herdrApp, ["do", "layout.switch", JSON.stringify({ name: layout })], { env, stdio: "ignore" });
    const now = g.head(p.live);
    writeState(p, { current: target, previous: st.current ?? before.branch ?? st.previous, detached: detach, lastKeys: keys });
    if (detach) notices.push(`running ${target}@${now.sha.slice(0, 7)} detached, because ${target} is checked out elsewhere; to keep edits made in ${p.live}, put them on a branch (git -C ${p.live} switch -c <name>)`);
    return { line: `herdr: ${old} → ${target} (${mods.length} mods, ${countChanged(current, keys)} keys changed)`, notice: notices.join("\n") || undefined };
  } catch (e) {
    throw rollback(e, old, [
      ["the live checkout", () => g.restore(p.live, before)],
      ["the links", () => restoreLinks(p.home, saved.links, moved)],
      ["keys.json", () => putBytes(keysFile, saved.keys)],
      ["base-keys.json", () => putBytes(p.base, saved.base)],
      ["Herdr's copy of the mods", () => touchLinks(Object.keys(saved.links))],
      ...(stashed ? [["your stashed edits", () => g.applyStash(p.live, stashed)]] : []),
    ], keep);
  }
}

export function status(env = process.env) {
  const p = paths(env);
  const st = readState(p);
  const h = g.head(p.live);
  const running = st.current ? (st.detached ? `${st.current}@${h.sha.slice(0, 7)} detached` : st.current) : `${label(h)} (not switched yet)`;
  const lines = [`running ${running} · live checkout ${p.live} ${g.isDirty(p.live) ? "has uncommitted changes" : "is clean"}`];
  for (const b of g.branchesWithLayouts(p.live)) lines.push(`${b === st.current ? "*" : " "} ${b}`);
  return lines.join("\n");
}
