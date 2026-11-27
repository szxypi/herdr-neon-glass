import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, props, run, theme, home, layout } from "herdr";

function withAlpha(c, hex) {
  if (typeof c !== "string" || !c.startsWith("#") || (c.length !== 7 && c.length !== 9)) return c;
  const base = c.slice(0, 7);
  const a2 = parseInt(hex, 16) / 255;
  if (Number.isNaN(a2)) return c;
  const a1 = c.length === 9 ? parseInt(c.slice(7, 9), 16) / 255 : 1;
  return base + Math.max(0, Math.min(255, Math.round(a1 * a2 * 255))).toString(16).padStart(2, "0");
}

function paneFrame(node) {
  if (!node || node.hidden) return null;
  if (node.content?.tab && node.content.pane) return node.content.pane;
  let children = node.children ?? [];
  if (node.type === "stack") {
    const visible = children.filter((child) => !child.hidden);
    children = [visible.find((child) => child.id === node.active) ?? visible[0]];
  }
  for (const child of children) {
    const frame = paneFrame(child);
    if (frame) return frame;
  }
  return null;
}

function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  if (h) {
    const normCwd = cwd.replace(/\\/g, "/");
    const normHome = h.replace(/\\/g, "/").replace(/\/+$/, "");
    const winStyle = /^[A-Za-z]:\//.test(normHome);
    const cmpCwd = winStyle ? normCwd.toLowerCase() : normCwd;
    const cmpHome = winStyle ? normHome.toLowerCase() : normHome;
    if (cmpCwd === cmpHome) return "~";
    if (cmpCwd.startsWith(cmpHome + "/")) return "~" + normCwd.slice(normHome.length);
  }
  return cwd.replace(/^\/home\/[^/]+(?=\/|$)/, "~");
}

export default class PaneWarm extends View {
  button(t, id, iconName, tip, command, args) {
    return div()
      .id(id)
      .size(22)
      .flex()
      .items_center()
      .justify_center()
      .rounded(5)
      .text_color(t.muted)
      .cursor_pointer()
      .tooltip(tip)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run(command, args);
      })
      .child(svg(`mods/pane/${iconName}.svg`).size(13));
  }

  render() {
    const t = theme();
    const myId = props()?.pane;
    const allPanes = panes();
    const p = allPanes.find((x) => x.pane === myId);
    if (!p) return div();

    const name = p.name || ((p.program?.agent || p.program?.shell) && p.program.name) || p.title || p.program?.name || "shell";
    const pic = icon(p.program, 14, p.focused ? t.foreground : t.dim);
    const st = p.status;
    const pane = p.pane;
    const bottom = paneFrame(layout())?.header?.position === "bottom";
    const splitTab = allPanes.filter((x) => x.tab === p.tab).length > 1;

    const addr = p.terminal ? (p.terminal.includes("/") ? p.terminal.split("/").pop() : p.terminal) : null;
    const cwdText = folder(p.cwd);
    const headBg = withAlpha(t.raised, p.focused ? "48" : "30");
    const headBorder = p.focused && splitTab ? withAlpha(t.accent, "55") : withAlpha(t.border, "66");

    return h_flex()
      .id(`pane-head-${pane}`)
      .size_full()
      .px(16)
      .gap(8)
      .items_center()
      .bg(headBg)
      .when(bottom, (el) => el.border_t(1))
      .when(!bottom, (el) => el.border_b(1))
      .border_color(headBorder)
      .text_size(12.5)
      .on_click(() => run("pane.focus", { pane }))
      .on_mouse_down("left", (e) => {
        if (e.click_count === 2) run("pane.zoom", { pane });
      })
      .when(Boolean(pic), (el) => el.child(pic))
      .child(div().flex_none().truncate().max_w(240).font_semibold().text_color(p.focused ? t.foreground : t.muted).child(name))
      .when(Boolean(cwdText), (el) =>
        el.child(
          div()
            .flex_initial()
            .min_w(0)
            .truncate()
            .px(7)
            .py(1)
            .rounded(5)
            .bg(withAlpha(t.raised, "80"))
            .border_1()
            .border_color(withAlpha(t.border, "94"))
            .text_size(11.5)
            .text_color(t.muted)
            .child(cwdText),
        ),
      )
      .when(Boolean(addr), (el) =>
        el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(addr)),
      )
      .child(div().flex_1())
      .when(st === "working", (el) =>
        el.child(
          h_flex()
            .px(6)
            .h(18)
            .gap(5)
            .rounded(5)
            .flex_none()
            .items_center()
            .bg(withAlpha(t.working, "1f"))
            .child(svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900))
            .child(div().text_size(10.5).font_medium().text_color(t.working).child("Working")),
        ),
      )
      .when(st === "blocked", (el) =>
        el.child(
          div()
            .flex_none()
            .px(6)
            .h(18)
            .rounded(5)
            .bg(withAlpha(t.blocked, "26"))
            .text_size(10.5)
            .font_semibold()
            .text_color(t.blocked)
            .flex()
            .items_center()
            .child("Needs you"),
        ),
      )
      .when(st === "done", (el) => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
      .child(
        h_flex()
          .gap(2)
          .items_center()
          .child(this.button(t, `ph-r-${pane}`, "split-right", "Split right (Ctrl+Shift+O)", "pane.split", { direction: "right", pane }))
          .child(this.button(t, `ph-d-${pane}`, "split-down", "Split down (Ctrl+Shift+E)", "pane.split", { direction: "down", pane }))
          .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", p.zoomed ? "Unzoom" : "Zoom (Ctrl+Shift+Z)", "pane.zoom", { pane }))
          .child(this.button(t, `ph-x-${pane}`, "close", "Close pane (Ctrl+Shift+X)", "pane.close", { pane })),
      );
  }
}
