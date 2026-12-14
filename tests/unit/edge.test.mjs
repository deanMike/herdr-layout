// lib/edge.js: the edge cockpit's device list, prompt, links and space (plan 2026-12-14-edge-cockpit).
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
register("./stub-hooks.mjs", import.meta.url);
const { parseDevices, filterDevices, uuidQuery, deviceByUuid, edgePrompt, DEFAULT_EDGE_PROMPT, dashboardUuid, spaceName } = await import("../../lib/edge.js");

const U1 = "0123abcd4567ef890123abcd4567ef89", U2 = "0123abcdffffffff0000111122223333", U3 = "9999eeee8888dddd7777cccc6666bbbb";
export const FIXTURE = JSON.stringify([
  { uuid: U1, device_name: "lathe-3", is_online: false, last_connectivity_event: "2026-12-14T10:00:00Z" },
  { uuid: U2, device_name: "mill-1", is_online: true, belongs_to__application: [{ app_name: "acme" }] },
  { uuid: U3, device_name: "lathe-3", is_online: true, fleet: "mm/edge" },
]);

test("parseDevices: names, fleets, short UUIDs, online first", () => {
  const d = parseDevices(FIXTURE);
  assert.deepEqual(d.map((x) => x.name), ["lathe-3", "mill-1", "lathe-3"]);
  assert.deepEqual(d.map((x) => x.fleet), ["mm/edge", "acme", ""]);
  assert.equal(d[0].short, "9999eee");
  assert.equal(d[2].online, false);
  assert.equal(d[2].lastSeen, Date.parse("2026-12-14T10:00:00Z"));
  assert.equal(d[0].lastSeen, null);
});

test("parseDevices: bad JSON is no devices", () => { assert.deepEqual(parseDevices("not json"), []); });

test("filterDevices: by fleet (any case) and by a UUID fragment", () => {
  const d = parseDevices(FIXTURE);
  assert.deepEqual(filterDevices(d, "ACME").map((x) => x.name), ["mill-1"]);
  assert.deepEqual(filterDevices(d, "eeee8888").map((x) => x.uuid), [U3]);
  assert.equal(filterDevices(d, "").length, 3);
});

test("uuidQuery: 7+ hex characters", () => {
  assert.equal(uuidQuery("  ABCDEF1 "), "abcdef1");
  assert.equal(uuidQuery("abc"), null);
  assert.equal(uuidQuery("lathe-3"), null);
});

test("deviceByUuid: one match, or none when the prefix is shared", () => {
  const d = parseDevices(FIXTURE);
  assert.equal(deviceByUuid(d, "0123abcd"), null);
  assert.equal(deviceByUuid(d, "0123abcdf").uuid, U2);
  assert.equal(deviceByUuid(d, "aaaaaaa"), null);
});

test("edgePrompt: placeholders filled, unknown ones kept, empty is the default", () => {
  const d = parseDevices(FIXTURE)[1];
  assert.equal(edgePrompt("{name} in {fleet}: {uuid} {other}", d), `mill-1 in acme: ${U2} {other}`);
  for (const t of ["", null, undefined]) {
    const p = edgePrompt(t, d);
    assert.match(p, new RegExp(U2));
    assert.match(p, /mm-edge-tools/);
  }
  assert.match(DEFAULT_EDGE_PROMPT, /\{uuid\}/);
});

test("dashboardUuid: balena dashboard device links only", () => {
  assert.equal(dashboardUuid(`https://dashboard.balena-cloud.com/devices/${U1}/summary`), U1);
  assert.equal(dashboardUuid(`https://dashboard.balena-cloud.com/devices/${U1}`), U1);
  assert.equal(dashboardUuid(`https://example.com/devices/${U1}`), null);
  assert.equal(dashboardUuid("https://dashboard.balena-cloud.com/fleets/123"), null);
});

// Final review: the name must tell same-named devices apart with or without a list (the link handler may have none).
test("spaceName: the device's name and short UUID, whatever list is known", () => {
  const d = parseDevices(FIXTURE);
  assert.equal(spaceName(d[1]), "edge: mill-1 · 0123abc");
  assert.equal(spaceName(d[0]), "edge: lathe-3 · 9999eee");
  assert.equal(spaceName(d[2]), "edge: lathe-3 · 0123abc");
  assert.notEqual(spaceName(d[0]), spaceName(d[2]));
  assert.equal(spaceName({ uuid: "abcdef1234", short: "abcdef1", name: "abcdef1" }), "edge: abcdef1");
});

// Task 2: openEdge and deviceCommands (herdr stubbed).
const { openEdge, deviceCommands } = await import("../../lib/edge.js");

function stubHerdr({ existing = [], settings = "{}", appearAfter = 0 } = {}) {
  const calls = [], list = [...existing];
  let reads = 0;
  globalThis.__herdrStubs = {
    home: () => "/Users/u", appHome: () => "/app",
    readTextFile: async () => { if (settings instanceof Error) throw settings; return settings; },
    spaces: () => { reads++; return reads > appearAfter ? list : list.filter((s) => s.id !== "new"); },
    run: (name, args) => { calls.push([name, args]); if (name === "space.new") list.push({ id: "new", name: args.name }); return null; },
    sleep: undefined,
  };
  return calls;
}

test("openEdge focuses the device's space when it is open", async () => {
  const d = parseDevices(FIXTURE)[1];
  const calls = stubHerdr({ existing: [{ id: "s9", name: "edge: mill-1 · 0123abc", machine: null }] });
  try {
    assert.equal(await openEdge(d), "focused");
    assert.deepEqual(calls, [["space.select", { id: "s9" }]]);
  } finally { delete globalThis.__herdrStubs; }
});

test("openEdge builds the space: Claude primed, then the Device tab with summary and logs", async () => {
  const d = parseDevices(FIXTURE)[1];
  const calls = stubHerdr({ settings: JSON.stringify({ edge_prompt: "look at {name}" }) });
  try {
    assert.equal(await openEdge(d), "opened");
    const c = deviceCommands(d);
    assert.deepEqual(calls[0], ["space.new", { name: "edge: mill-1 · 0123abc", folder: "/Users/u/Code", tab: "Claude", argv: c.claude, task: "look at mill-1" }]);
    assert.deepEqual(calls[1], ["tab.new", { space: "new", name: "Device", argv: c.summary }]);
    assert.deepEqual(calls[2], ["terminal.open", { argv: c.logs, place: "right" }]);
    assert.equal(calls.length, 3);
  } finally { delete globalThis.__herdrStubs; }
});

test("openEdge waits for the new space to appear before adding the Device tab", async () => {
  const d = parseDevices(FIXTURE)[1];
  const calls = stubHerdr({ appearAfter: 3 });
  try {
    assert.equal(await openEdge(d), "opened");
    assert.equal(calls[1][0], "tab.new");
  } finally { delete globalThis.__herdrStubs; }
});

test("deviceCommands: argv only, the name one element, SSH only printed", () => {
  const d = { uuid: "abcdef0123456789", short: "abcdef0", name: `it's "x"; $y`, fleet: "", online: true, lastSeen: null };
  const c = deviceCommands(d);
  // Final review: the device's Claude asks before every command, whatever mode the owner's Claude runs in.
  assert.deepEqual(c.claude, ["claude", "--permission-mode", "manual", "--remote-control", `edge: it's "x"; $y`]);
  // The logs pane stays when balena stops (not logged in, device gone): a shell, with the command to follow again.
  assert.deepEqual(c.logs.slice(0, 2), ["/bin/zsh", "-lc"]);
  assert.deepEqual(c.logs.slice(3), ["zsh", d.uuid]);
  assert.match(c.logs[2], /^balena device logs "\$1" --tail; /);
  assert.match(c.logs[2], /exec zsh -l$/);
  assert.equal(c.summary[0], "/bin/zsh");
  assert.equal(c.summary.at(-1), d.uuid);
  const script = c.summary[2];
  assert.match(script, /balena device "\$1"/);
  assert.match(script, /SSH \(not opened\): balena device ssh \$1/);
  assert.match(script, /exec zsh -l/);
  assert.doesNotMatch(script.replace(/echo[^\n;]*/g, ""), /ssh/);
  assert.ok(!c.summary.join(" ").includes(d.name));
});

test("openEdge with no settings (or unreadable) uses the default prompt", async () => {
  const d = parseDevices(FIXTURE)[1];
  for (const settings of [null, new Error("gone")]) {
    const calls = stubHerdr({ settings });
    try {
      await openEdge(d);
      assert.equal(calls[0][1].task, edgePrompt(null, d));
    } finally { delete globalThis.__herdrStubs; }
  }
});

// Task 3: readDevices (mods/edge-picker/devices.js), cache in the shared realm ("edge.devices").
const { readDevices, CACHE_KEY } = await import("../../mods/edge-picker/devices.js");

function stubRead(result, cache = undefined) {
  const store = { [CACHE_KEY]: cache }, calls = [];
  globalThis.__herdrStubs = {
    shared: (k) => store[k], setShared: (k, v) => { store[k] = v; },
    exec: async (...a) => { calls.push(a); if (result instanceof Error) throw result; return result; },
  };
  return { store, calls };
}

test("readDevices: a good read gives devices and fills the cache", async () => {
  const { store, calls } = stubRead({ code: 0, stdout: FIXTURE, stderr: "" });
  try {
    const r = await readDevices();
    assert.equal(r.error, null);
    assert.equal(r.devices.length, 3);
    assert.equal(store[CACHE_KEY].devices.length, 3);
    assert.deepEqual(calls[0].slice(0, 2), ["/bin/zsh", ["-lc", "balena device list --json"]]);
  } finally { delete globalThis.__herdrStubs; }
});

test("readDevices: a cache under 5 minutes is used; force reads again", async () => {
  const cache = { at: Date.now() - 60000, devices: parseDevices(FIXTURE) };
  const { calls } = stubRead({ code: 0, stdout: "[]", stderr: "" }, cache);
  try {
    assert.equal((await readDevices()).devices.length, 3);
    assert.equal(calls.length, 0);
    await readDevices({ force: true });
    assert.equal(calls.length, 1);
  } finally { delete globalThis.__herdrStubs; }
});

test("readDevices: not logged in, missing, timeout — named, the cache kept", async () => {
  const cache = { at: Date.now() - 3600000, devices: parseDevices(FIXTURE) };
  const cases = [
    [{ code: 1, stdout: "", stderr: "Login required: use the “balena login” command to log in." }, "login"],
    [{ code: 127, stdout: "", stderr: "zsh:1: command not found: balena" }, "missing"],
    [new Error("timed out after 20000ms"), "timeout"],
  ];
  for (const [res, error] of cases) {
    stubRead(res, cache);
    try {
      const r = await readDevices();
      assert.equal(r.error, error);
      assert.equal(r.devices.length, 3);
    } finally { delete globalThis.__herdrStubs; }
  }
  stubRead({ code: 1, stdout: "", stderr: "Login required" });
  try { assert.deepEqual((await readDevices()).devices, []); } finally { delete globalThis.__herdrStubs; }
});

// Herdr's script engine has no setTimeout: openEdge waits with the sleep it is given (the view's cx.sleep).
test("openEdge waits with the given sleep, not setTimeout", async () => {
  const d = parseDevices(FIXTURE)[1];
  const calls = stubHerdr({ appearAfter: 3 });
  const slept = [];
  const saved = globalThis.setTimeout;
  globalThis.setTimeout = () => { throw new Error("no setTimeout in Herdr"); };
  try {
    assert.equal(await openEdge(d, [], async (ms) => { slept.push(ms); }), "opened");
    assert.ok(slept.length >= 1 && slept.every((ms) => ms === 100));
    assert.equal(calls[1][0], "tab.new");
  } finally { globalThis.setTimeout = saved; delete globalThis.__herdrStubs; }
});

// Task 4: mods/edge-link/link.js.
const { handleLink } = await import("../../mods/edge-link/link.js");
const click = (url) => ({ link: { kind: "url", raw: url, url }, source: { terminal: "t1", machine: null, cwd: null, pane: null, tab: null, space: null } });

function stubLink({ cache, balena }) {
  const calls = [], list = [];
  globalThis.__herdrStubs = {
    home: () => "/Users/u", appHome: () => "/app", readTextFile: async () => "{}",
    shared: (k) => (k === "edge.devices" ? cache : undefined),
    spaces: () => list,
    run: (name, args) => { calls.push([name, args]); if (name === "space.new") list.push({ id: "new", name: args.name }); return null; },
    exec: async (cmd, args) => {
      if (cmd === "sleep") return { code: 0, stdout: "", stderr: "" };
      calls.push(["exec", args]);
      if (balena instanceof Error) throw balena;
      return balena ?? { code: 1, stdout: "", stderr: "Login required" };
    },
  };
  return calls;
}

test("edge-link passes on files and other URLs", async () => {
  const calls = stubLink({});
  try {
    assert.equal(await handleLink({ link: { kind: "file", raw: "x.js", path: "/x.js" }, source: {} }), "pass");
    assert.equal(await handleLink(click("https://example.com/devices/0123abcd")), "pass");
    assert.equal(await handleLink(click("https://dashboard.balena-cloud.com/fleets/1")), "pass");
    assert.equal(calls.length, 0);
  } finally { delete globalThis.__herdrStubs; }
});

test("edge-link opens a cached device by its dashboard link", async () => {
  const devices = parseDevices(FIXTURE);
  const calls = stubLink({ cache: { at: Date.now(), devices } });
  try {
    assert.equal(await handleLink(click(`https://dashboard.balena-cloud.com/devices/${U2}/summary`)), "handled");
    assert.deepEqual(calls.find((c) => c[0] === "space.new")[1].name, "edge: mill-1 · 0123abc");
    assert.ok(!calls.some((c) => c[0] === "exec"));
  } finally { delete globalThis.__herdrStubs; }
});

test("edge-link: a device not in the cache is named by balena, else by its short UUID", async () => {
  const one = { uuid: U1, device_name: "lathe-9", is_online: true, belongs_to__application: [{ app_name: "acme" }] };
  let calls = stubLink({ balena: { code: 0, stdout: JSON.stringify(one), stderr: "" } });
  try {
    assert.equal(await handleLink(click(`https://dashboard.balena-cloud.com/devices/${U1}`)), "handled");
    assert.equal(calls.find((c) => c[0] === "space.new")[1].name, "edge: lathe-9 · 0123abc");
    assert.deepEqual(calls.find((c) => c[0] === "exec")[1], ["-lc", 'balena device "$1" --json', "zsh", U1]);
  } finally { delete globalThis.__herdrStubs; }
  for (const balena of [undefined, new Error("timed out")]) {
    calls = stubLink({ balena });
    try {
      assert.equal(await handleLink(click(`https://dashboard.balena-cloud.com/devices/${U1}/logs`)), "handled");
      assert.equal(calls.find((c) => c[0] === "space.new")[1].name, "edge: 0123abc");
    } finally { delete globalThis.__herdrStubs; }
  }
});

// Final review fixes.
test("openEdge twice at once makes one space (a double ⏎ or ⌘-click)", async () => {
  const d = parseDevices(FIXTURE)[1];
  const calls = stubHerdr({ appearAfter: 4 });
  try {
    const sleep = async () => {};
    await Promise.all([openEdge(d, [], sleep), openEdge(d, [], sleep)]);
    assert.equal(calls.filter((c) => c[0] === "space.new").length, 1);
    assert.equal(calls.filter((c) => c[0] === "tab.new").length, 1);
  } finally { delete globalThis.__herdrStubs; }
});

test("openEdge ignores a same-named space on another machine", async () => {
  const d = parseDevices(FIXTURE)[1];
  const calls = stubHerdr({ existing: [{ id: "far", name: "edge: mill-1 · 0123abc", machine: "wyvern" }] });
  try {
    assert.equal(await openEdge(d, [], async () => {}), "opened");
    assert.equal(calls[0][0], "space.new");
  } finally { delete globalThis.__herdrStubs; }
});

test("readDevices: output that isn't JSON is an error in words, not 'no devices', and isn't cached", async () => {
  const { store } = stubRead({ code: 0, stdout: "Welcome to zsh\nnot json", stderr: "" });
  try {
    const r = await readDevices();
    assert.equal(r.error, "parse");
    assert.equal(store[CACHE_KEY], undefined);
  } finally { delete globalThis.__herdrStubs; }
  stubRead({ code: 0, stdout: "profile says hi\n" + FIXTURE, stderr: "" });
  try { assert.equal((await readDevices()).devices.length, 3); } finally { delete globalThis.__herdrStubs; }
});
