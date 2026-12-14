// Copied from lib/catchup.js by lib/sync.mjs: edit it there, then run `node lib/sync.mjs`.
// Catch-up (spec 2026-12-07 §5): the Today space (mods/today) and the nudge when an agent waits on you (mods/nudge).
// Pure: the mods read Herdr and act; this decides.

// The Today Claude's first message (`today_prompt` in data/workbench.json overrides it).
export const DEFAULT_TODAY_PROMPT = "Catch me up since my last catch-up: Slack threads and mentions that need me, PRs "
  + "waiting on my review and my open PRs (by age), Jira tickets assigned to me, today's calendar. Publish or update "
  + "my catch-up artifact and give me the link.";

export function todayPrompt(settings) {
  const p = settings?.today_prompt;
  return typeof p === "string" && p.trim() ? p : DEFAULT_TODAY_PROMPT;
}

// The space named exactly "Today" on this computer (a machine's, or a renamed one, isn't it).
export function todaySpace(spaces) {
  return (spaces ?? []).find((s) => s.name === "Today" && (s.machine ?? null) === null) ?? null;
}

// The agent in that space: its Claude, else the first one there.
export function todayAgent(agents, spaceId) {
  const here = (agents ?? []).filter((a) => a.space === spaceId);
  return here.find((a) => a.app === "claude-code") ?? here[0] ?? null;
}

// nudge_minutes: a positive number; 0 or null turns nudges off; anything else 10.
export function nudgeMinutes(settings) {
  const m = settings?.nudge_minutes;
  if (m === 0 || m === null) return null;
  return typeof m === "number" && m > 0 ? m : 10;
}

const spell = (a) => `${a.address}@${a.since}`;

// due: agents blocked for minutes or more. tell: those whose blocked spell (address + since) hasn't been told,
// none while the window is active. state.told keeps only spells still blocked, so a new spell is told again.
export function nudgeStep(agents, state, now, minutes, active) {
  const due = (agents ?? []).filter((a) => a.status === "blocked" && typeof a.since === "number" && now - a.since >= minutes * 60000);
  const blocked = new Set((agents ?? []).filter((a) => a.status === "blocked").map(spell));
  const told = (state?.told ?? []).filter((k) => blocked.has(k));
  const tell = active ? [] : due.filter((a) => !told.includes(spell(a)));
  return { due, tell, state: { told: [...told, ...tell.map(spell)] } };
}

export function nudgeText(a, now) {
  const min = Math.floor((now - a.since) / 60000);
  return { title: `${a.tab_name || a.space_name}: waiting for you ${min} min`, body: a.space_name };
}

// osascript's arguments: the text as argv items, never spliced into the AppleScript.
export function osascriptArgs(title, body) {
  return ["-e", "on run argv", "-e", "display notification (item 2 of argv) with title (item 1 of argv)", "-e", "end run", title, body];
}
