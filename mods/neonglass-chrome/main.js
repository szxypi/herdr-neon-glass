import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  theme,
  run,
  props,
  window,
  shared,
  setShared,
  updates,
  layout,
  agents,
  spaces,
  machines,
  hc,
  checking,
  openOverlay,
  closeOverlay,
  readTextFile,
  appHome,
} from "herdr";

function formatMachine(name, compact = false) {
  if (!name) return compact ? "Local" : "This computer";
  return name.toLowerCase() === "wsl" ? "WSL" : name;
}

function machineKey(name) {
  return name ? name : "__local__";
}

// The server the sidebar filters by: "all", a listed machine key, or null when
// nothing valid is saved (a removed machine counts as nothing saved).
function selectedServer(list) {
  const key = shared("neonglass.machine");
  if (typeof key !== "string") return null;
  return key === "all" || list.some((m) => m.key === key) ? key : null;
}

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

const sidebarWidth = () => find(layout(), "sidebar")?.size?.px ?? Infinity;

function toggleSidebar() {
  const width = sidebarWidth();
  const isNarrow = width < 160;
  if (!isNarrow && Number.isFinite(width)) setShared("sidebar.width", width);
  setShared("sidebar.collapsed", !isNarrow);
  const saved = shared("sidebar.width");
  const restored = typeof saved === "number" && saved >= 160 ? saved : 280;
  run("layout.resize", { id: "sidebar", px: isNarrow ? restored : window()?.platform === "macos" ? 76 : 44 });
}

export default class ChromeWarm extends View {
  init(_props, cx) {
    this.extraMachines = [];
    this.hoveredRow = null;
    this.searchMod = "picker";
    if (!checking()) {
      cx.spawn(async (cx) => {
        try {
          if ((await readTextFile(`${appHome()}/mods/better-search/mod.json`)) !== null) {
            this.searchMod = "better-search";
            cx.notify();
          }
        } catch {}
      });
    }
    if (!_props?.footer && !checking()) {
      cx.spawn(async (cx) => {
        try {
          const r = await hc(["machine", "ls", "--json"]);
          if (r.code === 0) {
            this.extraMachines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary);
            cx.notify();
          }
        } catch {}
      });
    }
  }

  collectMachines(sp) {
    const map = new Map();
    for (const m of machines()) {
      const k = machineKey(m.name);
      map.set(k, { key: k, name: m.name ?? null, layout: m.layout ?? "ready" });
    }
    for (const m of this.extraMachines ?? []) {
      if (!m?.name) continue;
      const k = machineKey(m.name);
      if (!map.has(k)) map.set(k, { key: k, name: m.name, layout: "ready" });
    }
    for (const s of sp) {
      const k = machineKey(s.machine ?? null);
      if (!map.has(k)) map.set(k, { key: k, name: s.machine ?? null, layout: "ready" });
    }
    if (!map.has("__local__")) {
      map.set("__local__", { key: "__local__", name: null, layout: "ready" });
    }
    const counts = new Map();
    for (const s of sp) {
      const k = machineKey(s.machine ?? null);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const list = [...map.values()].map((m) => ({ ...m, count: counts.get(m.key) ?? 0 }));
    list.sort((a, b) => {
      if (a.count !== b.count) return b.count - a.count;
      if (a.name === null) return 1;
      if (b.name === null) return -1;
      return a.name.localeCompare(b.name);
    });
    return list;
  }

  button(id, iconEl, tip, action) {
    const t = theme();
    return div()
      .id(id)
      .size(26)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(7)
      .text_color(t.muted)
      .cursor_pointer()
      .tooltip(tip)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(action)
      .child(iconEl);
  }

  render() {
    const t = theme();
    const sbWidth = sidebarWidth();
    const collapsed = sbWidth < 160;
    const compactFooter = sbWidth < 252;

    if (props()?.machineMenu) {
      const sp = spaces();
      const list = this.collectMachines(sp);
      const selectedKey = selectedServer(list);
      const activeSpace = sp.find((s) => s.active);
      const effectiveKey = selectedKey ?? (activeSpace ? machineKey(activeSpace.machine ?? null) : (list[0]?.key ?? "__local__"));
      const overlayId = props()?.overlay;

      const statusColor = (st) => (st === "ready" ? t.done : st === "loading" ? t.working : t.blocked);

      const selectServer = (m) => {
        setShared("neonglass.machine", m.key);
        const owned = sp.filter((s) => (s.machine ?? null) === m.name);
        if (owned.length > 0 && !owned.some((s) => s.active)) {
          run("space.select", { id: owned[0].id });
        }
        if (overlayId) closeOverlay(overlayId);
      };

      const rows = list.map((m) => {
        const isCurrent = effectiveKey === m.key;
        const isHovered = this.hoveredRow === m.key;
        const label = formatMachine(m.name, false);
        return h_flex()
          .id(`srv-${m.key}`)
          .h(34)
          .px(8)
          .gap(8)
          .flex_none()
          .rounded(7)
          .items_center()
          .cursor_pointer()
          .when(isCurrent, (el) => el.bg(t.selected).border_1().border_color(t.input))
          .when(!isCurrent, (el) => el.border_1().border_color("#00000000").hover((s) => s.bg(t.hover)))
          .on_hover((on, cx) => {
            const nextHover = on ? m.key : this.hoveredRow === m.key ? null : this.hoveredRow;
            if (nextHover !== this.hoveredRow) {
              this.hoveredRow = nextHover;
              cx.notify();
            }
          })
          .on_click(() => selectServer(m))
          .child(div().size(6).flex_none().rounded(3).bg(statusColor(m.layout)))
          .child(
            svg(`mods/workspace-chrome/${m.name ? "server" : "monitor"}.svg`)
              .size(13.5)
              .flex_none()
              .text_color(isCurrent ? t.foreground : t.dim),
          )
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(13.5)
              .when(isCurrent, (el) => el.font_medium())
              .text_color(isCurrent ? t.foreground : t.muted)
              .child(label),
          )
          .when(isHovered, (el) =>
            el.child(
              div()
                .id(`srv-new-${m.key}`)
                .size(22)
                .flex_none()
                .flex()
                .items_center()
                .justify_center()
                .rounded(5)
                .text_color(t.dim)
                .tooltip(`New space on ${label}`)
                .hover((s) => s.bg(t.raised).text_color(t.foreground))
                .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                .on_click((_e, cx) => {
                  cx.stop_propagation();
                  setShared("neonglass.machine", m.key);
                  run("space.new", { machine: m.name ?? "" });
                  if (overlayId) closeOverlay(overlayId);
                })
                .child(svg("mods/workspace-chrome/plus.svg").size(12.5)),
            ),
          )
          .when(!isHovered, (el) =>
            el.child(
              div()
                .px(5)
                .py(0.5)
                .rounded(4)
                .bg(t.hover)
                .text_size(11)
                .text_color(t.dim)
                .child(String(m.count)),
            ),
          )
          .when(isCurrent, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(13).flex_none().text_color(t.working)));
      });

      const isAll = selectedKey === "all";
      return v_flex()
        .size_full()
        .min_h(0)
        .p(8)
        .gap(4)
        .bg(t.popover)
        .text_color(t.foreground)
        .child(
          h_flex()
            .h(22)
            .px(8)
            .flex_none()
            .items_center()
            .justify_between()
            .child(div().text_size(11.5).font_medium().text_color(t.dim).child("切换服务器")),
        )
        .child(v_flex().flex_1().min_h(0).gap(4).overflow_y_scrollbar().children(rows))
        .child(div().h(1).my(2).flex_none().bg(withAlpha(t.border, "80")))
        .child(
          h_flex()
            .id("srv-all")
            .h(30)
            .px(8)
            .gap(8)
            .flex_none()
            .rounded(7)
            .items_center()
            .cursor_pointer()
            .when(isAll, (el) => el.bg(t.selected).border_1().border_color(t.input))
            .when(!isAll, (el) => el.border_1().border_color("#00000000").hover((s) => s.bg(t.hover)))
            .on_click(() => {
              setShared("neonglass.machine", "all");
              if (overlayId) closeOverlay(overlayId);
            })
            .child(svg("mods/workspace-chrome/layers.svg").size(13).flex_none().text_color(isAll ? t.foreground : t.dim))
            .child(div().flex_1().text_size(13).text_color(isAll ? t.foreground : t.muted).child("全部服务器"))
            .when(isAll, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(13).flex_none().text_color(t.working))),
        )
        .child(
          h_flex()
            .id("srv-add")
            .h(30)
            .px(8)
            .gap(8)
            .flex_none()
            .rounded(7)
            .items_center()
            .cursor_pointer()
            .hover((s) => s.bg(t.hover))
            .on_click(() => {
              if (overlayId) closeOverlay(overlayId);
              run("mod.open", { name: "machine-add" });
            })
            .child(svg("mods/workspace-chrome/plus.svg").size(13).flex_none().text_color(t.dim))
            .child(div().flex_1().text_size(13).text_color(t.muted).child("添加服务器…")),
        );
    }

    if (props()?.footer) {
      const readyDot = () => div().size(6).rounded_full().bg(t.accent);
      if (collapsed) {
        const iconRow = (id, icon, tip, action, dot = false) => h_flex()
          .id(id)
          .relative()
          .size(20)
          .flex_none()
          .items_center()
          .justify_center()
          .rounded(5)
          .text_color(t.muted)
          .cursor_pointer()
          .tooltip(tip)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(action)
          .child(svg(`mods/workspace-chrome/${icon}.svg`).size(12))
          .when(dot, (el) => el.child(readyDot().absolute().top(2).right(2)));
        return h_flex()
          .size_full()
          .border_t(1)
          .border_color(withAlpha(t.border, "94"))
          .px(1)
          .gap(1)
          .items_center()
          .justify_center()
          .child(iconRow("machine", "server", "Add machine", () => run("mod.open", { name: "machine-add" })))
          .child(iconRow("settings", "settings", "Settings", () => run("app.settings"), Boolean(updates().app.ready)));
      }

      const view = shared("neonglass.view") === "spaces" ? "spaces" : "agents";
      const blocked = agents().filter((a) => a.status === "blocked").length;

      const switchBtn = (id, iconName, labelText, active, badgeDot = false) =>
        h_flex()
          .id(`nav-${id}`)
          .h(26)
          .px(compactFooter ? 5 : 7)
          .gap(compactFooter ? 4 : 5)
          .rounded(6)
          .items_center()
          .cursor_pointer()
          .text_size(compactFooter ? 12.5 : 14)
          .when(active, (el) =>
            el
              .bg(t.selected)
              .border_1()
              .border_color(t.input)
              .font_medium()
              .text_color(t.foreground),
          )
          .when(!active, (el) =>
            el
              .border_1()
              .border_color("#00000000")
              .text_color(t.muted)
              .hover((s) => s.text_color(t.foreground)),
          )
          .on_click(() => setShared("neonglass.view", id))
          .child(svg(`mods/workspace-chrome/${iconName}.svg`).size(compactFooter ? 12.5 : 13.5).flex_none())
          .child(labelText)
          .when(badgeDot, (el) => el.child(div().size(5.5).rounded(3).bg(t.blocked)));

      const toolBtn = (id, iconPath, tip, action, dot = false) =>
        div()
          .id(id)
          .relative()
          .size(24)
          .flex_none()
          .flex()
          .items_center()
          .justify_center()
          .rounded(6)
          .text_color(t.muted)
          .cursor_pointer()
          .tooltip(tip)
          .hover((s) => s.bg(t.raised).text_color(t.foreground))
          .on_click(action)
          .child(svg(iconPath).size(13.5))
          .when(dot, (el) => el.child(readyDot().absolute().top(3).right(3)));

      return h_flex()
        .size_full()
        .min_w(0)
        .border_t(1)
        .border_color(withAlpha(t.border, "9c"))
        .bg(withAlpha(t.raised, "35"))
        .px(compactFooter ? 6 : 10)
        .gap(4)
        .items_center()
        .justify_between()
        .child(
          h_flex()
            .min_w(0)
            .p(2)
            .gap(2)
            .rounded(8)
            .bg(withAlpha(t.chrome, "60"))
            .border_1()
            .border_color(withAlpha(t.border, "aa"))
            .items_center()
            .child(switchBtn("spaces", "layers", "Space", view === "spaces"))
            .child(switchBtn("agents", "terminal", "Agents", view === "agents", blocked > 0 && view !== "agents")),
        )
        .child(
          h_flex()
            .flex_none()
            .gap(compactFooter ? 1 : 2)
            .items_center()
            .child(toolBtn("glass-panel", "mods/neonglass-studio/sparkles.svg", "Glass & Wallpaper", () => run("mod.open", { name: "neonglass-studio" })))
            .child(toolBtn("machine", "mods/workspace-chrome/server.svg", "Add machine", () => run("mod.open", { name: "machine-add" })))
            .child(toolBtn("settings", "mods/workspace-chrome/settings.svg", "Settings (Ctrl+,)", () => run("app.settings"), Boolean(updates().app.ready))),
        );
    }

    const w = window();
    if (collapsed) {
      return h_flex()
        .size_full()
        .bg(withAlpha(t.raised, "48"))
        .border_b(1)
        .border_color(withAlpha(t.border, "80"))
        .pl(8)
        .pr(10)
        .gap(4)
        .items_center()
        .text_size(14)
        .when(!(w?.platform === "macos"), (el) =>
          el.child(
            this.button(
              "sidebar-toggle",
              svg("mods/workspace-chrome/sidebar.svg").size(14.5),
              "Expand sidebar",
              toggleSidebar,
            ),
          ),
        );
    }

    const blockedCount = agents().filter((a) => a.status === "blocked").length;
    const sp = spaces();
    const machineList = this.collectMachines(sp);
    const selectedKey = selectedServer(machineList);
    const activeSpace = sp.find((s) => s.active);
    const currentMachine =
      selectedKey === "all"
        ? null
        : machineList.find((m) => m.key === selectedKey) ??
          machineList.find((m) => m.key === machineKey(activeSpace?.machine ?? null)) ??
          machineList[0];
    const serverLabel = selectedKey === "all" ? "ALL" : formatMachine(currentMachine?.name ?? null, true);
    const serverDot =
      selectedKey === "all"
        ? t.accent
        : currentMachine?.layout === "ready"
          ? t.done
          : currentMachine?.layout === "loading"
            ? t.working
            : t.blocked;
    const menuHeight = Math.min(360, 130 + machineList.length * 38);

    return h_flex()
      .size_full()
      .bg(withAlpha(t.raised, "48"))
      .border_b(1)
      .border_color(withAlpha(t.border, "80"))
      .pl(10)
      .pr(10)
      .gap(4)
      .items_center()
      .text_size(14)
      .when(w?.platform === "macos" && !w?.fullscreen, (el) => el.pl(76))
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .gap(7)
          .items_center()
          .child(image("frame/welcome/herdr.png").size(19).rounded(5).flex_none())
          .when(sbWidth >= 215, (el) => el.child(div().flex_none().font_semibold().text_color(t.foreground).child("Herdr")))
          .child(
            h_flex()
              .id("server-switcher")
              .px(7)
              .h(24)
              .gap(5)
              .flex_initial()
              .min_w(0)
              .rounded(6)
              .bg(withAlpha(t.raised, "8c"))
              .border_1()
              .border_color(withAlpha(t.border, "d0"))
              .items_center()
              .cursor_pointer()
              .tooltip("切换服务器")
              .hover((s) => s.bg(t.raised).border_color(t.input))
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click(() =>
                openOverlay({
                  mod: "neonglass-chrome",
                  kind: "popup",
                  width: 244,
                  height: menuHeight,
                  props: { machineMenu: true },
                }),
              )
              .child(div().size(5.5).flex_none().rounded(3).bg(serverDot))
              .child(div().truncate().max_w(78).text_size(12.5).font_semibold().text_color(t.foreground).child(serverLabel))
              .child(svg("mods/workspace-chrome/chevron-down.svg").size(11.5).flex_none().text_color(t.muted)),
          )
          .when(blockedCount > 0, (el) =>
            el.child(
              div()
                .px(6)
                .py(1)
                .flex_none()
                .rounded(10)
                .bg(withAlpha(t.blocked, "26"))
                .border_1()
                .border_color(withAlpha(t.blocked, "66"))
                .text_size(11.5)
                .font_semibold()
                .text_color(t.blocked)
                .child(`${blockedCount}`),
            ),
          ),
      )
      .child(
        this.button(
          "search",
          svg("mods/workspace-chrome/search.svg").size(14.5),
          this.searchMod === "better-search" ? "Search (Ctrl+Alt+P)" : "Quick switcher",
          () => run("mod.open", { name: this.searchMod }),
        ),
      )
      .child(
        this.button(
          "sidebar-toggle",
          svg("mods/workspace-chrome/sidebar.svg").size(14.5),
          "Collapse sidebar",
          toggleSidebar,
        ),
      );
  }
}
