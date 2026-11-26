import { View, div, svg, image } from "gpui-kit";
import { h_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, run, openOverlay, theme, window, layout, settings } from "herdr";

function withAlpha(c, hex) {
  if (typeof c !== "string" || !c.startsWith("#") || (c.length !== 7 && c.length !== 9)) return c;
  const base = c.slice(0, 7);
  const a2 = parseInt(hex, 16) / 255;
  if (Number.isNaN(a2)) return c;
  const a1 = c.length === 9 ? parseInt(c.slice(7, 9), 16) / 255 : 1;
  return base + Math.max(0, Math.min(255, Math.round(a1 * a2 * 255))).toString(16).padStart(2, "0");
}

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

const clean = (s) =>
  (s ?? "")
    .replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "")
    .trim();

function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) {
      leads.set(p.tab, p);
    }
  }
  return leads;
}

function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

export default class TabsWarm extends View {
  init() {
    this.pressedId = null;
    this.pressToken = 0;
    this.hoveredId = null;
    this.scroll = ScrollHandle.new();
    this.selected = null;
    this.selectedIndex = -1;
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
  }

  wheel(e) {
    if (e.delta_lines) {
      if (e.delta_lines.y) run(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const s = this.swipe;
    const now = Date.now();
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now;
    s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need;
    s.steps++;
    s.last = now;
    run(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  render() {
    const t = theme();
    const space = spaces().find((p) => p.active);
    const shown = space?.tabs ?? [];
    const activeIdx = shown.findIndex((tab) => tab.active);
    const activeId = shown[activeIdx]?.id ?? null;

    if (activeId !== this.selected || activeIdx !== this.selectedIndex) {
      this.selected = activeId;
      this.selectedIndex = activeIdx;
      if (activeIdx >= 0) this.scroll.scroll_to_item(activeIdx);
    }

    const stop = (_e, cx) => cx.stop_propagation();
    const iconBtn = (id, glyph, tip, action, danger = false) =>
      div()
        .id(id)
        .size(26)
        .flex_none()
        .flex()
        .items_center()
        .justify_center()
        .rounded(6)
        .text_color(t.muted)
        .cursor_pointer()
        .when(Boolean(tip), (el) => el.tooltip(tip))
        .hover((s) => s.bg(danger ? withAlpha(t.blocked, "33") : t.hover).text_color(danger ? t.blocked : t.foreground))
        .on_mouse_down("left", stop)
        .on_click(action)
        .child(glyph);

    const leads = leadPanes(panes());
    const dividerColor = withAlpha(t.input, "aa");
    const hoverBg = withAlpha(t.hover, "d0");

    const item = (c, i) => {
      const lead = leads.get(c.id);
      const program = lead?.program;
      const name = label(c, lead);
      const next = shown[i + 1];
      const showDivider = Boolean(next) && !c.active && !next.active && this.hoveredId !== c.id && this.hoveredId !== next.id;
      const pill = h_flex()
        .id(`tab-${c.id}`)
        .flex_1()
        .min_w(0)
        .h(28)
        .px(10)
        .gap(6)
        .rounded(8)
        .items_center()
        .text_size(12.5)
        .cursor_pointer()
        .tooltip(c.zoomed ? `${name} · Z` : name)
        .when(c.active, (el) =>
          el
            .bg(t.selected)
            .border_1()
            .border_color(t.input)
            .font_medium()
            .text_color(t.foreground),
        )
        .when(!c.active, (el) =>
          el
            .border_1()
            .border_color("#00000000")
            .text_color(t.muted)
            .hover((s) => s.bg(hoverBg).text_color(t.foreground)),
        )
        .on_hover((on, cx) => {
          const nextHover = on ? c.id : this.hoveredId === c.id ? null : this.hoveredId;
          if (nextHover !== this.hoveredId) {
            this.hoveredId = nextHover;
            cx.notify();
          }
        })
        .on_mouse_down("left", (_e, cx) => {
          cx.stop_propagation();
          this.pressedId = c.id;
          this.pressToken++;
        })
        .on_mouse_up("left", (_e, cx) => {
          cx.stop_propagation();
          const fromId = this.pressedId;
          this.pressedId = null;
          this.pressToken++;
          if (fromId && fromId !== c.id && shown.some((x) => x.id === fromId)) {
            run("tab.move", { id: fromId, index: i + 1 });
          } else {
            run("tab.select", { id: c.id });
          }
        })
        .on_mouse_down("right", (_e, cx) => {
          cx.stop_propagation();
          openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } });
        })
        .when(Boolean(program?.icon), (el) =>
          el.child(
            program.tint
              ? svg(program.icon).size(13.5).flex_none().text_color(c.active ? t.foreground : t.muted)
              : image(program.icon).size(13.5).flex_none(),
          ),
        )
        .child(div().flex_1().min_w(0).truncate().child(c.zoomed ? `${name} · Z` : name))
        .when(c.status === "working", (el) =>
          el.child(svg("mods/workspace-chrome/spinner.svg").size(11.5).flex_none().text_color(t.working).spin(900)),
        )
        .when(c.status === "blocked" || c.status === "done", (el) =>
          el.child(div().size(6).rounded(3).flex_none().bg(t[c.status])),
        )
        .when(c.active, (el) =>
          el.child(
            div()
              .id(`close-${c.id}`)
              .size(18)
              .flex_none()
              .flex()
              .items_center()
              .justify_center()
              .rounded(4)
              .text_color(t.muted)
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_mouse_down("left", stop)
              .on_mouse_up("left", stop)
              .on_click((_e, cx) => {
                cx.stop_propagation();
                run("tab.close", { id: c.id });
              })
              .child(svg("mods/pane/close.svg").size(11)),
          ),
        );
      return h_flex()
        .flex_none()
        .min_w(116)
        .max_w(next ? 236 : 228)
        .items_center()
        .child(pill)
        .when(Boolean(next), (el) =>
          el.child(div().w(2).h(14).mx(3).rounded(1).flex_none().bg(showDivider ? dividerColor : "#00000000")),
        );
    };

    const root = layout();
    const sidebar = find(root, "sidebar");
    const w = window();
    const zoom = settings()?.zoom || 1;
    const lightsPadding =
      w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
        ? Math.max(8, (root.traffic_lights[0] + 64) / zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
        : 8;

    const vsep = () => div().w(1).h(14).mx(4).flex_none().bg(withAlpha(t.border, "b2"));

    return h_flex()
      .size_full()
      .min_w(0)
      .bg(withAlpha(t.raised, "35"))
      .pl(lightsPadding)
      .pr(10)
      .gap(6)
      .items_center()
      .on_window_mouse_up("left", (_e, cx) => {
        if (this.pressedId === null) return;
        const token = this.pressToken;
        cx.spawn(async (cx) => {
          await cx.sleep(1);
          if (this.pressToken === token) this.pressedId = null;
        });
      })
      .on_scroll_wheel((e) => this.wheel(e))
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .h_full()
          .items_center()
          .gap(4)
          .child(
            h_flex()
              .id("tab-strip")
              .flex_initial()
              .min_w(0)
              .h_full()
              .items_center()
              .gap(0)
              .overflow_x_scroll()
              .track_scroll(this.scroll)
              .on_size_change((_size, cx) => {
                if (activeIdx >= 0) {
                  this.scroll.scroll_to_item(activeIdx);
                  cx.notify();
                }
              })
              .children(shown.map(item)),
          )
          .child(
            iconBtn("tab-new", svg("mods/workspace-chrome/plus.svg").size(13.5), "New tab (Ctrl+Shift+T)", () =>
              openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }),
            ),
          ),
      )
      .when(w?.buttons, (el) =>
        el
          .child(vsep())
          .child(iconBtn("minimize", w.platform === "windows" ? svg("mods/tabs/win-min.svg").size(15) : "−", "Minimize", () => run("window.minimize")))
          .child(iconBtn("maximize", w.platform === "windows" ? svg(`mods/tabs/${w.maximized ? "win-restore" : "win-max"}.svg`).size(15) : "□", w.maximized ? "Restore" : "Maximize", () => run("window.maximize")))
          .child(iconBtn("close-window", w.platform === "windows" ? svg("mods/tabs/win-close.svg").size(15) : svg("mods/pane/close.svg").size(12.5), "Close", () => run("window.close"), true)),
      );
  }
}
