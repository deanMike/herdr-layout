// Copied from lib/edge.js by lib/sync.mjs: edit it there, then run `node lib/sync.mjs`.
// The edge cockpit (spec 2026-12-07 §4): balena devices for the picker (mods/edge-picker) and dashboard links
// (mods/edge-link), and one space per device: a Claude primed with the mm-edge-tools skills, the device's summary
// and live logs. Nothing here runs anything on a device: SSH is printed as text for the owner to type.
import { run, spaces } from "herdr";
import { readSettings, codeDir } from "./settings.js";

// The first message of the device's Claude (`edge_prompt` in data/workbench.json overrides it; {uuid} {name} {fleet}).
export const DEFAULT_EDGE_PROMPT = "We're looking at the balena edge device {name} (fleet {fleet}, UUID {uuid}). "
  + "Use the mm-edge-tools skills. Ask me before connecting to the device, opening a tunnel or running anything on it. "
  + "When you name a device, print it as its dashboard link, https://dashboard.balena-cloud.com/devices/<uuid>/summary.";

const HEX = /^[0-9a-f]+$/;

function fleetOf(x) {
  const f = x?.fleet;
  if (typeof f === "string" && f) return f;
  if (f && typeof f === "object") return String(f.slug ?? f.app_name ?? "");
  const a = x?.belongs_to__application;
  const app = Array.isArray(a) ? a[0] : a;
  return app && typeof app === "object" ? String(app.slug ?? app.app_name ?? "") : "";
}

// `balena device list --json` (a string or the parsed array) → devices, online first, then by name.
export function parseDevices(json) {
  let raw = json;
  if (typeof raw === "string") { try { raw = JSON.parse(raw); } catch { return []; } }
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const x of raw) {
    const uuid = String(x?.uuid ?? "").toLowerCase();
    if (!uuid || !HEX.test(uuid)) continue;
    const short = uuid.slice(0, 7);
    const t = Date.parse(x?.last_connectivity_event ?? "");
    out.push({ uuid, short, name: String(x?.device_name ?? x?.name ?? "") || short, fleet: fleetOf(x),
      online: x?.is_online === true, lastSeen: Number.isFinite(t) ? t : null });
  }
  return out.sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name));
}

export function filterDevices(list, q) {
  const s = String(q ?? "").trim().toLowerCase();
  if (!s) return list;
  return list.filter((d) => d.name.toLowerCase().includes(s) || d.fleet.toLowerCase().includes(s) || d.uuid.includes(s));
}

// A pasted UUID (7 to 62 hex characters), lowercase; else null.
export function uuidQuery(q) {
  const s = String(q ?? "").trim().toLowerCase();
  return s.length >= 7 && s.length <= 62 && HEX.test(s) ? s : null;
}

// The one device whose UUID starts with hex; null when none, or more than one.
export function deviceByUuid(list, hex) {
  const m = (list ?? []).filter((d) => d.uuid.startsWith(hex));
  return m.length === 1 ? m[0] : null;
}

export function edgePrompt(template, d) {
  const t = typeof template === "string" && template.trim() ? template : DEFAULT_EDGE_PROMPT;
  const v = { uuid: d.uuid, name: d.name, fleet: d.fleet || "unknown" };
  return t.replace(/\{(uuid|name|fleet)\}/g, (_, k) => v[k]);
}

// The device UUID in a balena dashboard link (https://dashboard.balena-cloud.com/devices/<uuid>/…), else null.
export function dashboardUuid(url) {
  const m = /^https?:\/\/dashboard\.balena-cloud\.com\/devices\/([0-9a-fA-F]{7,62})(?:[/?#]|$)/.exec(String(url ?? ""));
  return m ? m[1].toLowerCase() : null;
}

// "edge: <name> · <short UUID>": unique per device whatever list is known (two fleets can name devices alike).
// list: kept for callers; the name no longer depends on it.
export function spaceName(d, _list = []) {
  return d.name === d.short ? `edge: ${d.short}` : `edge: ${d.name} · ${d.short}`;
}

// What the device's space runs, as argv (a device's name or fleet never reaches a shell; the UUID is $1).
export function deviceCommands(d) {
  return {
    // manual: the device's Claude asks before each command, whatever mode the owner's Claude runs in (anti-goal).
    claude: ["claude", "--permission-mode", "manual", "--remote-control", `edge: ${d.name}`],
    summary: ["/bin/zsh", "-lc", 'balena device "$1"; echo; echo "SSH (not opened): balena device ssh $1"; exec zsh -l', "zsh", d.uuid],
    logs: ["/bin/zsh", "-lc", 'balena device logs "$1" --tail; echo; echo "Logs stopped. To follow again: balena device logs $1 --tail"; exec zsh -l', "zsh", d.uuid],
  };
}

// The device's space: focused when open (by name), else made in the code folder with the Claude tab (its first
// message edge_prompt) and a Device tab, the summary left and the live logs right. list: the devices known, so a
// name two devices share gets the fleet. sleep: the view's cx.sleep (Herdr's scripts have no setTimeout).
// "focused" | "opened".
export async function openEdge(d, list = [], sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
  const name = spaceName(d, list);
  const here = (s) => s.name === name && (s.machine ?? null) === null; // this computer's, not a machine's
  const open = (spaces() ?? []).find(here);
  if (open) { run("space.select", { id: open.id }); return "focused"; }
  // One opening per device at a time: a second ⏎ or ⌘-click while the first waits makes no second space.
  if (OPENING.has(name)) return "focused";
  OPENING.add(name);
  try { return await build(d, name, here, sleep); } finally { OPENING.delete(name); }
}

const OPENING = new Set();

async function build(d, name, here, sleep) {
  const set = await readSettings();
  const c = deviceCommands(d);
  run("space.new", { name, folder: await codeDir(), tab: "Claude", argv: c.claude, task: edgePrompt(set.edge_prompt, d) });
  let made = null;
  for (let i = 0; i < 20 && !made; i++) {
    made = (spaces() ?? []).find(here) ?? null;
    if (!made) await sleep(100);
  }
  if (!made) return "opened"; // no Device tab when the space can't be found; the Claude tab is there
  run("tab.new", { space: made.id, name: "Device", argv: c.summary });
  run("terminal.open", { argv: c.logs, place: "right" });
  return "opened";
}
