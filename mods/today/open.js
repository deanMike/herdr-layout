// ⌘⇧T: the Today space. Made once (its Claude given the catch-up prompt, the PR board shown beside it); when it
// exists, shown, and if its Claude is idle a toast offers a refresh. The prompt is typed again only by that
// toast's click (today.refresh), never by itself.
import { spaces, agents, run, notify, exec } from "herdr";
import { todaySpace, todayAgent, todayPrompt } from "./lib/catchup.js";
import { readSettings, codeDir } from "./lib/settings.js";

let opening = null; // one open at a time: a second ⌘⇧T while the first waits gets the same answer

// sleep: the view's cx.sleep (Herdr's scripts have no setTimeout). "opened" | "shown" | "asked".
export function openToday(sleep) {
  if (!opening) opening = open(sleep).finally(() => { opening = null; });
  return opening;
}

async function open(sleep) {
  const today = todaySpace(spaces());
  if (today) {
    run("space.select", { id: today.id });
    run("layout.show", { id: "prs" });
    if (todayAgent(agents(), today.id)?.status !== "idle") return "shown";
    notify({ title: "Refresh your catch-up?", body: "Click to have Today's Claude catch you up again.", level: "info",
      timeout: 15000, action: { name: "today.refresh" } });
    return "asked";
  }
  const set = await readSettings();
  run("space.new", { name: "Today", folder: await codeDir(), tab: "Today", argv: ["claude", "--remote-control", "Today"], task: todayPrompt(set) });
  for (let i = 0; i < 20 && !todaySpace(spaces()); i++) await sleep(100);
  run("layout.show", { id: "prs" });
  return "opened";
}

// The toast's click: the prompt typed into Today's Claude when it's idle (hc send --if idle). "sent" | "busy" | "none".
export async function refreshToday() {
  const today = todaySpace(spaces());
  const a = today && todayAgent(agents(), today.id);
  if (!a) return "none";
  if (a.status !== "idle") return "busy";
  const r = await exec("hc", ["send", "--if", "idle", a.address, todayPrompt(await readSettings())], { timeout: 10000 }).catch(() => null);
  return r?.code === 0 ? "sent" : "busy";
}
