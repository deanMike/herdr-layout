// lib/catchup.js and the today / nudge mods (plan 2026-12-14-catch-up).
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
register("./stub-hooks.mjs", import.meta.url);
const C = await import("../../lib/catchup.js");

test("todayPrompt: the setting, else the default (verbatim)", () => {
  assert.equal(C.todayPrompt({ today_prompt: "hi" }), "hi");
  assert.equal(C.todayPrompt({ today_prompt: "" }), C.DEFAULT_TODAY_PROMPT);
  assert.equal(C.todayPrompt({}), C.DEFAULT_TODAY_PROMPT);
  assert.match(C.DEFAULT_TODAY_PROMPT, /^Catch me up since my last catch-up: Slack threads and mentions that need me, PRs waiting on my review and my open PRs \(by age\), Jira tickets assigned to me, today's calendar\. Publish or update my catch-up artifact and give me the link\.$/);
});

test("todaySpace: exactly 'Today', on this computer", () => {
  assert.equal(C.todaySpace([{ id: "r", name: "Today", machine: "wyvern" }, { id: "l", name: "today", machine: null }]), null);
  assert.equal(C.todaySpace([{ id: "r", name: "Today", machine: "wyvern" }, { id: "t", name: "Today", machine: null }]).id, "t");
});

test("todayAgent: the space's Claude first", () => {
  const a = [{ space: "x", app: "claude-code" }, { space: "t", app: "pi", address: "p" }, { space: "t", app: "claude-code", address: "c" }];
  assert.equal(C.todayAgent(a, "t").address, "c");
  assert.equal(C.todayAgent([{ space: "t", app: "pi", address: "p" }], "t").address, "p");
  assert.equal(C.todayAgent(a, "none"), null);
});

test("nudgeMinutes: 10 by default, off at 0 or null", () => {
  assert.equal(C.nudgeMinutes({}), 10);
  assert.equal(C.nudgeMinutes({ nudge_minutes: 0 }), null);
  assert.equal(C.nudgeMinutes({ nudge_minutes: null }), null);
  assert.equal(C.nudgeMinutes({ nudge_minutes: 3 }), 3);
});

const NOW = Date.parse("2026-12-14T12:00:00Z");
const ag = (over) => ({ address: "t4", pane: "p4", space: "s", space_name: "Code", tab_name: "PR #102", status: "blocked", since: NOW - 11 * 60000, ...over });

test("nudgeStep: told once per blocked spell; a new spell is told again", () => {
  let r = C.nudgeStep([ag()], { told: [] }, NOW, 10, false);
  assert.equal(r.due.length, 1); assert.equal(r.tell.length, 1);
  r = C.nudgeStep([ag()], r.state, NOW + 30000, 10, false);
  assert.equal(r.tell.length, 0); assert.equal(r.due.length, 1);
  r = C.nudgeStep([ag({ status: "working" })], r.state, NOW + 60000, 10, false);
  assert.deepEqual(r.state.told, []); assert.equal(r.due.length, 0);
  r = C.nudgeStep([ag({ since: NOW - 20 * 60000 + 1 })], r.state, NOW + 120000, 10, false);
  assert.equal(r.tell.length, 1);
});

test("nudgeStep: window active → nothing told, still due; since null never due; short waits not due", () => {
  const r = C.nudgeStep([ag()], { told: [] }, NOW, 10, true);
  assert.equal(r.tell.length, 0); assert.equal(r.due.length, 1); assert.deepEqual(r.state.told, []);
  assert.equal(C.nudgeStep([ag({ since: null })], { told: [] }, NOW, 10, false).due.length, 0);
  assert.equal(C.nudgeStep([ag({ since: NOW - 5 * 60000 })], { told: [] }, NOW, 10, false).due.length, 0);
});

test("nudgeText and osascriptArgs", () => {
  assert.deepEqual(C.nudgeText(ag({ since: NOW - 12 * 60000 - 5000 }), NOW), { title: "PR #102: waiting for you 12 min", body: "Code" });
  assert.equal(C.nudgeText(ag({ tab_name: "" }), NOW).title, "Code: waiting for you 11 min");
  const t = 'say "hi" \\ end';
  const a = C.osascriptArgs(t, "b");
  assert.deepEqual(a, ["-e", "on run argv", "-e", "display notification (item 2 of argv) with title (item 1 of argv)", "-e", "end run", t, "b"]);
});
