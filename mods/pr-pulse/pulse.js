// pr-pulse's pure parts (no Herdr imports, so the unit tests load them as they are).

// pr-watch's owner/repo#N for a queue key ("owner/repo#N") or a PR's URL; null for anything else.
export function watchRef(key) {
  const k = /^([\w.-]+)\/([\w.-]+)#(\d+)$/.exec(key ?? "") ?? /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/.exec(key ?? "");
  return k ? `${k[1]}/${k[2]}#${k[3]}` : null;
}

// The PRs to watch: those in the queue whose tab has an agent terminal. findTab(key) -> { space, tab, terminal } | null.
export function watchedTabs(keys, findTab) {
  const out = [];
  for (const key of keys) {
    const ref = watchRef(key);
    const at = ref ? findTab(key) : null;
    if (!at?.terminal) continue;
    out.push({ key, ref, short: ref.split("/")[1], space: at.space, tab: at.tab, terminal: at.terminal });
  }
  return out;
}

// Watchers to start (tabs not watched yet) and to stop (keys watched whose tab is gone).
export function changes(watching, tabs) {
  const now = new Set(tabs.map((t) => t.key));
  return { start: tabs.filter((t) => !watching.has(t.key)), stop: [...watching].filter((k) => !now.has(k)) };
}

const REVIEW = { APPROVED: "approved", CHANGES_REQUESTED: "requested changes", COMMENTED: "reviewed", DISMISSED: "dismissed a review" };

// A pr-watch event line as a toast: { title, body }, or null for a line that isn't an event.
export function eventText(short, line) {
  let m;
  if ((m = /^NEWCOMMIT (\w+)/.exec(line))) return { title: `${short}: new commits`, body: `now at ${m[1]}` };
  if ((m = /^REVIEW (\S+) (\S+) @\S*: ?(.*)$/.exec(line))) return { title: `${short}: ${m[1]} ${REVIEW[m[2]] ?? m[2].toLowerCase()}`, body: m[3] };
  if ((m = /^INLINE (\S+) (\S+?)(?: \(reply to (\S+)\))?: (.*)$/.exec(line))) {
    return { title: `${short}: ${m[1]} ${m[3] === "you" ? "replied to you" : "commented"}`, body: `${m[2]} · ${m[4]}` };
  }
  if ((m = /^COMMENT (\S+): ?(.*)$/.exec(line))) return { title: `${short}: ${m[1]} commented`, body: m[2] };
  if ((m = /^STATE (MERGED|CLOSED|REOPENED)(?: by (\S+))?/.exec(line))) return { title: `${short} ${m[1].toLowerCase()}${m[2] ? ` by ${m[2]}` : ""}`, body: "" };
  return null;
}

// A merged or closed PR: nothing more to watch.
export const ended = (line) => /^STATE (MERGED|CLOSED)\b/.test(line);

// The wait before trying again after `failures` failed runs in a row.
export const backoff = (failures) => Math.min(30000 * 2 ** (Math.max(1, failures) - 1), 900000);
