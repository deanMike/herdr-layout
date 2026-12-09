// pr-pulse: a PR's agent tab lights up when the PR gets new activity. No view: a zero-size block in the layout.
// For each PR in the PR board's queue that has an agent tab, it keeps one `pr-watch watch owner/repo#N
// --until-event` running (pr-watch: ~/Code/agent-tools/pr-watch/run, or the `pr_watch` setting), with its own
// state folder, so it never fights a pr-watch you run by hand. On an event it posts a toast (a click goes to the
// tab's agent) and marks that agent unread in the agents list. It never types into an agent.
import { View, div } from "gpui-kit";
import { checking, exec, notify, shared, setShared, appHome } from "herdr";
import { lastQueue, prTab, readQueue } from "./lib/prflow.js";
import { readSettings, settingPath } from "./lib/settings.js";
import { watchedTabs, changes, eventText, ended, backoff } from "./pulse.js";

const TICK = 30000; // how often the tabs are looked at
const RUN_MAX = 30 * 60000; // a watch runs at most this long, then starts again (a tab closed meanwhile stops it)
const QUEUE_EVERY = 10 * 60000; // the queue is read here only when the board hasn't read it for this long

// The queue's PR keys: the board's last read, else one of our own, at most every QUEUE_EVERY.
let ownRead = 0;
async function queueKeys() {
  let q = lastQueue();
  if ((!q || Date.now() - (q.at ?? 0) > QUEUE_EVERY) && Date.now() - ownRead > QUEUE_EVERY) {
    ownRead = Date.now();
    const r = await readQueue().catch(() => null);
    if (r && !r.error) q = r;
  }
  return (q?.data?.sections ?? []).flatMap((s) => s.items ?? []).map((it) => it.key).filter(Boolean);
}

async function prWatch() {
  return settingPath((await readSettings()).pr_watch) ?? settingPath("~/Code/agent-tools/pr-watch/run");
}

// Marks the tab's agent unread, as the agents list's row menu does (space-agents: agents.unread).
function markUnread(terminal) {
  setShared("agents.unread", { ...(shared("agents.unread") ?? {}), [terminal]: { left: false } });
}

export default class PrPulse extends View {
  init(_props, cx) {
    this.watching = new Map(); // key -> { stopped }
    if (checking()) return;
    cx.spawn((cx) => this.tick(cx));
    cx.timer.every(TICK, (cx) => { cx.spawn((cx) => this.tick(cx)); });
  }

  async tick(cx) {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const tabs = watchedTabs(await queueKeys(), (key) => prTab(key));
      const { start, stop } = changes(new Set(this.watching.keys()), tabs);
      for (const key of stop) { this.watching.get(key).stopped = true; this.watching.delete(key); }
      for (const w of start) {
        const state = { stopped: false, ...w };
        this.watching.set(w.key, state);
        cx.spawn((cx) => this.watch(cx, state));
      }
      // A tab that moved or got a new agent: the running watch alerts the one there now.
      for (const t of tabs) Object.assign(this.watching.get(t.key) ?? {}, { tab: t.tab, terminal: t.terminal });
    } finally { this.ticking = false; }
  }

  // One PR: pr-watch until an event, the event shown, again; until the tab goes or the PR ends.
  async watch(cx, w) {
    const dir = `${appHome()}/data/pr-pulse/pr-watch`;
    let failures = 0;
    while (!w.stopped) {
      const bin = await prWatch();
      const r = await exec("/usr/bin/env", [`PR_WATCH_STATE_DIR=${dir}`, bin, "watch", w.ref, "--until-event"], { timeout: RUN_MAX })
        .catch((e) => ({ code: -1, stdout: "", stderr: String(e?.message ?? e) }));
      if (w.stopped) return;
      const lines = (r.stdout ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
      const events = lines.filter((l) => eventText(w.short, l));
      if (!events.length && r.code !== 0) {
        // pr-watch missing, gh failing (exit 3), or the run timed out: wait longer each time it keeps failing.
        failures += 1;
        await cx.sleep(backoff(failures));
        continue;
      }
      failures = 0;
      for (const line of events) {
        const e = eventText(w.short, line);
        notify({ title: e.title, body: e.body, level: "info", timeout: 12000, action: { name: "agent.focus", args: { terminal: w.terminal } } });
        if (w.terminal) markUnread(w.terminal);
      }
      if (lines.some(ended)) { w.stopped = true; this.watching.delete(w.key); return; }
      await cx.sleep(2000);
    }
  }

  render() { return div(); }
}
