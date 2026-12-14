# Edge Cockpit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `⌘⇧E` picks a balena device (or a ⌘-clicked dashboard link names one) and opens one space for it: a Claude
primed with the edge skills, and the device's summary and live logs. Nothing runs on the device unasked.

**Architecture:** One shared module `lib/edge.js` holds the pure parts (parse the device list, filter, UUID query,
the prompt, the dashboard URL) and `openEdge(device)`, which focuses or builds the space through `spaces()` and
`run()`. Two mods use it: `edge-picker` (a dialog, like `new-space`) and `edge-link` (a `link.js` URL handler, like
`file-browser`'s). `lib/sync.mjs` copies `lib/edge.js` into both.

**Tech Stack:** Herdr mods (gpui-kit views, `herdr` API in `~/.config/herdr-app/herdr.d.ts`), balena-cli 24.0.3,
`node --test` with `tests/unit/stub-hooks.mjs` (any `herdr` import can be stubbed through `globalThis.__herdrStubs`).

**Spec:** `docs/superpowers/specs/2026-12-07-workbench-amp-up-design.md` §4 (Edge cockpit), and its anti-goals.

**Branch:** `edge-cockpit` from `switcher` (spec §1: every feature branch starts from it and works alone).
Worktree `~/Code/herdr-layout-edge-cockpit`.

## Global Constraints

- Nothing runs on a customer device without the owner pressing something: no SSH, no `balena device ssh`, no
  command sent to a device, opened automatically. The Device tab shows the SSH command as text only.
- No data leaves the machine except through the balena CLI and Claude, as today.
- Device list: `balena device list --json`, cached 5 minutes in the mod's storage, `r` refreshes.
- Picker keys and look as the other dialogs: `/` filter, `j k` (and arrows) move, `⏎` open, `Esc` close, `?` help.
- Rows: device name, fleet, online/offline, last seen, short UUID (7 chars). Filter matches name, fleet, UUID.
- Not logged in: the dialog says so and shows `balena login` (it never runs it).
- A pasted UUID (full, or 7+ hex chars) jumps to that device.
- Space name `edge: <device name>`, folder `~/Code`; an existing space of that name is focused, never duplicated.
- Tab "Claude": `claude --remote-control "edge: <name>"` with a first message from `edge_prompt` in
  `data/workbench.json`, placeholders `{uuid}`, `{name}`, `{fleet}`. The default text names the device, says to use
  the `mm-edge-tools` skills, to ask before connecting to anything, and to print devices as balena dashboard URLs.
- Tab "Device": `balena device <uuid>` summary on the left, `balena device logs <uuid> --tail` on the right.
- Link handler: `https://dashboard.balena-cloud.com/devices/<uuid>/...` opens the device; anything else `"pass"`.
- Every argument reaches processes as argv (no device name or fleet spliced into a shell string).
- Text sizes from `lib/type.js` (TYPE), never a literal `text_size` (`tests/unit/type.test.mjs` enforces it).
- This Mac: bash 3.2, BSD tools; `balena` is in `/usr/local/bin`, so run it through `/bin/zsh -lc` as the other mods
  run Homebrew tools.

## Review Focus

1. `balena` missing, not logged in, or hanging: the picker says which, in words, within its timeout; never a blank
   or a spinner forever.
2. Two devices with the same name in different fleets: opening the second must not focus the first's space.
3. A device name with quotes, `$`, spaces or `;`: the space, tabs and commands still work (argv, never a shell
   string).
4. An `edge_prompt` with an unknown `{placeholder}` or none at all, or `workbench.json` missing: a sensible prompt,
   no throw.
5. A dashboard URL for a device not in the cache (or the cache empty): the link still opens a space, named from
   `balena device <uuid> --json` or, failing that, the short UUID.

---

### Task 1: `lib/edge.js`, the pure parts

**Files:**
- Create: `lib/edge.js`
- Modify: `lib/sync.mjs` (USES: `"edge.js": ["edge-picker", "edge-link"]`; `"type.js"` and `"settings.js"` gain
  `edge-picker`)
- Test: `tests/unit/edge.test.mjs`

**Interfaces:**
- Produces:
  - `parseDevices(json: string | unknown[]) -> Device[]` with
    `Device = { uuid: string, short: string, name: string, fleet: string, online: boolean, lastSeen: number | null }`.
    Fleet from, in order: `fleet` (string or `{slug|app_name}`), `belongs_to__application[0].app_name`,
    `belongs_to__application.app_name`, else `""`. Name from `device_name`, else `name`, else `short`. Online from
    `is_online`. lastSeen from `last_connectivity_event` (ms) or null. Bad JSON → `[]`. Sorted online first, then
    name.
  - `filterDevices(list: Device[], q: string) -> Device[]`: case-insensitive substring over name, fleet, uuid.
  - `uuidQuery(q: string) -> string | null`: the lowercase hex when `q.trim()` is 7–62 hex chars, else null.
  - `deviceByUuid(list: Device[], hex: string) -> Device | null`: uuid starts with hex; null when none or more than one.
  - `edgePrompt(template: string | null | undefined, d: Device) -> string`: replaces `{uuid}` `{name}` `{fleet}`;
    unknown placeholders stay as written; empty/missing template → `DEFAULT_EDGE_PROMPT`.
  - `DEFAULT_EDGE_PROMPT: string` (see Global Constraints for what it says).
  - `dashboardUuid(url: string) -> string | null`: the UUID from
    `https://dashboard.balena-cloud.com/devices/<hex>/…` (with or without a path after it), else null.
  - `spaceName(d: Device, list: Device[] = []) -> string`: `edge: <name>`, or `edge: <name> (<fleet>)` when `d.fleet`
    is set and another device in `list` has the same name.

- [ ] **Step 1: Write the failing tests** in `tests/unit/edge.test.mjs`:
  - `parseDevices` on a fixture of three devices (one offline, one with `belongs_to__application: [{app_name: "acme"}]`,
    one with `fleet: "mm/edge"`) gives names, fleets `"acme"` and `"mm/edge"`, `short` of 7 chars, online first.
  - `parseDevices("not json")` → `[]`.
  - `filterDevices` matches by fleet `"ACME"` and by a UUID fragment.
  - `uuidQuery("  ABCDEF1 ")` → `"abcdef1"`; `uuidQuery("abc")` → null; `uuidQuery("lathe-3")` → null.
  - `deviceByUuid` with a prefix two devices share → null.
  - `edgePrompt("{name} in {fleet}: {uuid} {other}", d)` keeps `{other}`; `edgePrompt("", d)` contains `d.uuid`
    and `mm-edge-tools`.
  - `dashboardUuid("https://dashboard.balena-cloud.com/devices/0123abcd…/summary")` → the hex;
    `dashboardUuid("https://example.com/devices/0123abcd")` → null.
  - `spaceName` gives `edge: lathe-3`, and `edge: lathe-3 (acme)` when the list holds another `lathe-3`. (Focus 2)
- [ ] **Step 2: Run** `node --test tests/unit/edge.test.mjs` — Expected: FAIL, `lib/edge.js` not found.
- [ ] **Step 3: Implement** the functions above in `lib/edge.js`; add the USES entries; `node lib/sync.mjs`.
- [ ] **Step 4: Run** `node --test tests/unit/edge.test.mjs && node lib/sync.mjs --check` — Expected: PASS, sync clean.
- [ ] **Step 5: Commit** `edge: device list parsing, filter, UUID query, prompt and dashboard links (lib/edge.js)`.

### Task 2: `openEdge(device, list?)` — the space

**Files:**
- Modify: `lib/edge.js`
- Test: `tests/unit/edge.test.mjs`

**Interfaces:**
- Consumes: Task 1's `Device`, `spaceName(d, list)` (the space's name, used for both the lookup and `space.new`), `edgePrompt`; `readSettings()` from `lib/settings.js`; `spaces`, `run`,
  `home` from `herdr`.
- Produces: `async openEdge(d: Device, list?: Device[]) -> "focused" | "opened"`, and
  `deviceCommands(d: Device) -> { claude: string[], summary: string[], logs: string[] }` (argv arrays).

- [ ] **Step 1: Write the failing tests** (stub `spaces`, `run`, `home`, and `readTextFile` for settings):
  - With a space named `edge: lathe-3` in `spaces()`, `openEdge` calls only `run("space.select", {id})` and returns
    `"focused"`.
  - Otherwise it calls `run("space.new", {name: "edge: lathe-3", folder: "<home>/Code", tab: "Claude", argv: claude,
    task: <prompt>})`, then, with the new space's id found in `spaces()` by name, `run("tab.new", {space: id,
    name: "Device", argv: summary})` and `run("terminal.open", {argv: logs, place: "right"})`; returns `"opened"`.
  - `deviceCommands` for a name `it's "x"; $y`: `claude` is
    `["claude", "--remote-control", "edge: it's \"x\"; $y"]` (one argv element, unquoted); `logs` is
    `["/bin/zsh", "-lc", 'balena device logs "$1" --tail', "zsh", uuid]`; `summary` runs `balena device "$1"`,
    then prints `SSH (not opened): balena device ssh <uuid>` and leaves a login shell (`exec zsh -l`), all with the
    UUID as `$1`. (Focus 3; no command contains `ssh` other than as printed text.)
  - With `edge_prompt` missing from settings (or `readTextFile` throwing), the task is `DEFAULT_EDGE_PROMPT`
    filled in. (Focus 4)
- [ ] **Step 2: Run** `node --test tests/unit/edge.test.mjs` — Expected: the new tests FAIL (`openEdge` undefined).
- [ ] **Step 3: Implement** `openEdge` and `deviceCommands` in `lib/edge.js`. If `space.new`'s new space doesn't
  appear in `spaces()` at once, poll `spaces()` up to 2 s (20 × 100 ms) before `tab.new`; if it never appears,
  skip the Device tab and return `"opened"` (record a ruling if the live check shows otherwise).
- [ ] **Step 4: Run** `node --test tests/unit/edge.test.mjs && node lib/sync.mjs --check` — Expected: PASS.
- [ ] **Step 5: Commit** `edge: openEdge focuses or builds the device's space (Claude primed with the edge skills, summary and logs)`.

### Task 3: `edge-picker` mod and `⌘⇧E`

**Files:**
- Create: `mods/edge-picker/main.js`, `mods/edge-picker/mod.json`
  (`{ "place": "none", "title": "Edge devices", "overlay": { "kind": "dialog", "width": 560, "height": 580 } }`)
- Create: `mods/edge-picker/devices.js` (the balena read, testable without gpui-kit)
- Modify: `keys.json` (`"cmd-shift-e": "mod.open:edge-picker"` beside `cmd-shift-o`), `README.md` (key table row
  and a short "Edge cockpit" section with `edge_prompt`)
- Test: `tests/unit/edge.test.mjs`

**Interfaces:**
- Consumes: Task 1 (`parseDevices`, `filterDevices`, `uuidQuery`, `deviceByUuid`), Task 2 (`openEdge`).
- Produces: `async readDevices({force?: boolean}) -> { devices: Device[], at: number, error: null | "missing" |
  "login" | "timeout" | string }` in `devices.js`; cache key `edge.devices` in localStorage `{at, devices}`.

- [ ] **Step 1: Write the failing tests** for `readDevices` (stub `exec`, and `localStorage` on globalThis):
  - exit 0 with the Task 1 fixture → devices, `error: null`, cache written.
  - A cache younger than 5 min → no `exec` call; `force: true` → `exec` called.
  - stderr containing `Login required` → `error: "login"`. Exit 127 / "command not found" → `error: "missing"`.
    An `exec` that rejects with a timeout → `error: "timeout"`. (Focus 1)
  - Any error with a cache present → the cached devices still returned with the error.
- [ ] **Step 2: Run** — Expected: FAIL (`devices.js` missing).
- [ ] **Step 3: Implement** `devices.js` (`exec("/bin/zsh", ["-lc", "balena device list --json"], {timeout: 20000})`)
  and `main.js`: the dialog copied in structure from `mods/new-space/main.js` (overlay close with
  `closeOverlay(props().overlay)`), rows per Global Constraints, a header line "N devices · read Xm ago · r refresh",
  the error states as text (`login`: "Not logged in to balena. Run `balena login` in a terminal, then press r.";
  `missing`: "The balena CLI isn't installed."; `timeout`: "balena didn't answer in 20 s. r to try again."), `?` a
  help list of the keys. `⏎` on a row, or on a filter that `uuidQuery` + `deviceByUuid` resolve, calls `openEdge`
  and closes the dialog. A UUID query that resolves to nothing in the list still opens with
  `{uuid, short, name: short, fleet: "", online: false, lastSeen: null}`.
- [ ] **Step 4: Run** the unit tests, `node lib/sync.mjs --check`, `herdr-app check mods/edge-picker`.
  Expected: PASS, check passed.
- [ ] **Step 5: Live check** (`herdr-switch edge-cockpit`): `⌘⇧E` (or `herdr-app do mod.open:edge-picker`) shows
  the dialog; balena is not logged in on this Mac, so expect the login message; `herdr-app status` clean, one
  `herdr-app shot`. Then, with a fixture cache written to localStorage through a test key or by stubbing
  `readDevices`' cache, open a fake device and confirm the space, both tabs and the SSH text appear; close that
  space afterwards. Never log in to balena or open SSH as part of the check.
- [ ] **Step 6: Commit** `edge-picker: ⌘⇧E lists balena devices and opens a device's space`.

### Task 4: `edge-link` mod

**Files:**
- Create: `mods/edge-link/link.js`, `mods/edge-link/mod.json`
  (`{ "place": "none", "title": "Edge links", "link_handlers": [{ "kind": "url", "pattern": "dashboard\\.balena-cloud\\.com/devices/" }] }`
  — confirm the pattern form against `mods/file-browser/mod.json` and herdr.d.ts)
- Modify: `layouts/workbench.json` (`"link_handlers": ["edge-link", "file-browser"]`)
- Test: `tests/unit/edge.test.mjs`

**Interfaces:**
- Consumes: Task 1 (`dashboardUuid`, `deviceByUuid`, `parseDevices`), Task 2 (`openEdge`), Task 3's cache key.
- Produces: `handleLink(click: LinkClick) -> Promise<"handled" | "pass">`.

- [ ] **Step 1: Write the failing tests:**
  - a file link, and a URL that isn't a balena device → `"pass"`, no `run` call.
  - a device URL whose UUID is in the cache → `openEdge` with that device (assert the `space.new` name) → `"handled"`.
  - a device URL not in the cache: `exec` of `balena device <uuid> --json` succeeds → named from it; fails → name is
    the short UUID; both `"handled"`. (Focus 5)
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** `link.js`; layout's `link_handlers`.
- [ ] **Step 4: Run** unit tests, `herdr-app check mods/edge-link`, the layout test file. Expected: PASS.
- [ ] **Step 5: Live check:** print a dashboard URL for a made-up UUID in a terminal and ⌘-click it: a space
  `edge: <short>` opens with both tabs; ⌘-click a file path still opens the file browser; close the test space.
- [ ] **Step 6: Commit** `edge-link: ⌘-click a balena dashboard device link to open its space`.

### Task 5: Merge-ready checks

- [ ] **Step 1:** Full suite `node --test 'tests/unit/*.test.mjs'`, the Python suite
  (`python3 -m unittest discover -s tests/unit -p 'test_*.py'`), `node lib/sync.mjs --check`, `herdr-app check` on
  both mods, `herdr-app status` clean with the branch switched in.
- [ ] **Step 2:** Scan the diff for `TODO`, `.only`, `.skip`, stray `console.log`, and for any command that could
  reach a device unasked (`ssh`, `balena device ssh`, `tunnel`) outside printed text.
- [ ] **Step 3:** Final whole-branch review, then merge into `mine` and switch back to it (push waits for the end
  of all branches).
