// ⌘-click (Ctrl-click elsewhere) on a balena dashboard device link (https://dashboard.balena-cloud.com/devices/<uuid>/…)
// opens that device's space (lib/edge.js openEdge), as ⏎ in the edge picker does. Any other link goes on ("pass").
// The device's name comes from the picker's cache, else from `balena device <uuid> --json`, else its short UUID.
// Declared in mod.json's link_handlers, turned on by the layout's link_handlers.
import { exec, shared } from "herdr";
import { dashboardUuid, deviceByUuid, parseDevices, openEdge } from "./lib/edge.js";

const CACHE_KEY = "edge.devices"; // mods/edge-picker/devices.js

async function lookUp(uuid) {
  const cached = shared(CACHE_KEY)?.devices ?? [];
  const hit = deviceByUuid(cached, uuid);
  if (hit) return { d: hit, list: cached };
  try {
    const r = await exec("/bin/zsh", ["-lc", 'balena device "$1" --json', "zsh", uuid], { timeout: 15000 });
    if (r?.code === 0) {
      let one = null;
      try { one = JSON.parse(r.stdout); } catch { /* below */ }
      const d = parseDevices(Array.isArray(one) ? one : one ? [one] : [])[0];
      if (d) return { d, list: cached };
    }
  } catch { /* not logged in, no balena, too slow: the short UUID below */ }
  return { d: { uuid, short: uuid.slice(0, 7), name: uuid.slice(0, 7), fleet: "", online: false, lastSeen: null }, list: cached };
}

export async function handleLink({ link }) {
  if (link?.kind !== "url") return "pass";
  const uuid = dashboardUuid(link.url ?? link.raw);
  if (!uuid) return "pass";
  const { d, list } = await lookUp(uuid);
  // No view here, so no cx.sleep: a short sleep process waits for the new space.
  await openEdge(d, list, (ms) => exec("sleep", [String(ms / 1000)]).catch(() => null));
  return "handled";
}
