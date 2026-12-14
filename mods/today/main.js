// The Today space's commands (no view: a zero-size block in the layout, so it loads with it): today.open (⌘⇧T) and
// today.refresh (the toast's click). See open.js.
import { View, div } from "gpui-kit";
import { nextCommand, notify } from "herdr";
import { openToday, refreshToday } from "./open.js";

export default class Today extends View {
  init(_props, cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        const c = String(await nextCommand()).replace(/^today\./, "");
        if (c === "open") await openToday((ms) => cx.sleep(ms)).catch(() => null);
        else if (c === "refresh") {
          const r = await refreshToday().catch(() => "busy");
          if (r === "busy") notify({ title: "Today's Claude is busy", body: "Try again when it has finished.", level: "info", timeout: 6000 });
          else if (r === "none") notify({ title: "No Today space", body: "Press ⌘⇧T to make one.", level: "info", timeout: 6000 });
        }
      }
    });
  }

  render() { return div(); }
}
