// The nudge (no view: a zero-size block in the layout, so it loads with it): every 30 s, tick.js.
import { View, div } from "gpui-kit";
import { checking } from "herdr";
import { nudgeTick } from "./tick.js";

export default class Nudge extends View {
  init(_props, cx) {
    this.state = { told: [], badge: undefined };
    if (checking()) return; // herdr-app check runs init for real: no notifications from it
    cx.timer.every(30000, () => cx.spawn(async () => {
      try { this.state = await nudgeTick(this.state, Date.now()); } catch { /* next tick */ }
    }));
  }

  render() { return div(); }
}
