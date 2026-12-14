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

test("spaceName: the fleet joins the name only when another device shares it", () => {
  const d = parseDevices(FIXTURE);
  assert.equal(spaceName(d[1], d), "edge: mill-1");
  assert.equal(spaceName(d[0], d), "edge: lathe-3 (mm/edge)");
  assert.equal(spaceName(d[2], d), "edge: lathe-3 (0123abc)"); // no fleet: the short UUID tells them apart
  assert.equal(spaceName(d[0]), "edge: lathe-3");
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
  const calls = stubHerdr({ existing: [{ id: "s9", name: "edge: mill-1" }] });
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
    assert.deepEqual(calls[0], ["space.new", { name: "edge: mill-1", folder: "/Users/u/Code", tab: "Claude", argv: c.claude, task: "look at mill-1" }]);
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
  assert.deepEqual(c.claude, ["claude", "--remote-control", `edge: it's "x"; $y`]);
  assert.deepEqual(c.logs, ["/bin/zsh", "-lc", 'balena device logs "$1" --tail', "zsh", d.uuid]);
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
