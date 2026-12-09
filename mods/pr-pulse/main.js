// pr-pulse: a PR's agent tab lights up when the PR gets new activity. No view: a zero-size block in the layout.
// For each PR in the PR board's queue that has an agent tab, it asks `pr-watch watch owner/repo#N --once` every
// two minutes what's new (pr-watch: ~/Code/agent-tools/pr-watch/run, or the `pr_watch` setting), with its own
// state folder, so it never fights a pr-watch you run by hand. New activity posts one toast per poll (a click goes
// to the tab's agent) and marks that agent unread in the agents list. It never types into an agent. A PR that
// merged or closed isn't asked about again; a watch that keeps failing says so once.
import { View, div } from "gpui-kit";
import { checking, exec, notify, shared, setShared, appHome } from "herdr";
import { lastQueue, prTab, readQueue, prflowSetup } from "./lib/prflow.js";
import { readSettings, settingPath } from "./lib/settings.js";
import { watchedTabs, changes, summarize, ended, backoff, cliOf } from "./pulse.js";

const TICK = 30000; // how often the tabs are looked at
const POLL = 120000; // how often each PR is asked about (pr-watch's own interval)
const RUN_MAX = 60000; // one poll's time limit
const TELL_AFTER = 3; // failed polls in a row before saying so

// The queue's PR keys: the board's last read, else one of our own, at most every 10 min.
let ownRead = 0;
async function queueKeys() {
  let q = lastQueue();
  const stale = (at) => Date.now() - (at ?? 0) > 600000;
  if ((!q || stale(q.at)) && stale(ownRead)) {
    ownRead = Date.now();
    const r = await readQueue().catch(() => null);
    if (r && !r.error) q = r;
  }
  return (q?.data?.sections ?? []).flatMap((s) => s.items ?? []).map((it) => it.key).filter(Boolean);
}

// How to run pr-watch: node (found as the PR board finds it) on its cli.mjs, with the login shell's PATH for gh.
let loginPath;
async function command() {
  const bin = settingPath((await readSettings()).pr_watch) ?? settingPath("~/Code/agent-tools/pr-watch/run");
  const s = await prflowSetup();
  if (loginPath === undefined) {
    const r = await exec("/bin/sh", ["-c", 'exec "${SHELL:-/bin/sh}" -ilc \'printf "\\n%s" "$PATH"\''], { timeout: 15000 }).catch(() => null);
    const p = r?.code === 0 ? r.stdout.split("\n").pop().trim() : "";
    loginPath = p.includes("/") ? p : null;
  }
  return { node: s.node ?? "node", cli: cliOf(bin), path: loginPath };
}

// Marks the tab's agent unread, as the agents list's row menu does (space-agents: agents.unread; it shows on an
// idle agent).
function markUnread(terminal) {
  setShared("agents.unread", { ...(shared("agents.unread") ?? {}), [terminal]: { left: false } });
}

export default class PrPulse extends View {
  init(_props, cx) {
    this.watching = new Map(); // key -> watch state
    this.over = new Set(); // keys whose PR merged or closed
    if (checking()) return;
    cx.spawn((cx) => this.tick(cx));
    cx.timer.every(TICK, (cx) => { cx.spawn((cx) => this.tick(cx)); });
  }

  async tick(cx) {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const keys = await queueKeys();
      for (const k of [...this.over]) if (!keys.includes(k)) this.over.delete(k); // gone from the queue: forget it
      const tabs = watchedTabs(keys, (key) => prTab(key));
      const { start, stop } = changes(new Set(this.watching.keys()), tabs, this.over);
      for (const key of stop) { this.watching.get(key).stopped = true; this.watching.delete(key); }
      for (const w of start) {
        const state = { stopped: false, ...w };
        this.watching.set(w.key, state);
        cx.spawn((cx) => this.watch(cx, state));
      }
      // A tab that moved or got a new agent: the watch alerts the one there now.
      for (const t of tabs) Object.assign(this.watching.get(t.key) ?? {}, { tab: t.tab, terminal: t.terminal });
    } finally { this.ticking = false; }
  }

  // One PR: a poll every POLL, until its tab goes or the PR ends.
  async watch(cx, w) {
    const dir = `${appHome()}/data/pr-pulse/pr-watch`;
    let failures = 0;
    while (!w.stopped) {
      const c = await command();
      const env = [`PR_WATCH_STATE_DIR=${dir}`, ...(c.path ? [`PATH=${c.path}`] : [])];
      const r = await exec("/usr/bin/env", [...env, c.node, c.cli, "watch", w.ref, "--once"], { timeout: RUN_MAX })
        .catch((e) => ({ code: -1, stdout: "", stderr: String(e?.message ?? e) }));
      if (w.stopped) return;
      const lines = (r.stdout ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
      if (r.code !== 0) {
        failures += 1;
        if (failures === TELL_AFTER) {
          const why = [...lines, ...(r.stderr ?? "").split("\n")].map((l) => l.trim()).filter(Boolean).pop() ?? `exit ${r.code}`;
          notify({ title: `PR pulse can't watch ${w.short}`, body: `${why.slice(0, 200)}\nIt keeps trying, less often.`, level: "warning", timeout: 15000 });
        }
        await cx.sleep(Math.max(POLL, backoff(failures)));
        continue;
      }
      failures = 0;
      const toast = summarize(w.short, lines);
      if (toast) {
        notify({ title: toast.title, body: toast.body, level: "info", timeout: 12000, ...(w.terminal ? { action: { name: "agent.focus", args: { terminal: w.terminal } } } : {}) });
        if (w.terminal) markUnread(w.terminal);
      }
      if (lines.some(ended)) { w.stopped = true; this.over.add(w.key); this.watching.delete(w.key); return; }
      await cx.sleep(POLL);
    }
  }

  render() { return div(); }
}
