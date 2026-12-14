// The balena device list for the picker: `balena device list --json` through a login shell (balena is in
// /usr/local/bin), cached 5 minutes in the shared realm so the link handler (mods/edge-link) sees it too.
import { exec, shared, setShared } from "herdr";
import { parseDevices } from "./lib/edge.js";

// The JSON array in balena's output, after anything a login profile printed first; null when there is none.
function jsonArray(out) {
  const s = String(out ?? ""), i = s.indexOf("[");
  if (i < 0) return null;
  try { const v = JSON.parse(s.slice(i)); return Array.isArray(v) ? v : null; } catch { return null; }
}

export const CACHE_KEY = "edge.devices";
export const FRESH = 5 * 60 * 1000;
const LIMIT = 20000;

// { devices, at, error }: error null, "login" (balena login needed), "missing" (no balena), "timeout", "parse"
// (output that isn't a device list; not cached), or
// balena's own last line. On an error the cached devices (if any) are still given.
export async function readDevices({ force = false } = {}) {
  const cache = shared(CACHE_KEY);
  const cached = cache && Array.isArray(cache.devices) ? cache : null;
  if (!force && cached && Date.now() - (cached.at ?? 0) < FRESH) return { devices: cached.devices, at: cached.at, error: null };
  const fail = (error) => ({ devices: cached?.devices ?? [], at: cached?.at ?? 0, error });
  let r;
  try {
    r = await exec("/bin/zsh", ["-lc", "balena device list --json"], { timeout: LIMIT });
  } catch (e) {
    return fail(/time/i.test(String(e?.message ?? e)) ? "timeout" : String(e?.message ?? e));
  }
  if (r?.code !== 0) {
    const err = `${r?.stderr ?? ""}`;
    if (/login required|balena login|unauthori[sz]ed/i.test(err)) return fail("login");
    if (r?.code === 127 || /command not found/i.test(err)) return fail("missing");
    if (r?.code === 124 || r?.code === -1) return fail("timeout");
    return fail(err.trim().split("\n").pop() || `balena exited ${r?.code}`);
  }
  const raw = jsonArray(r.stdout);
  if (!raw) return fail("parse");
  const devices = parseDevices(raw);
  const at = Date.now();
  setShared(CACHE_KEY, { at, devices });
  return { devices, at, error: null };
}
