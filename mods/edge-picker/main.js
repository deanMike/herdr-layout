// ⌘⇧E: the balena devices, to open one's space (lib/edge.js openEdge: a Claude primed with the mm-edge-tools skills,
// the device's summary and live logs). Keys as in the other dialogs: / (or just type) filters, j k ↑ ↓ move,
// ⏎ opens, r reads the list again, ? the keys, Esc closes. A pasted UUID (7+ hex characters) opens that device,
// listed or not. Nothing here connects to a device.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, closeOverlay, theme, nextCommand } from "herdr";
import { filterDevices, uuidQuery, deviceByUuid, openEdge } from "./lib/edge.js";
import { readDevices } from "./devices.js";
import { runTestKey } from "./lib/testkeys.js";
import { TYPE } from "./lib/type.js";

const SHOWN = 12;
const ERRORS = {
  login: "Not logged in to balena. Run `balena login` in a terminal, then press r.",
  missing: "The balena CLI isn't installed (https://github.com/balena-io/balena-cli).",
  timeout: "balena didn't answer in 20 s. Press r to try again.",
  parse: "balena's answer wasn't a device list (something printed first?). Press r to try again.",
};
const ago = (t) => {
  if (!t) return "never";
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? "now" : m < 60 ? `${m}m ago` : m < 48 * 60 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};

export default class EdgePicker extends View {
  init(_props, cx) {
    this.list = { devices: [], at: 0, error: null };
    this.loading = true;
    this.at = 0;
    this.help = false;
    this.input = InputState.new({ placeholder: "Filter by name, fleet or UUID (or paste a UUID)" });
    this.input.on("change", (_e, cx) => { this.at = 0; cx.notify(); });
    this.input.on("submit", (_e, cx) => this.open(cx));
    // While the field has the keyboard, letters are text: only the moves reach key().
    this.typing = false;
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.after(300, () => this.handle.focus());
    this.load(cx, false);
    cx.spawn(async (cx) => {
      for (;;) {
        const c = String(await nextCommand()).replace(/^edge-picker\./, "");
        if (await runTestKey("edge-picker", c, cx, (e, kcx) => this.key(e, kcx), () => this.testState())) cx.notify();
      }
    });
  }

  load(cx, force) {
    this.loading = true;
    cx.spawn(async (cx) => {
      this.list = await readDevices({ force });
      this.loading = false;
      cx.notify();
    });
  }

  query() { return this.input.value(); }
  rows() { return filterDevices(this.list.devices, this.query()); }

  // The device ⏎ opens: the selected row, else a pasted UUID (listed or not).
  target() {
    const rows = this.rows();
    if (rows.length) return rows[Math.min(this.at, rows.length - 1)];
    const hex = uuidQuery(this.query());
    if (!hex) return null;
    return deviceByUuid(this.list.devices, hex)
      ?? { uuid: hex, short: hex.slice(0, 7), name: hex.slice(0, 7), fleet: "", online: false, lastSeen: null };
  }

  open(cx) {
    const d = this.target();
    if (!d || this.opening) return; // one open per dialog: a second ⏎ or click waits for the first
    this.opening = true;
    // The space first, then the dialog closes: closing it ends this mod, and any task still waiting with it.
    const overlay = props()?.overlay;
    cx.spawn(async (cx) => {
      try { await openEdge(d, this.list.devices, (ms) => cx.sleep(ms)); } finally { closeOverlay(overlay); }
    });
  }

  key(e, cx) {
    const k = e.keystroke ?? e.key;
    const n = this.rows().length;
    if (this.typing) {
      if (k === "down" || k === "ctrl-n") { if (n) this.at = (this.at + 1) % n; }
      else if (k === "up" || k === "ctrl-p") { if (n) this.at = (this.at + n - 1) % n; }
      else return; // ⏎ is the field's submit
      cx.stop_propagation();
      return cx.notify();
    }
    if (k === "enter") this.open(cx);
    else if (k === "down" || k === "j" || k === "ctrl-n") { if (n) this.at = (this.at + 1) % n; }
    else if (k === "up" || k === "k" || k === "ctrl-p") { if (n) this.at = (this.at + n - 1) % n; }
    else if (k === "r") this.load(cx, true);
    else if (k === "?" || k === "shift-/") this.help = !this.help;
    else if (k === "/") this.input.focus();
    else if (k === "backspace") this.input.set_value(this.query().slice(0, -1));
    // Any other character starts the filter with it (hex included, for a pasted UUID).
    else if (typeof e.key === "string" && e.key.length === 1 && !e.modifiers?.platform && !e.modifiers?.control) {
      this.input.set_value(this.query() + (e.modifiers?.shift ? e.key.toUpperCase() : e.key));
      this.at = 0;
      this.input.focus();
    } else return;
    cx.stop_propagation();
    cx.notify();
  }

  testState() {
    return { loading: this.loading, error: this.list.error, devices: this.list.devices.length, query: this.query(),
      rows: this.rows().length, target: this.target()?.uuid ?? null, help: this.help };
  }

  render() {
    const t = theme();
    const rows = this.rows();
    if (this.at >= rows.length) this.at = Math.max(0, rows.length - 1);
    const start = Math.max(0, Math.min(this.at - SHOWN + 1, rows.length - SHOWN));
    const shown = rows.slice(start, start + SHOWN);
    const err = this.list.error;
    const note = this.loading ? "Reading devices from balena…"
      : err ? (ERRORS[err] ?? `balena: ${err}`)
      : !this.list.devices.length ? "No devices on this balena account."
      : !rows.length ? (uuidQuery(this.query()) ? "Not in the list: ⏎ opens it by UUID." : "No device matches.") : null;
    const row = (d, i) => h_flex().id(`ep-row-${start + i}`).h(28).px(10).gap(10).items_center().rounded(7).cursor_pointer()
      .when(start + i === this.at, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { this.at = start + i; this.open(cx); })
      .child(div().flex_none().w(8).h(8).rounded(4).bg(d.online ? t.success ?? t.accent : t.dim))
      .child(div().flex_none().text_size(TYPE.body).text_color(t.foreground).child(d.name))
      .child(div().flex_1().min_w(0).truncate().text_size(TYPE.label).text_color(t.dim).child(d.fleet))
      .child(div().flex_none().text_size(TYPE.label).text_color(t.muted).child(d.online ? "online" : `offline · ${ago(d.lastSeen)}`))
      .child(div().flex_none().w(64).text_size(TYPE.meta).text_color(t.dim).child(d.short));
    const help = [["/ or type", "filter by name, fleet or UUID"], ["j k ↑ ↓", "move"], ["⏎", "open the device's space"],
      ["r", "read the list from balena again"], ["?", "these keys"], ["Esc", "close"]];
    return v_flex().id("edge-picker").track_focus(this.handle)
      .on_key_down((e, cx) => this.key(e, cx))
      .w_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(TYPE.dialog).font_semibold().child("Edge devices"))
        .child(div().text_size(TYPE.label).text_color(t.dim).child("? keys · Esc")))
      .child(div().pt(4).text_size(TYPE.label).text_color(t.dim)
        .child(`${this.list.devices.length} devices · read ${ago(this.list.at)} · r refresh`))
      .child(div().pt(10).child(Input.new(this.input).h(34).px(10).rounded(9).border_1().border_color(t.input)
        .bg(t.background).text_size(TYPE.body).text_color(t.foreground)))
      .child(this.help
        ? v_flex().pt(10).gap(4).children(help.map(([k, what]) => h_flex().gap(12)
          .child(div().w(90).text_size(TYPE.body).text_color(t.foreground).child(k))
          .child(div().text_size(TYPE.body).text_color(t.muted).child(what))))
        : v_flex().pt(8).h(SHOWN * 28 + 8)
          .when(Boolean(note), (el) => el.child(div().px(10).py(6).text_size(TYPE.meta).text_color(err ? t.danger ?? t.foreground : t.muted).child(note)))
          .children(shown.map(row)))
      .child(div().pt(12).text_size(TYPE.label).text_color(t.dim)
        .child("⏎ opens a space with Claude (mm-edge-tools), the summary and live logs. Nothing connects to the device."));
  }
}
