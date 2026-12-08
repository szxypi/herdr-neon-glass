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
  layoutOptions,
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

const BUS_SYM = Symbol.for("herdr.neonglass.bus.v4");
const STATE = new Map();
let NEXT_SID = 1;

function withAlphaRaw(c, hex) {
  if (typeof c !== "string" || !c.startsWith("#") || (c.length !== 7 && c.length !== 9)) return c;
  const a2 = parseInt(hex, 16) / 255;
  if (Number.isNaN(a2)) return c;
  const a1 = c.length === 9 ? parseInt(c.slice(7, 9), 16) / 255 : 1;
  return c.slice(0, 7) + Math.max(0, Math.min(255, Math.round(a1 * a2 * 255))).toString(16).padStart(2, "0");
}

function getBus() {
  let b = globalThis[BUS_SYM];
  if (!b) {
    b = {
      waveAt: -1,
      waveId: 0,
      seen: new Set(),
      w: Object.create(null),
      alpha: new Map(),
      palKey: "",
      palId: 0,
      pal: null,
      termAt: -1,
      termChildMap: null,
      termKey: "",
      termSubSig: "",
      keysAt: -1,
      keysVal: null,
      keysVer: 0,
      keyFmt: new Map(),
      updAt: -1,
      updReady: false,
      homeVal: null,
      folders: new Map(),
      cleanMap: new Map(),
      partsMap: new Map(),
      avatarMap: new Map(),
      extraMachines: [],
      extraMachinesLoaded: false,
      extraMachinesBusy: false,
      extraMachinesRev: 0,
      endScheduled: false,
      begin(instId, acx) {
        const now = performance.now();
        if (this.waveAt < 0 || this.seen.has(instId) || now - this.waveAt > 2.0) {
          this.waveAt = now;
          this.waveId++;
          this.seen.clear();
          this.w = Object.create(null);
          if (acx && !this.endScheduled) {
            this.endScheduled = true;
            try {
              acx.timer.after(0, () => {
                this.endScheduled = false;
                this.waveAt = -1;
                this.seen.clear();
              });
            } catch {
              this.endScheduled = false;
            }
          }
        }
        this.seen.add(instId);
        return this;
      },
      invalidate(all = false) {
        this.waveAt = -1;
        this.seen.clear();
        if (all) {
          this.termAt = -1;
          this.keysAt = -1;
        }
      },
      wave(k, fn) {
        return k in this.w ? this.w[k] : (this.w[k] = fn());
      },
      withAlpha(c, hex) {
        const key = `${c}|${hex}`;
        let hit = this.alpha.get(key);
        if (hit !== undefined) return hit;
        hit = withAlphaRaw(c, hex);
        if (this.alpha.size < 512) this.alpha.set(key, hit);
        return hit;
      },
    };
    globalThis[BUS_SYM] = b;
  }
  return b;
}

function doRun(cmd, args) {
  const structural = cmd.startsWith("layout.") || cmd.startsWith("app.") || cmd.startsWith("window.");
  getBus().invalidate(structural);
  return run(cmd, args);
}

function doSetShared(key, value) {
  getBus().invalidate(false);
  return setShared(key, value);
}

function walkLayout(node, out) {
  if (!node) return;
  const id = node.id;
  if (id === "sidebar") out.sidebar = node;
  else if (id === "panel") out.panel = node;
  else if (id === "panel-body") out.panelBody = node;
  if (!out.paneFrame && !node.hidden && node.content?.tab && node.content.pane) {
    out.paneFrame = node.content.pane;
  }
  const ch = node.children;
  if (ch) {
    for (let i = 0; i < ch.length; i++) walkLayout(ch[i], out);
  }
}

function getLayoutNodes(bus) {
  return bus.wave("layoutNodes", () => {
    const root = bus.wave("layout", layout);
    const out = { root, sidebar: null, panel: null, panelBody: null, paneFrame: null };
    walkLayout(root, out);
    return out;
  });
}

function getPalette(bus) {
  return bus.wave("palette", () => {
    const t = bus.wave("theme", theme);
    const cur = bus.pal;
    if (cur) {
      const pt = cur.t;
      if (
        t.background === pt.background &&
        t.raised === pt.raised &&
        t.border === pt.border &&
        t.selected === pt.selected &&
        t.input === pt.input &&
        t.accent === pt.accent &&
        t.working === pt.working &&
        t.blocked === pt.blocked &&
        t.chrome === pt.chrome &&
        t.foreground === pt.foreground &&
        t.hover === pt.hover
      ) {
        return cur;
      }
    }
    const wa = (c, h) => bus.withAlpha(c, h);
    bus.palId++;
    bus.pal = {
      id: bus.palId,
      t,
      border80: wa(t.border, "80"),
      border94: wa(t.border, "94"),
      border9c: wa(t.border, "9c"),
      borderaa: wa(t.border, "aa"),
      borderb2: wa(t.border, "b2"),
      borderb8: wa(t.border, "b8"),
      borderc4: wa(t.border, "c4"),
      borderd0: wa(t.border, "d0"),
      border66: wa(t.border, "66"),
      border72: wa(t.border, "72"),
      raised2a: wa(t.raised, "2a"),
      raised30: wa(t.raised, "30"),
      raised35: wa(t.raised, "35"),
      raised48: wa(t.raised, "48"),
      raised55: wa(t.raised, "55"),
      raised5c: wa(t.raised, "5c"),
      raised80: wa(t.raised, "80"),
      raised8c: wa(t.raised, "8c"),
      raisedb0: wa(t.raised, "b0"),
      chrome60: wa(t.chrome, "60"),
      selected4c: wa(t.selected, "4c"),
      selected80: wa(t.selected, "80"),
      inputd8: wa(t.input, "d8"),
      blocked26: wa(t.blocked, "26"),
      blocked28: wa(t.blocked, "28"),
      blocked33: wa(t.blocked, "33"),
      blocked66: wa(t.blocked, "66"),
      working1f: wa(t.working, "1f"),
      working26: wa(t.working, "26"),
      done26: wa(t.done, "26"),
      accent24: wa(t.accent, "24"),
      accent38: wa(t.accent, "38"),
      accent55: wa(t.accent, "55"),
      fg5c: wa(t.foreground, "5c"),
    };
    return bus.pal;
  });
}

function getAgentStats(bus) {
  return bus.wave("agentStats", () => {
    const list = bus.wave("agents", agents);
    let working = 0;
    let blocked = 0;
    for (let i = 0; i < list.length; i++) {
      const st = list[i].status;
      if (st === "working") working++;
      else if (st === "blocked") blocked++;
    }
    return { list, total: list.length, working, blocked };
  });
}

function getUpdateReady(bus) {
  const now = bus.waveAt >= 0 ? bus.waveAt : performance.now();
  if (bus.updAt >= 0 && now - bus.updAt < 60000) return bus.updReady;
  bus.updAt = now;
  bus.updReady = Boolean(updates()?.app?.ready);
  return bus.updReady;
}

function formatMachine(name, compact = false) {
  if (!name) return compact ? "Local" : "This computer";
  return name.toLowerCase() === "wsl" ? "WSL" : name;
}

function machineKey(name) {
  return name ? name : "__local__";
}

function selectedServer(list) {
  const key = shared("neonglass.machine");
  if (typeof key !== "string") return null;
  return key === "all" || list.some((m) => m.key === key) ? key : null;
}

const DEFAULT_SIDEBAR_WIDTH = 280;

function toggleSidebar() {
  const bus = getBus();
  bus.invalidate(true);
  const sidebar = getLayoutNodes(bus).sidebar;
  const width = sidebar?.size?.px ?? Infinity;
  const isNarrow = width < 160;
  const saved = shared("sidebar.width");
  const restored = typeof saved === "number" && saved >= 160 ? saved : DEFAULT_SIDEBAR_WIDTH;
  if (sidebar?.hidden || isNarrow) {
    doSetShared("sidebar.collapsed", false);
    if (isNarrow) doRun("layout.resize", { id: "sidebar", px: restored });
    if (sidebar?.hidden) doRun("layout.show", { id: "sidebar" });
    return;
  }
  if (Number.isFinite(width)) doSetShared("sidebar.width", width);
  doSetShared("sidebar.collapsed", true);
  const mode = layoutOptions().sidebar_button === "hide" ? "hide" : "rail";
  if (mode === "hide") {
    doRun("layout.hide", { id: "sidebar" });
  } else {
    const rw = window()?.platform === "macos" ? 76 : 44;
    doRun("layout.resize", { id: "sidebar", px: rw });
  }
}

function collectMachines(bus, sp) {
  const map = new Map();
  const ms = bus.wave("machines", machines);
  for (let i = 0; i < ms.length; i++) {
    const m = ms[i];
    const k = machineKey(m.name);
    map.set(k, { key: k, name: m.name ?? null, layout: m.layout ?? "ready" });
  }
  const extra = bus.extraMachines;
  for (let i = 0; i < extra.length; i++) {
    const m = extra[i];
    if (!m?.name) continue;
    const k = machineKey(m.name);
    if (!map.has(k)) map.set(k, { key: k, name: m.name, layout: "ready" });
  }
  const counts = new Map();
  for (let i = 0; i < sp.length; i++) {
    const s = sp[i];
    const k = machineKey(s.machine ?? null);
    if (!map.has(k)) map.set(k, { key: k, name: s.machine ?? null, layout: "ready" });
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  if (!map.has("__local__")) {
    map.set("__local__", { key: "__local__", name: null, layout: "ready" });
  }
  const list = [];
  for (const m of map.values()) {
    list.push({ key: m.key, name: m.name, layout: m.layout, count: counts.get(m.key) ?? 0 });
  }
  list.sort((a, b) => {
    if (a.count !== b.count) return b.count - a.count;
    if (a.name === null) return 1;
    if (b.name === null) return -1;
    return a.name.localeCompare(b.name);
  });
  return list;
}

function iconBtn(t, id, iconEl, tip, action) {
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

function buildFooter(snap) {
  const { pal, collapsed, compactFooter, view, hasBlocked, updateReady } = snap;
  const t = pal.t;
  const readyDot = () => div().size(6).rounded_full().bg(t.accent);

  if (collapsed) {
    const iconRow = (id, icon, tip, action, dot = false) =>
      h_flex()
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
      .border_color(pal.border94)
      .px(1)
      .gap(1)
      .items_center()
      .justify_center()
      .child(iconRow("machine", "server", "Add machine", () => doRun("mod.open", { name: "machine-add" })))
      .child(iconRow("settings", "settings", "Settings", () => doRun("app.settings"), updateReady));
  }

  const switchBtn = (id, iconName, labelText, active, badgeDot = false) =>
    h_flex()
      .id(`nav-${id}`)
      .h(26)
      .px((compactFooter ? 5 : 7) + (active ? 0 : 1))
      .gap(compactFooter ? 4 : 5)
      .rounded(6)
      .items_center()
      .cursor_pointer()
      .text_size(compactFooter ? 12.5 : 14)
      .when(active, (el) => el.bg(t.selected).border_1().border_color(t.input).font_medium().text_color(t.foreground))
      .when(!active, (el) => el.text_color(t.muted).hover((s) => s.text_color(t.foreground)))
      .on_click(() => doSetShared("neonglass.view", id))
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
    .border_color(pal.border9c)
    .bg(pal.raised35)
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
        .bg(pal.chrome60)
        .border_1()
        .border_color(pal.borderaa)
        .items_center()
        .child(switchBtn("spaces", "layers", "Space", view === "spaces"))
        .child(switchBtn("agents", "terminal", "Agents", view === "agents", hasBlocked && view !== "agents")),
    )
    .child(
      h_flex()
        .flex_none()
        .gap(compactFooter ? 1 : 2)
        .items_center()
        .child(toolBtn("glass-panel", "mods/neonglass-studio/sparkles.svg", "Glass & Wallpaper", () => doRun("mod.open", { name: "neonglass-studio" })))
        .child(toolBtn("machine", "mods/workspace-chrome/server.svg", "Add machine", () => doRun("mod.open", { name: "machine-add" })))
        .child(toolBtn("settings", "mods/workspace-chrome/settings.svg", "Settings (Ctrl+,)", () => doRun("app.settings"), updateReady)),
    );
}

function buildBrand(snap) {
  const { pal, collapsed, showTitle, isFullscreen, isMac, blockedCount, serverLabel, serverDot, menuHeight, sbMode, searchMod } = snap;
  const t = pal.t;

  if (collapsed) {
    return h_flex()
      .size_full()
      .bg(pal.raised48)
      .border_b(1)
      .border_color(pal.border80)
      .pl(8)
      .pr(10)
      .gap(4)
      .items_center()
      .text_size(14)
      .when(!isMac, (el) =>
        el.child(iconBtn(t, "sidebar-toggle", svg("mods/workspace-chrome/sidebar.svg").size(14.5), "Expand sidebar", toggleSidebar)),
      );
  }

  return h_flex()
    .size_full()
    .bg(pal.raised48)
    .border_b(1)
    .border_color(pal.border80)
    .pl(isMac && !isFullscreen ? 76 : 10)
    .pr(10)
    .gap(4)
    .items_center()
    .text_size(14)
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .gap(7)
        .items_center()
        .child(image("frame/welcome/herdr.png").size(19).rounded(5).flex_none())
        .when(showTitle, (el) => el.child(div().flex_none().font_semibold().text_color(t.foreground).child("Herdr")))
        .child(
          h_flex()
            .id("server-switcher")
            .px(7)
            .h(24)
            .gap(5)
            .flex_initial()
            .min_w(0)
            .rounded(6)
            .bg(pal.raised8c)
            .border_1()
            .border_color(pal.borderd0)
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
              .bg(pal.blocked26)
              .border_1()
              .border_color(pal.blocked66)
              .text_size(11.5)
              .font_semibold()
              .text_color(t.blocked)
              .child(String(blockedCount)),
          ),
        ),
    )
    .child(
      iconBtn(
        t,
        "search",
        svg("mods/workspace-chrome/search.svg").size(14.5),
        searchMod === "better-search" ? "Search (Ctrl+Alt+P)" : "Quick switcher",
        () => doRun("mod.open", { name: searchMod }),
      ),
    )
    .child(
      iconBtn(
        t,
        "sidebar-toggle",
        svg("mods/workspace-chrome/sidebar.svg").size(14.5),
        sbMode === "hide" ? "Hide sidebar" : "Collapse sidebar",
        toggleSidebar,
      ),
    );
}

class BodySlot extends View {
  init(p) {
    this.sid = p?.sid;
  }
  render() {
    const snap = STATE.get(this.sid);
    if (!snap) return div();
    return snap.kind === "footer" ? buildFooter(snap) : buildBrand(snap);
  }
}

class SingleSlot {
  constructor(cx, sid, checkMode) {
    this.acx = cx;
    this.checkMode = checkMode;
    this.ent = cx.new(BodySlot, { sid });
    this.sig = null;
    this.scheduled = false;
    this.closed = false;
  }

  render(sig) {
    if (this.sig === null) {
      this.sig = sig;
      return this.ent;
    }
    if (sig !== this.sig) {
      this.sig = sig;
      if (!this.scheduled && !this.checkMode && !this.closed) {
        this.scheduled = true;
        try {
          this.acx.timer.after(0, (tcx) => {
            this.scheduled = false;
            if (this.closed) return;
            try {
              tcx.notify(this.ent);
            } catch {}
          });
        } catch {
          this.scheduled = false;
        }
      }
    }
    return this.ent;
  }

  close() {
    this.closed = true;
  }
}

export default class NeonGlassChrome extends View {
  init(_props, cx) {
    const p = _props ?? props();
    this.isFooter = Boolean(p?.footer);
    this.isMenu = Boolean(p?.machineMenu);
    this.hoveredRow = null;
    this.searchMod = "picker";
    this.sid = `ngc-${NEXT_SID++}`;
    this.instId = this.isFooter ? "neonglass-chrome-footer" : this.isMenu ? `neonglass-chrome-menu-${this.sid}` : "neonglass-chrome-brand";
    this._fastOk = false;
    this._brandPrev = [];
    this._brandLen = -1;
    const isCheck = checking();
    if (!this.isMenu) {
      this.gate = new SingleSlot(cx, this.sid, isCheck);
    }
    if (!this.isFooter && !this.isMenu && !isCheck) {
      cx.spawn(async (asyncCx) => {
        try {
          if ((await readTextFile(`${appHome()}/mods/better-search/mod.json`)) !== null) {
            this.searchMod = "better-search";
            getBus().invalidate(false);
            asyncCx.notify();
          }
        } catch {}
      });
    }
    if (!this.isFooter && !isCheck) {
      const bus = getBus();
      if (!bus.extraMachinesLoaded && !bus.extraMachinesBusy) {
        bus.extraMachinesBusy = true;
        cx.spawn(async (asyncCx) => {
          try {
            const r = await hc(["machine", "ls", "--json"]);
            if (r.code === 0) {
              bus.extraMachines = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary);
              bus.extraMachinesLoaded = true;
              bus.extraMachinesRev = (bus.extraMachinesRev ?? 0) + 1;
              bus.invalidate(false);
              asyncCx.notify();
            }
          } catch {} finally {
            bus.extraMachinesBusy = false;
          }
        });
      }
    }
  }

  close() {
    this.gate?.close();
    STATE.delete(this.sid);
  }

  renderMachineMenu(bus, pal) {
    const t = pal.t;
    const sp = bus.wave("spaces", spaces);
    const list = collectMachines(bus, sp);
    const selectedKey = selectedServer(list);
    const activeSpace = bus.wave("activeSpace", () => sp.find((s) => s.active) ?? null);
    const effectiveKey = selectedKey ?? (activeSpace ? machineKey(activeSpace.machine ?? null) : (list[0]?.key ?? "__local__"));
    const overlayId = props()?.overlay;

    const statusColor = (st) => (st === "ready" ? t.done : st === "loading" ? t.working : t.blocked);

    const selectServer = (m) => {
      doSetShared("neonglass.machine", m.key);
      const owned = sp.filter((s) => (s.machine ?? null) === m.name);
      if (owned.length > 0 && !owned.some((s) => s.active)) {
        doRun("space.select", { id: owned[0].id });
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
        .px(isCurrent ? 8 : 9)
        .gap(8)
        .flex_none()
        .rounded(7)
        .items_center()
        .cursor_pointer()
        .when(isCurrent, (el) => el.bg(t.selected).border_1().border_color(t.input))
        .when(!isCurrent, (el) => el.hover((s) => s.bg(t.hover)))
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
                doSetShared("neonglass.machine", m.key);
                doRun("space.new", { machine: m.name ?? "" });
                if (overlayId) closeOverlay(overlayId);
              })
              .child(svg("mods/workspace-chrome/plus.svg").size(12.5)),
          ),
        )
        .when(!isHovered, (el) =>
          el.child(div().px(5).py(0.5).rounded(4).bg(t.hover).text_size(11).text_color(t.dim).child(String(m.count))),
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
      .child(div().h(1).my(2).flex_none().bg(pal.border80))
      .child(
        h_flex()
          .id("srv-all")
          .h(30)
          .px(isAll ? 8 : 9)
          .gap(8)
          .flex_none()
          .rounded(7)
          .items_center()
          .cursor_pointer()
          .when(isAll, (el) => el.bg(t.selected).border_1().border_color(t.input))
          .when(!isAll, (el) => el.hover((s) => s.bg(t.hover)))
          .on_click(() => {
            doSetShared("neonglass.machine", "all");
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
          .px(9)
          .gap(8)
          .flex_none()
          .rounded(7)
          .items_center()
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_click(() => {
            if (overlayId) closeOverlay(overlayId);
            doRun("mod.open", { name: "machine-add" });
          })
          .child(svg("mods/workspace-chrome/plus.svg").size(13).flex_none().text_color(t.dim))
          .child(div().flex_1().text_size(13).text_color(t.muted).child("添加服务器…")),
      );
  }

  render() {
    const bus = getBus().begin(this.instId, this.gate?.checkMode ? null : this.gate?.acx);
    const pal = getPalette(bus);
    const t = pal.t;

    if (this.isMenu) {
      return this.renderMachineMenu(bus, pal);
    }

    const sbWidth = getLayoutNodes(bus).sidebar?.size?.px ?? Infinity;
    const collapsed = sbWidth < 160;

    if (this.isFooter) {
      const compactFooter = sbWidth < 252;
      const view = shared("neonglass.view") === "spaces" ? "spaces" : "agents";
      const hasBlocked = getAgentStats(bus).blocked > 0;
      const updateReady = getUpdateReady(bus);
      if (
        this._fastOk &&
        this.gate &&
        this.gate.sig !== null &&
        this._palId === pal.id &&
        this._collapsed === collapsed &&
        this._compactFooter === compactFooter &&
        this._view === view &&
        this._hasBlocked === hasBlocked &&
        this._updateReady === updateReady
      ) {
        return this.gate.ent;
      }
      const sig = `${collapsed ? 1 : 0}|${compactFooter ? 1 : 0}|${view}|${hasBlocked ? 1 : 0}|${updateReady ? 1 : 0}|${pal.id}`;
      const saveFooterFast = () => {
        this._palId = pal.id;
        this._collapsed = collapsed;
        this._compactFooter = compactFooter;
        this._view = view;
        this._hasBlocked = hasBlocked;
        this._updateReady = updateReady;
        this._fastOk = Boolean(this.gate && this.gate.sig !== null);
      };
      if (this.gate && this.gate.sig === sig) {
        saveFooterFast();
        return this.gate.ent;
      }
      const snap = { kind: "footer", pal, collapsed, compactFooter, view, hasBlocked, updateReady };
      STATE.set(this.sid, snap);
      const out = this.gate ? this.gate.render(sig) : buildFooter(snap);
      saveFooterFast();
      return out;
    }

    const w = bus.wave("window", window);
    const isFullscreen = Boolean(w?.fullscreen);
    const isMac = w?.platform === "macos";

    if (collapsed) {
      if (
        this._fastOk &&
        this.gate &&
        this.gate.sig !== null &&
        this._collapsed === true &&
        this._palId === pal.id &&
        this._fs === isFullscreen &&
        this._mac === isMac
      ) {
        return this.gate.ent;
      }
      const sig = `1|${isFullscreen ? 1 : 0}|${isMac ? 1 : 0}|${pal.id}`;
      const saveColFast = () => {
        this._collapsed = true;
        this._palId = pal.id;
        this._fs = isFullscreen;
        this._mac = isMac;
        this._fastOk = Boolean(this.gate && this.gate.sig !== null);
      };
      if (this.gate && this.gate.sig === sig) {
        saveColFast();
        return this.gate.ent;
      }
      const snap = { kind: "brand", pal, collapsed: true, isFullscreen, isMac };
      STATE.set(this.sid, snap);
      const out = this.gate ? this.gate.render(sig) : buildBrand(snap);
      saveColFast();
      return out;
    }

    const blockedCount = getAgentStats(bus).blocked;
    const sp = bus.wave("spaces", spaces);
    const ms = bus.wave("machines", machines);
    const showTitle = sbWidth >= 215;
    const sbMode = bus.wave("layoutOptions", layoutOptions).sidebar_button === "hide" ? "hide" : "rail";
    const rawSrv = shared("neonglass.machine");
    const extraRev = bus.extraMachinesRev ?? 0;
    const searchMod = this.searchMod;

    if (
      this._fastOk &&
      this.gate &&
      this.gate.sig !== null &&
      this._collapsed === false &&
      this._palId === pal.id &&
      this._showTitle === showTitle &&
      this._fs === isFullscreen &&
      this._mac === isMac &&
      this._blockedCount === blockedCount &&
      this._rawSrv === rawSrv &&
      this._sbMode === sbMode &&
      this._extraRev === extraRev &&
      this._searchMod === searchMod
    ) {
      const prev = this._brandPrev;
      const expectLen = 2 + ms.length * 2 + sp.length * 3;
      if (this._brandLen === expectLen && prev[0] === ms.length && prev[1] === sp.length) {
        let k = 2;
        let same = true;
        for (let i = 0; i < ms.length; i++) {
          const m = ms[i];
          if (prev[k++] !== m.name || prev[k++] !== m.layout) {
            same = false;
            break;
          }
        }
        if (same) {
          for (let i = 0; i < sp.length; i++) {
            const s = sp[i];
            if (prev[k++] !== s.id || prev[k++] !== s.machine || prev[k++] !== s.active) {
              same = false;
              break;
            }
          }
        }
        if (same) return this.gate.ent;
      }
    }

    const machineList = collectMachines(bus, sp);
    const selectedKey = selectedServer(machineList);
    const activeSpace = bus.wave("activeSpace", () => sp.find((s) => s.active) ?? null);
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
    const sig = `0|${showTitle ? 1 : 0}|${isFullscreen ? 1 : 0}|${isMac ? 1 : 0}|${blockedCount}|${serverLabel}|${serverDot}|${menuHeight}|${sbMode}|${searchMod}|${pal.id}`;
    const saveBrandFast = () => {
      this._collapsed = false;
      this._palId = pal.id;
      this._showTitle = showTitle;
      this._fs = isFullscreen;
      this._mac = isMac;
      this._blockedCount = blockedCount;
      this._rawSrv = rawSrv;
      this._sbMode = sbMode;
      this._extraRev = extraRev;
      this._searchMod = searchMod;
      const prev = this._brandPrev;
      let k = 0;
      prev[k++] = ms.length;
      prev[k++] = sp.length;
      for (let i = 0; i < ms.length; i++) {
        prev[k++] = ms[i].name;
        prev[k++] = ms[i].layout;
      }
      for (let i = 0; i < sp.length; i++) {
        prev[k++] = sp[i].id;
        prev[k++] = sp[i].machine;
        prev[k++] = sp[i].active;
      }
      this._brandLen = k;
      this._fastOk = Boolean(this.gate && this.gate.sig !== null);
    };
    if (this.gate && this.gate.sig === sig) {
      saveBrandFast();
      return this.gate.ent;
    }
    const snap = {
      kind: "brand",
      pal,
      collapsed: false,
      showTitle,
      isFullscreen,
      isMac,
      blockedCount,
      serverLabel,
      serverDot,
      menuHeight,
      sbMode,
      searchMod,
    };
    STATE.set(this.sid, snap);
    const out = this.gate ? this.gate.render(sig) : buildBrand(snap);
    saveBrandFast();
    return out;
  }
}
