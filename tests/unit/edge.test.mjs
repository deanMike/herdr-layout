// lib/edge.js: the edge cockpit's device list, prompt, links and space (plan 2026-12-14-edge-cockpit).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDevices, filterDevices, uuidQuery, deviceByUuid, edgePrompt, DEFAULT_EDGE_PROMPT, dashboardUuid, spaceName } from "../../lib/edge.js";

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
