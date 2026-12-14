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

// Task 2: mods/today/open.js.
const { openToday, refreshToday } = await import("../../mods/today/open.js");

function stubToday({ spaces = [], agents = [], appearAfter = 0, settings = "{}" } = {}) {
  const calls = [], list = [...spaces];
  let reads = 0;
  globalThis.__herdrStubs = {
    home: () => "/Users/u", appHome: () => "/app", readTextFile: async () => settings,
    spaces: () => { reads++; return reads > appearAfter ? list : list.filter((s) => s.id !== "new"); },
    agents: () => agents,
    run: (name, args) => { calls.push([name, args]); if (name === "space.new") list.push({ id: "new", name: args.name, machine: null }); return null; },
    notify: (n) => { calls.push(["notify", n]); return "n1"; },
    exec: async (cmd, args) => { calls.push(["exec", cmd, args]); return { code: 0, stdout: "", stderr: "" }; },
  };
  return calls;
}
const nap = async () => {};

test("openToday makes the Today space with its Claude primed, then shows the PR board", async () => {
  const calls = stubToday({ settings: JSON.stringify({ today_prompt: "catch me up" }) });
  try {
    assert.equal(await openToday(nap), "opened");
    assert.deepEqual(calls[0], ["space.new", { name: "Today", folder: "/Users/u/Code", tab: "Today", argv: ["claude", "--remote-control", "Today"], task: "catch me up" }]);
    assert.deepEqual(calls.at(-1), ["layout.show", { id: "prs" }]);
  } finally { delete globalThis.__herdrStubs; }
});

test("openToday twice at once makes one space", async () => {
  const calls = stubToday({ appearAfter: 3 });
  try {
    await Promise.all([openToday(nap), openToday(nap)]);
    assert.equal(calls.filter((c) => c[0] === "space.new").length, 1);
  } finally { delete globalThis.__herdrStubs; }
});

test("openToday with Today open: shows it; a toast offers a refresh only when its agent is idle; never types", async () => {
  const today = { id: "T", name: "Today", machine: null };
  let calls = stubToday({ spaces: [today], agents: [{ space: "T", app: "claude-code", status: "working", address: "t9" }] });
  try {
    assert.equal(await openToday(nap), "shown");
    assert.deepEqual(calls[0], ["space.select", { id: "T" }]);
    assert.ok(calls.some((c) => c[0] === "layout.show"));
    assert.ok(!calls.some((c) => c[0] === "notify" || c[0] === "exec"));
  } finally { delete globalThis.__herdrStubs; }
  calls = stubToday({ spaces: [today], agents: [{ space: "T", app: "claude-code", status: "idle", address: "t9" }] });
  try {
    assert.equal(await openToday(nap), "asked");
    const n = calls.find((c) => c[0] === "notify")[1];
    assert.equal(n.title, "Refresh your catch-up?");
    assert.deepEqual(n.action, { name: "today.refresh" });
    assert.ok(!calls.some((c) => c[0] === "exec"));
  } finally { delete globalThis.__herdrStubs; }
});

test("openToday ignores a Today on another machine", async () => {
  const calls = stubToday({ spaces: [{ id: "R", name: "Today", machine: "wyvern" }] });
  try {
    assert.equal(await openToday(nap), "opened");
    assert.equal(calls[0][0], "space.new");
  } finally { delete globalThis.__herdrStubs; }
});

test("refreshToday types the prompt into an idle Today agent only", async () => {
  const today = { id: "T", name: "Today", machine: null };
  let calls = stubToday({ spaces: [today], agents: [{ space: "T", app: "claude-code", status: "idle", address: "t9" }] });
  try {
    assert.equal(await refreshToday(), "sent");
    assert.deepEqual(calls.find((c) => c[0] === "exec").slice(1), ["hc", ["send", "--if", "idle", "t9", C.DEFAULT_TODAY_PROMPT]]);
  } finally { delete globalThis.__herdrStubs; }
  calls = stubToday({ spaces: [today], agents: [{ space: "T", app: "claude-code", status: "working", address: "t9" }] });
  try { assert.equal(await refreshToday(), "busy"); assert.ok(!calls.some((c) => c[0] === "exec")); } finally { delete globalThis.__herdrStubs; }
  calls = stubToday();
  try { assert.equal(await refreshToday(), "none"); } finally { delete globalThis.__herdrStubs; }
});

// Task 3: mods/nudge/tick.js.
const { nudgeTick } = await import("../../mods/nudge/tick.js");

function stubNudge({ agents = [], active = false, platform = "macos", settings = "{}" } = {}) {
  const calls = [];
  globalThis.__herdrStubs = {
    appHome: () => "/app", home: () => "/Users/u", readTextFile: async () => settings,
    agents: () => agents, window: () => ({ platform, active, visible: true }),
    notify: (n) => { calls.push(["notify", n]); return "n"; },
    setBadge: (t) => { calls.push(["badge", t]); return null; },
    exec: async (cmd, args) => { calls.push(["exec", cmd, args]); return { code: 0, stdout: "", stderr: "" }; },
  };
  return calls;
}

// Final review: the Dock badge belongs to space-agents (a live count of blocked agents); the nudge never sets it.
test("nudgeTick: a long wait while away → one toast (click goes to it), one Mac notification, no badge", async () => {
  const a = ag({ since: Date.now() - 11 * 60000 });
  let calls = stubNudge({ agents: [a] });
  let state;
  try {
    state = await nudgeTick({ told: [], badge: undefined }, Date.now());
    const n = calls.find((c) => c[0] === "notify")[1];
    assert.match(n.title, /^PR #102: waiting for you 11 min$/);
    assert.deepEqual(n.action, { name: "pane.focus", args: { pane: "p4" } });
    assert.equal(n.level, "warning");
    const e = calls.find((c) => c[0] === "exec");
    assert.equal(e[1], "osascript");
    assert.deepEqual(e[2], C.osascriptArgs(n.title, n.body));
    assert.ok(!calls.some((c) => c[0] === "badge"));
  } finally { delete globalThis.__herdrStubs; }
  calls = stubNudge({ agents: [a] });
  try {
    state = await nudgeTick(state, Date.now());
    assert.ok(!calls.some((c) => c[0] === "notify" || c[0] === "exec"));
  } finally { delete globalThis.__herdrStubs; }
  calls = stubNudge({ agents: [] });
  try {
    state = await nudgeTick(state, Date.now());
    assert.deepEqual(calls, []);
  } finally { delete globalThis.__herdrStubs; }
});

test("nudgeTick: window active → nothing; Linux → no osascript; nudge_minutes 0 → nothing", async () => {
  const a = ag({ since: Date.now() - 11 * 60000 });
  let calls = stubNudge({ agents: [a], active: true });
  try {
    await nudgeTick({ told: [] }, Date.now());
    assert.deepEqual(calls, []);
  } finally { delete globalThis.__herdrStubs; }
  calls = stubNudge({ agents: [a], platform: "linux" });
  try {
    await nudgeTick({ told: [] }, Date.now());
    assert.ok(calls.some((c) => c[0] === "notify"));
    assert.ok(!calls.some((c) => c[0] === "exec"));
  } finally { delete globalThis.__herdrStubs; }
  calls = stubNudge({ agents: [a], settings: JSON.stringify({ nudge_minutes: 0 }) });
  try {
    await nudgeTick({ told: [] }, Date.now());
    assert.deepEqual(calls, []);
  } finally { delete globalThis.__herdrStubs; }
});

// Final review: ⌘B and zen hide the sidebar, and a hidden block gets no commands: the two blocks live outside it.
test("layout: the today and nudge blocks are children of the root row, never inside a block a key hides", async () => {
  const { readFileSync } = await import("node:fs");
  const root = JSON.parse(readFileSync(new URL("../../layouts/workbench.json", import.meta.url), "utf8"));
  const top = root.children.map((c) => c.id);
  assert.ok(top.includes("today") && top.includes("nudge"), top.join(","));
  const inside = (n) => (n.children ?? []).some((c) => c.id === "today" || c.id === "nudge" || inside(c));
  assert.ok(!root.children.filter((c) => c.children).some(inside));
});
