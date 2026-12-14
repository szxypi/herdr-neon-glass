import { View, div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, props, run, theme, home, layout, checking } from "herdr";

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

function parseHexColor(c) {
  if (typeof c !== "string" || !c.startsWith("#") || (c.length !== 7 && c.length !== 9)) return null;
  const r = parseInt(c.slice(1, 3), 16);
  const g = parseInt(c.slice(3, 5), 16);
  const b = parseInt(c.slice(5, 7), 16);
  const a = c.length === 9 ? parseInt(c.slice(7, 9), 16) : 255;
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a)) return null;
  return { rgb: c.slice(0, 7), a };
}

function hexByte(n) {
  return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
}

function rgbAlpha(rgb, alpha255) {
  return `${rgb}${hexByte(alpha255)}`;
}

let GLASS_PANE_PAL_ID = -1;
let GLASS_PANE_COLORS = null;

function glassTabColors(pal) {
  if (GLASS_PANE_PAL_ID === pal.id && GLASS_PANE_COLORS) return GLASS_PANE_COLORS;
  const t = pal.t;
  const raised = parseHexColor(t.raised);
  let out;
  if (raised && raised.a < 255) {
    const scale = Math.max(0.85, Math.min(1.15, raised.a / 40));
    const aTray = Math.round(18 * scale) / 255;
    const aTab = Math.round(28 * scale) / 255;
    const aHead = aTray + aTab - aTray * aTab;
    const aDimHead = Math.round(18 * scale) / 255;
    out = {
      head: rgbAlpha(raised.rgb, aHead * 255),
      dimHead: rgbAlpha(raised.rgb, aDimHead * 255),
      headBorder: t.border,
    };
  } else {
    const s = t?.surface;
    const solidSurface = typeof s === "string" && s.startsWith("#") && s.length >= 7 ? s.slice(0, 7) : t.selected;
    out = {
      head: solidSurface,
      dimHead: pal.raised30,
      headBorder: pal.border80,
    };
  }
  GLASS_PANE_PAL_ID = pal.id;
  GLASS_PANE_COLORS = out;
  return out;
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
  getBus().invalidate(false);
  return run(cmd, args);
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

function getPaneMaps(bus) {
  return bus.wave("paneMaps", () => {
    const all = bus.wave("panes", panes);
    const byId = new Map();
    const countByTab = new Map();
    const leads = new Map();
    for (let i = 0; i < all.length; i++) {
      const p = all[i];
      byId.set(p.pane, p);
      countByTab.set(p.tab, (countByTab.get(p.tab) ?? 0) + 1);
      if (p.terminal) {
        const cur = leads.get(p.tab);
        if (!cur || (!cur.program?.agent && (p.program?.agent || (!cur.focused && p.focused)))) {
          leads.set(p.tab, p);
        }
      }
    }
    return { all, byId, countByTab, leads };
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
        t.surface === pt.surface &&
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

function formatFolder(bus, cwd) {
  if (!cwd) return "";
  const hit = bus.folders.get(cwd);
  if (hit !== undefined) return hit;
  if (bus.homeVal === null) {
    const h = home() || "";
    const normHome = h.replace(/\\/g, "/").replace(/\/+$/, "");
    const winStyle = /^[A-Za-z]:\//.test(normHome);
    bus.homeVal = { normHome, winStyle, cmpHome: winStyle ? normHome.toLowerCase() : normHome };
  }
  const { normHome, winStyle, cmpHome } = bus.homeVal;
  let out;
  if (normHome) {
    const normCwd = cwd.replace(/\\/g, "/");
    const cmpCwd = winStyle ? normCwd.toLowerCase() : normCwd;
    if (cmpCwd === cmpHome) out = "~";
    else if (cmpCwd.startsWith(cmpHome + "/")) out = "~" + normCwd.slice(normHome.length);
    else out = cwd.replace(/^\/home\/[^/]+(?=\/|$)/, "~");
  } else {
    out = cwd.replace(/^\/home\/[^/]+(?=\/|$)/, "~");
  }
  if (bus.folders.size >= 256) bus.folders.clear();
  bus.folders.set(cwd, out);
  return out;
}

function progIcon(iconPath, tint, size, color) {
  if (!iconPath) return null;
  return tint ? svg(iconPath).size(size).flex_none().text_color(color) : image(iconPath).w(size).h(size).flex_none();
}

function actionBtn(t, id, iconName, tip, command, args) {
  return div()
    .id(id)
    .size(22)
    .flex()
    .items_center()
    .justify_center()
    .rounded(6)
    .text_color(t.muted)
    .cursor_pointer()
    .tooltip(tip)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation();
      doRun(command, args);
    })
    .child(svg(`mods/pane/${iconName}.svg`).size(13));
}

function buildPaneHeader(snap) {
  const { pal, glass, pane, name, iconPath, iconTint, focused, zoomed, tabPaneCount, splitTab, cwdText, branch, addr, st, bottom, accentLine } = snap;
  const t = pal.t;
  const dimmed = splitTab && !focused;
  const pic = progIcon(iconPath, iconTint, 14, focused ? t.foreground : t.dim);
  const headBg = bottom ? (focused ? pal.raised48 : pal.raised30) : dimmed ? glass.dimHead : glass.head;
  const headBorder = splitTab ? (focused ? accentLine : pal.border80) : glass.headBorder;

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
    .on_click(() => doRun("pane.focus", { pane }))
    .on_mouse_down("left", (e) => {
      if (e.click_count === 2) doRun("pane.zoom", { pane });
    })
    .when(Boolean(pic), (el) => el.child(pic))
    .child(div().flex_none().truncate().max_w(240).font_semibold().text_color(focused ? t.foreground : t.muted).child(name))
    .when(zoomed, (el) =>
      el.child(
        h_flex()
          .id(`ph-zoomed-${pane}`)
          .flex_none()
          .h(20)
          .px(7)
          .gap(4)
          .items_center()
          .rounded(5)
          .bg(pal.accent24)
          .border_1()
          .border_color(pal.accent55)
          .text_size(11)
          .font_medium()
          .text_color(t.accent)
          .cursor_pointer()
          .hover((s) => s.bg(pal.accent38))
          .tooltip("Show all panes")
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => {
            cx.stop_propagation();
            doRun("pane.zoom", { pane });
          })
          .child(svg("mods/pane/unzoom.svg").size(11.5))
          .child(`Zoomed (${tabPaneCount})`),
      ),
    )
    .when(Boolean(cwdText), (el) =>
      el.child(
        div()
          .flex_initial()
          .min_w(0)
          .truncate()
          .px(7)
          .py(1)
          .rounded(6)
          .bg(dimmed ? pal.raised2a : pal.raised55)
          .border_1()
          .border_color(dimmed ? pal.border66 : pal.borderc4)
          .text_size(11.5)
          .text_color(t.muted)
          .child(cwdText),
      ),
    )
    .when(Boolean(branch), (el) =>
      el.child(
        h_flex()
          .flex_initial()
          .min_w(0)
          .max_w(160)
          .gap(4)
          .items_center()
          .px(6)
          .py(1)
          .rounded(6)
          .bg(dimmed ? pal.raised2a : pal.raised35)
          .border_1()
          .border_color(dimmed ? pal.border66 : pal.border9c)
          .text_size(11.5)
          .text_color(t.muted)
          .tooltip(branch)
          .child(svg("mods/workspace-chrome/branch.svg").size(11).flex_none().text_color(t.dim))
          .child(div().min_w(0).truncate().child(branch)),
      ),
    )
    .when(Boolean(addr), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.dim).child(addr)))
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
          .bg(pal.working1f)
          .child(div().size(6.5).flex_none().rounded(4).bg(t.working))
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
          .bg(pal.blocked26)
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
        .child(actionBtn(t, `ph-r-${pane}`, "split-right", "Split right (Ctrl+Shift+O)", "pane.split", { direction: "right", pane }))
        .child(actionBtn(t, `ph-d-${pane}`, "split-down", "Split down (Ctrl+Shift+E)", "pane.split", { direction: "down", pane }))
        .child(actionBtn(t, `ph-z-${pane}`, zoomed ? "unzoom" : "zoom", zoomed ? "Unzoom" : "Zoom (Ctrl+Shift+Z)", "pane.zoom", { pane }))
        .child(actionBtn(t, `ph-x-${pane}`, "close", "Close pane (Ctrl+Shift+X)", "pane.close", { pane })),
    );
}

class PaneSlot extends View {
  init(p) {
    this.sid = p?.sid;
  }
  render() {
    const snap = STATE.get(this.sid);
    return snap ? buildPaneHeader(snap) : div();
  }
}

class SingleSlot {
  constructor(cx, sid, checkMode) {
    this.acx = cx;
    this.checkMode = checkMode;
    this.ent = cx.new(PaneSlot, { sid });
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

export default class NeonGlassPane extends View {
  init(_props, cx) {
    this.sid = `ngp-${NEXT_SID++}`;
    this.paneId = (_props ?? props())?.pane ?? null;
    this.instId = `neonglass-pane-${this.paneId ?? this.sid}`;
    this.gate = new SingleSlot(cx, this.sid, checking());
    this._fastOk = false;
  }

  close() {
    this.gate?.close();
    STATE.delete(this.sid);
  }

  render() {
    const myId = this.paneId ?? props()?.pane;
    const bus = getBus().begin(this.instId, this.gate?.checkMode ? null : this.gate?.acx);
    const { byId, countByTab } = getPaneMaps(bus);
    const p = myId ? byId.get(myId) : null;
    if (!p) return div();

    const pal = getPalette(bus);
    const bottom = getLayoutNodes(bus).paneFrame?.header?.position === "bottom";
    const tabPaneCount = countByTab.get(p.tab) ?? 1;
    const progKey = p.program?.key ?? null;
    if (
      this._fastOk &&
      this.gate &&
      this.gate.sig !== null &&
      this._palId === pal.id &&
      this._bottom === bottom &&
      this._cnt === tabPaneCount &&
      this._focused === p.focused &&
      this._zoomed === p.zoomed &&
      this._name === p.name &&
      this._title === p.title &&
      this._cwd === p.cwd &&
      this._branch === p.branch &&
      this._term === p.terminal &&
      this._status === p.status &&
      this._prog === progKey
    ) {
      return this.gate.ent;
    }

    const sig = `${p.focused ? 1 : 0}|${p.zoomed ? 1 : 0}|${tabPaneCount}|${p.name ?? ""}|${p.title ?? ""}|${p.cwd ?? ""}|${p.branch ?? ""}|${p.terminal ?? ""}|${p.status ?? ""}|${progKey ?? ""}|${bottom ? 1 : 0}|${pal.id}`;
    const saveFast = () => {
      this._palId = pal.id;
      this._bottom = bottom;
      this._cnt = tabPaneCount;
      this._focused = p.focused;
      this._zoomed = p.zoomed;
      this._name = p.name;
      this._title = p.title;
      this._cwd = p.cwd;
      this._branch = p.branch;
      this._term = p.terminal;
      this._status = p.status;
      this._prog = progKey;
      this._fastOk = Boolean(this.gate && this.gate.sig !== null);
    };
    if (this.gate && this.gate.sig === sig) {
      saveFast();
      return this.gate.ent;
    }

    const title = p.title && p.title !== p.terminal && !/^t\d+$/.test(p.title) ? p.title : null;
    const name = p.name || ((p.program?.agent || p.program?.shell) && p.program.name) || title || p.program?.name || "shell";
    const splitTab = tabPaneCount > 1;
    const addr = p.terminal ? (p.terminal.includes("/") ? p.terminal.split("/").pop() : p.terminal) : null;
    const cwdText = formatFolder(bus, p.cwd);
    const iconPath = p.program?.icon ?? null;
    const iconTint = Boolean(p.program?.tint);
    const st = p.status ?? "";
    const accentLine = bus.withAlpha(pal.t.accent, "99");
    const glass = glassTabColors(pal);

    const snap = {
      pal,
      glass,
      pane: p.pane,
      name,
      iconPath,
      iconTint,
      focused: Boolean(p.focused),
      zoomed: Boolean(p.zoomed),
      tabPaneCount,
      splitTab,
      cwdText,
      branch: p.branch ?? null,
      addr,
      st,
      bottom,
      accentLine,
    };
    STATE.set(this.sid, snap);
    const out = this.gate ? this.gate.render(sig) : buildPaneHeader(snap);
    saveFast();
    return out;
  }
}
