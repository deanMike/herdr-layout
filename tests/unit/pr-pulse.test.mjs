// pr-pulse's pure parts: which tabs to watch, what each pr-watch line says, when to stop, how long to wait.
import { test } from "node:test";
import assert from "node:assert/strict";
import { watchedTabs, eventText, ended, backoff, watchRef, changes, summarize, cliOf } from "../../mods/pr-pulse/pulse.js";

test("watches the queue's PRs that have an agent tab, by owner/repo#N", () => {
  const tabs = { "machinemetrics/api#506": { space: "s", tab: "t1", terminal: "term-1" }, "machinemetrics/web#7": { space: "s", tab: "t2", terminal: null } };
  const got = watchedTabs(["machinemetrics/api#506", "machinemetrics/web#7", "machinemetrics/ops#9", "nonsense"], (k) => tabs[k] ?? null);
  assert.deepEqual(got, [{ key: "machinemetrics/api#506", ref: "machinemetrics/api#506", short: "api#506", space: "s", tab: "t1", terminal: "term-1" }]);
});

test("watchRef: pr-watch's owner/repo#N from a queue key", () => {
  assert.equal(watchRef("machinemetrics/api#506"), "machinemetrics/api#506");
  assert.equal(watchRef("https://github.com/machinemetrics/api/pull/506"), "machinemetrics/api#506");
  assert.equal(watchRef("api#506"), null);
});

test("each pr-watch event becomes a short toast", () => {
  const cases = [
    ["NEWCOMMIT 1a2b3c4 (from 9f8e7d6) -> ./run bundle 'x' --from 9f8e7d6", { title: "api#506: new commits", body: "now at 1a2b3c4" }],
    ["REVIEW alice APPROVED @1a2b3c4: looks good", { title: "api#506: alice approved", body: "looks good" }],
    ["REVIEW alice CHANGES_REQUESTED @1a2b3c4: see the loop", { title: "api#506: alice requested changes", body: "see the loop" }],
    ["REVIEW alice COMMENTED @1a2b3c4: one thought", { title: "api#506: alice reviewed", body: "one thought" }],
    ["INLINE bob src/a.js:12 (reply to you): fixed in 1a2b", { title: "api#506: bob replied to you", body: "src/a.js:12 · fixed in 1a2b" }],
    ["INLINE bob src/a.js:12: why this?", { title: "api#506: bob commented", body: "src/a.js:12 · why this?" }],
    ["COMMENT carol: ping", { title: "api#506: carol commented", body: "ping" }],
    ["STATE MERGED by dave", { title: "api#506 merged by dave", body: "" }],
    ["STATE CLOSED", { title: "api#506 closed", body: "" }],
    ["STATE REOPENED", { title: "api#506 reopened", body: "" }],
  ];
  for (const [line, want] of cases) assert.deepEqual(eventText("api#506", line), want, line);
});

test("lines that aren't events make no toast", () => {
  for (const line of ["", "watching api#506 at 1a2b3c4", "ERROR gh polling failed: 502"]) assert.equal(eventText("api#506", line), null, line);
});

test("a merged or closed PR ends its watch", () => {
  assert.ok(ended("STATE MERGED by dave"));
  assert.ok(ended("STATE CLOSED"));
  assert.ok(!ended("STATE REOPENED"));
  assert.ok(!ended("COMMENT x: STATE MERGED"));
});

test("failures back off from 30 s to at most 15 min", () => {
  assert.equal(backoff(1), 30000);
  assert.equal(backoff(2), 60000);
  assert.equal(backoff(10), 900000);
});

test("changes: watchers to start for new tabs, to stop for tabs gone", () => {
  const { start, stop } = changes(new Set(["a", "b"]), [{ key: "b" }, { key: "c" }]);
  assert.deepEqual(start.map((w) => w.key), ["c"]);
  assert.deepEqual(stop, ["a"]);
});

test("a restated end ('(unchanged)') ends the watch but makes no toast", () => {
  assert.equal(eventText("api#506", "STATE MERGED (unchanged)"), null);
  assert.ok(ended("STATE MERGED (unchanged)"));
  assert.equal(summarize("api#506", ["STATE CLOSED (unchanged)"]), null);
});

test("one poll's events make one toast", () => {
  assert.deepEqual(summarize("api#506", ["COMMENT carol: ping"]), { title: "api#506: carol commented", body: "ping" });
  const many = summarize("api#506", ["REVIEW alice CHANGES_REQUESTED @1a2b3c4: see", "INLINE alice a.js:1: x", "INLINE alice b.js:2: y", "watching"]);
  assert.equal(many.title, "api#506: 3 updates");
  assert.equal(many.body, "alice requested changes · alice commented · alice commented");
  assert.equal(summarize("api#506", ["watching api#506"]), null);
});

test("changes leaves out PRs whose watch ended", () => {
  const { start } = changes(new Set(), [{ key: "a" }, { key: "b" }], new Set(["a"]));
  assert.deepEqual(start.map((w) => w.key), ["b"]);
});

test("cliOf: pr-watch's cli.mjs from its run script, or the cli itself", () => {
  assert.equal(cliOf("/x/pr-watch/run"), "/x/pr-watch/src/cli.mjs");
  assert.equal(cliOf("/x/pr-watch/src/cli.mjs"), "/x/pr-watch/src/cli.mjs");
});
