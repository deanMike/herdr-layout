// One look at the agents (every 30 s, main.js): an agent blocked for nudge_minutes while the Herdr window isn't
// active gets one notification for that wait (a toast whose click goes to it, and a Mac notification for when
// Herdr is hidden). The Dock badge stays space-agents' (its live count of blocked agents). Nothing leaves the Mac.
import { agents, window, notify, exec } from "herdr";
import { nudgeMinutes, nudgeStep, nudgeText, osascriptArgs } from "./lib/catchup.js";
import { readSettings } from "./lib/settings.js";

// state: { told: spell keys already told }. Returns the next state.
export async function nudgeTick(state, now) {
  const minutes = nudgeMinutes(await readSettings());
  if (minutes == null) return { told: [] };
  const w = window();
  const step = nudgeStep(agents(), state, now, minutes, w?.active === true);
  for (const a of step.tell) {
    const { title, body } = nudgeText(a, now);
    notify({ title, body, level: "warning", action: { name: "pane.focus", args: { pane: a.pane } } });
    if (w?.platform === "macos" || !w) await exec("osascript", osascriptArgs(title, body), { timeout: 5000 }).catch(() => null);
  }
  return step.state;
}
