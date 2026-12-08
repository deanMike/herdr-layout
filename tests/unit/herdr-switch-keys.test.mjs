// herdr-switch's key handling (tools/herdr-switch/keys.mjs): a branch's keys are merged into the owner's own
// keys without replacing them, and keys the owner edits in keys.json between switches are kept.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeKeys, foldEdits, countChanged, subtractKeys } from "../../tools/herdr-switch/keys.mjs";

const base = { global: { "cmd-n": "space.new", "cmd-b": "layout.toggle:sidebar" }, terminal: { "cmd-k": "terminal.clear" } };
const branch = { global: { "cmd-n": "mod.open:new-space", "cmd-b": "layout.toggle:sidebar", "cmd-.": "mod.open:zen" },
  "mod:zen": { "esc": "zen.leave" }, terminal: { "cmd-k": "other" } };

test("merge: a clashing global key goes under the layout", () => {
  const { keys, moved } = mergeKeys(base, branch);
  assert.equal(keys.global["cmd-n"], "space.new");
  assert.equal(keys["layout:workbench"]["cmd-n"], "mod.open:new-space");
  assert.equal(keys.global["cmd-."], "mod.open:zen");
  assert.deepEqual(moved, ["cmd-n"]);
});

test("merge: other sections are added, base wins a clash", () => {
  const { keys } = mergeKeys(base, branch);
  assert.deepEqual(keys["mod:zen"], { esc: "zen.leave" });
  assert.equal(keys.terminal["cmd-k"], "terminal.clear");
});

test("merge does not mutate its inputs", () => {
  const b = structuredClone(base); const br = structuredClone(branch);
  mergeKeys(b, br);
  assert.deepEqual(b, base); assert.deepEqual(br, branch);
});

test("fold keeps the owner's edits", () => {
  const last = mergeKeys(base, branch).keys;
  const live = structuredClone(last);
  live.global["cmd-shift-y"] = "mod.open:beads";   // added
  live.global["cmd-b"] = "layout.toggle:panel";     // changed
  delete live.terminal["cmd-k"];                     // removed a base key
  const next = foldEdits(base, last, live);
  assert.equal(next.global["cmd-shift-y"], "mod.open:beads");
  assert.equal(next.global["cmd-b"], "layout.toggle:panel");
  assert.equal(next.terminal?.["cmd-k"], undefined);
  assert.equal(mergeKeys(next, branch).keys.global["cmd-shift-y"], "mod.open:beads"); // survives the next switch
});

test("fold with nothing written yet returns the base", () => {
  assert.deepEqual(foldEdits(base, null, { global: {} }), base);
});

test("count of changed keys", () => {
  assert.equal(countChanged(base, base), 0);
  assert.equal(countChanged(base, mergeKeys(base, branch).keys), 3); // global cmd-., layout:workbench cmd-n, mod:zen esc
  assert.equal(countChanged(mergeKeys(base, branch).keys, base), 3);
});

test("subtract undoes merge on a fresh base", () => {
  // cmd-b is the same in both, so it can't be told apart from the branch's and goes too.
  const { "cmd-b": _same, ...global } = base.global;
  assert.deepEqual(subtractKeys(mergeKeys(base, branch).keys, branch, "layout:workbench"), { ...base, global });
});
