import { View, div, svg, image } from "gpui-kit";
import { h_flex, ScrollHandle } from "gpui-base";
import {
  spaces,
  panes,
  run,
  openOverlay,
  theme,
  window,
  layout,
  layoutOptions,
  settings,
  keys,
  shared,
  setShared,
  checking,
} from "herdr";

const BUS_SYM = Symbol.for("herdr.neonglass.bus.v4");
const TAB_STATE = new Map();
const WIN_STATE = new Map();
const SHELL_STATE = new Map();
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

let GLASS_TAB_PAL_ID = -1;
let GLASS_TAB_COLORS = null;

function glassTabColors(bus, pal) {
  if (GLASS_TAB_PAL_ID === pal.id && GLASS_TAB_COLORS) return GLASS_TAB_COLORS;
  const t = pal.t;
  const raised = parseHexColor(t.raised);
  let out;
  if (raised && raised.a < 255) {
    const scale = Math.max(0.85, Math.min(1.15, raised.a / 40));
    const aTray = Math.round(18 * scale) / 255;
    const aTab = Math.round(28 * scale) / 255;
    out = {
      tray: rgbAlpha(raised.rgb, aTray * 255),
      tab: rgbAlpha(raised.rgb, aTab * 255),
      tabHighlight: bus.withAlpha(t.input, "b0"),
      divider: bus.withAlpha(t.foreground, "30"),
    };
  } else {
    const s = t?.surface;
    const solidSurface = typeof s === "string" && s.startsWith("#") && s.length >= 7 ? s.slice(0, 7) : t.selected;
    out = {
      tray: pal.chrome60,
      tab: solidSurface,
      tabHighlight: null,
      divider: pal.fg5c,
    };
  }
  GLASS_TAB_PAL_ID = pal.id;
  GLASS_TAB_COLORS = out;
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
  else if (id === "work-shell") out.workShell = node;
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
    const out = { root, sidebar: null, workShell: null, panel: null, panelBody: null, paneFrame: null };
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

const CLEAN_RE = /^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u;
const PATH_STRIP_RE = /^[^\p{L}\p{N}~/]+/u;
const PATH_HEAD_RE = /^[~/]|^[A-Za-z]:\\/;
const PARTS_RE = /^(\d+) · (?:([^\s›]+) › )?(?:🤖(\d+) ?)?(.+)$/u;

function cleanCached(bus, s) {
  if (!s) return "";
  let hit = bus.cleanMap.get(s);
  if (hit !== undefined) return hit;
  hit = s.replace(CLEAN_RE, "").trim();
  if (bus.cleanMap.size >= 256) bus.cleanMap.clear();
  bus.cleanMap.set(s, hit);
  return hit;
}

function titlePartsCached(bus, name) {
  const key = name ?? "";
  let hit = bus.partsMap.get(key);
  if (hit !== undefined) return hit;
  const m = PARTS_RE.exec(key);
  hit = m
    ? { index: m[1], branch: m[2] ?? null, agents: Number(m[3] ?? 0), text: m[4] }
    : { index: null, branch: null, agents: 0, text: key };
  if (bus.partsMap.size >= 256) bus.partsMap.clear();
  bus.partsMap.set(key, hit);
  return hit;
}

function label(bus, tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const rawTitle = lead.title ?? "";
  const live = cleanCached(bus, rawTitle);
  const path = PATH_HEAD_RE.test(rawTitle.replace(PATH_STRIP_RE, ""));
  const telling =
    live &&
    live !== lead.terminal &&
    live !== prog &&
    !path &&
    !live.includes("@") &&
    live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

const TAB_H = 34;
const INACTIVE_PILL_H = 28;
const INACTIVE_PILL_MB = 3;
const TAB_MAX_W = 280;
const TAB_MIN_W = 28;
const PLUS_BTN_W = 28;
const AREA_GAP = 2;

function computeTabLayout(count, stripRoom) {
  if (count <= 0 || stripRoom <= 0) {
    return { pillW: TAB_MAX_W, footR: 8, dividerW: 2, overflow: false };
  }
  let footR = 8;
  let dividerW = 2;
  let rawW = Math.floor((stripRoom - (count + 1) * 8) / count);
  if (rawW < 68) {
    footR = 6;
    dividerW = 1;
    rawW = Math.floor((stripRoom - (count + 1) * 6) / count);
  }
  if (rawW < 40) {
    footR = 0;
    dividerW = 1;
    rawW = Math.floor((stripRoom - (count - 1) * 3) / count);
  }
  const overflow = rawW < TAB_MIN_W;
  const pillW = Math.min(TAB_MAX_W, Math.max(TAB_MIN_W, rawW));
  return { pillW, footR, dividerW, overflow };
}

const DEFAULT_SIDEBAR_WIDTH = 280;
const sidebarExpanded = (width) => typeof width === "number" && width >= 160;
const sidebarRailWidth = (bus) => (bus.wave("window", window)?.platform === "macos" ? 76 : 44);
const sidebarMode = (bus) => (bus.wave("layoutOptions", layoutOptions).sidebar_button === "hide" ? "hide" : "rail");

function restoreSidebar(sidebar) {
  const width = sidebar?.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
  const saved = shared("sidebar.width");
  const restored = sidebarExpanded(saved) ? saved : DEFAULT_SIDEBAR_WIDTH;
  if (!sidebarExpanded(width)) doRun("layout.resize", { id: "sidebar", px: restored });
  doSetShared("sidebar.collapsed", false);
  doRun("layout.show", { id: "sidebar" });
}

const KEY_LABELS = {
  enter: "Enter",
  space: "Space",
  escape: "Esc",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Del",
};

const SB_ACTIONS = ["layout.toggle:sidebar"];

function ensureKeysFresh(bus) {
  const now = bus.waveAt >= 0 ? bus.waveAt : performance.now();
  if (bus.keysAt < 0 || now - bus.keysAt > 10000) {
    bus.keysAt = now;
    bus.keysVal = keys();
    bus.keysVer = (bus.keysVer ?? 0) + 1;
    bus.keyFmt.clear();
  }
}

function getFormattedKeyMulti(bus, layoutSection, mac, actions, fallback) {
  ensureKeysFresh(bus);
  const cacheKey = `${layoutSection ?? ""}|${mac ? 1 : 0}|${actions.join(",")}`;
  const hit = bus.keyFmt.get(cacheKey);
  if (hit !== undefined) return hit;
  const allKeys = bus.keysVal;
  const b =
    (layoutSection && allKeys.find((k) => k.section === layoutSection && actions.includes(k.action))) ||
    allKeys.find((k) => k.section === "global" && actions.includes(k.action));
  let out = fallback;
  if (b?.keys) {
    const mod = mac
      ? { cmd: "⌘", ctrl: "⌃", shift: "⇧", alt: "⌥", option: "⌥" }
      : { cmd: "Ctrl+", ctrl: "Ctrl+", shift: "Shift+", alt: "Alt+", option: "Alt+" };
    const parts = b.keys.endsWith("--") ? [...b.keys.slice(0, -2).split("-"), "-"] : b.keys.split("-");
    out = parts
      .map((p) => {
        const lower = p.toLowerCase();
        return mod[lower] ?? KEY_LABELS[lower] ?? p.toUpperCase();
      })
      .join("");
  }
  bus.keyFmt.set(cacheKey, out);
  return out;
}

const stop = (_e, cx) => cx.stop_propagation();

function iconBtn(pal, id, glyph, tip, action, { danger = false, active = false, round = false, size = 26 } = {}) {
  const t = pal.t;
  return div()
    .id(id)
    .size(size)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .when(round, (el) => el.rounded_full())
    .when(!round, (el) => el.rounded(6))
    .when(active, (el) => el.bg(t.selected).border_1().border_color(t.input).text_color(t.foreground))
    .when(!active, (el) => el.text_color(t.muted))
    .cursor_pointer()
    .when(Boolean(tip), (el) => el.tooltip(tip))
    .hover((s) =>
      s
        .bg(danger ? pal.blocked33 : active ? t.raised : t.hover)
        .text_color(danger ? t.blocked : t.foreground),
    )
    .on_mouse_down("left", stop)
    .on_click(action)
    .child(glyph);
}

function buildTabItem(snap, hovered, nextHovered, onHover) {
  const {
    pal,
    glass,
    c,
    i,
    spaceId,
    name,
    title,
    program,
    hasNext,
    nextActive,
    pillW,
    footR,
    dividerW,
    iconOnly,
    compact,
    showBranch,
    showIndex,
    showAgentCount,
    allowHoverClose,
    closeSize,
    closeIconSize,
    owner,
  } = snap;
  const t = pal.t;
  const activeBg = glass.tab;
  const topR = footR >= 8 ? 10 : footR > 0 ? 8 : 6;
  const showDivider = hasNext ? !c.active && !nextActive && !hovered && !nextHovered : footR > 0 && !c.active && !hovered;
  const statusColor = c.status === "working" || c.status === "blocked" || c.status === "done" ? t[c.status] : null;
  const showClose = allowHoverClose ? c.active || hovered : pillW >= 42 ? c.active : c.active && hovered;
  const hasStatus = Boolean(statusColor);
  const useCornerStatus = pillW < 64;
  const showInlineStatus = !useCornerStatus && hasStatus && (pillW >= 96 ? c.active || !hovered : !showClose);
  const showCornerStatus = useCornerStatus && hasStatus && !showClose;
  const showText = !iconOnly && !(showClose && pillW < 64);
  const showIcon = Boolean(program?.icon) && !(iconOnly && showClose && pillW < 42);
  const showFallback = !program?.icon && iconOnly && !(showClose && pillW < 42);
  const basePl = iconOnly ? 0 : pillW < 76 ? 5 : compact ? 6 : pillW < 176 ? 8 : 10;
  const basePr = iconOnly ? 0 : showClose ? (pillW < 76 ? 3 : compact ? 4 : pillW < 176 ? 5 : 6) : basePl;
  const pl = basePl;
  const pr = basePr;
  const gap = iconOnly ? 2 : pillW < 76 ? 3 : compact ? 4 : pillW < 176 ? 5 : 6;
  const displayText = c.zoomed ? `${title.text} · Z` : title.text;
  const hasBranchText = showBranch && Boolean(title.branch);

  const pill = h_flex()
    .id(`tab-${c.id}`)
    .relative()
    .flex_1()
    .min_w(0)
    .overflow_hidden()
    .pl(pl)
    .pr(pr)
    .gap(gap)
    .items_center()
    .when(iconOnly || !showText, (el) => el.justify_center())
    .text_size(13)
    .cursor_pointer()
    .tooltip(c.zoomed ? `${name} · Z` : name)
    .when(c.active, (el) => el.h(TAB_H).rounded_t(topR).bg(activeBg).font_medium().text_color(t.foreground))
    .when(!c.active, (el) =>
      el
        .h(INACTIVE_PILL_H)
        .mb(INACTIVE_PILL_MB)
        .rounded(8)
        .text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground)),
    )
    .on_hover(onHover)
    .on_mouse_down("left", (e, cx) => {
      cx.stop_propagation();
      owner.beginPress(c.id, cx);
      if (e.click_count === 2) doRun("tab.rename", { id: c.id });
    })
    .on_mouse_up("left", (_e, cx) => {
      cx.stop_propagation();
      owner.finishPress(c.id, i, cx);
    })
    .on_mouse_down("right", (_e, cx) => {
      cx.stop_propagation();
      openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: spaceId } } });
    })
    .on_mouse_down("middle", (_e, cx) => {
      cx.stop_propagation();
      doRun("tab.close", { id: c.id });
    })
    .when(showIcon, (el) =>
      el.child(
        program.tint
          ? svg(program.icon).size(14).flex_none().text_color(c.active ? t.foreground : t.muted)
          : image(program.icon).size(14).flex_none(),
      ),
    )
    .when(showFallback, (el) =>
      el.child(
        div()
          .flex_none()
          .text_size(11)
          .font_medium()
          .child(title.index ?? [...(title.text || "?")][0] ?? "•"),
      ),
    )
    .when(showIndex && Boolean(title.index), (el) =>
      el.child(
        div()
          .flex_none()
          .text_size(12)
          .font_medium()
          .text_color(c.active ? t.muted : t.dim)
          .child(`${title.index} ·`),
      ),
    )
    .when(showText && hasBranchText, (el) =>
      el.child(
        h_flex()
          .flex_1()
          .min_w(0)
          .gap(4)
          .items_center()
          .child(div().flex_none().max_w(88).truncate().text_size(12).font_normal().text_color(t.dim).child(`${title.branch} ›`))
          .child(div().flex_1().min_w(0).truncate().child(displayText)),
      ),
    )
    .when(showText && !hasBranchText, (el) => el.child(div().flex_1().min_w(0).truncate().child(displayText)))
    .when(showInlineStatus, (el) =>
      el.child(
        h_flex()
          .flex_none()
          .gap(3)
          .items_center()
          .text_size(11)
          .font_semibold()
          .text_color(statusColor)
          .child(div().size(c.status === "working" ? 6.5 : 6).rounded(c.status === "working" ? 4 : 3).bg(statusColor))
          .when(showAgentCount && title.agents > 0, (s) => s.child(String(title.agents))),
      ),
    )
    .when(showClose, (el) =>
      el.child(
        div()
          .id(`close-${c.id}`)
          .size(closeSize)
          .flex_none()
          .flex()
          .items_center()
          .justify_center()
          .rounded_full()
          .text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_mouse_down("left", stop)
          .on_mouse_up("left", stop)
          .on_click((_e, cx) => {
            cx.stop_propagation();
            doRun("tab.close", { id: c.id });
          })
          .child(svg("mods/pane/close.svg").size(closeIconSize)),
      ),
    )
    .when(showCornerStatus, (el) => el.child(div().absolute().top(3).right(3).size(5).rounded(3).bg(statusColor)))
    .when(c.active && Boolean(glass.tabHighlight), (el) =>
      el.child(div().absolute().top(0).left(topR).right(topR).h(1).bg(glass.tabHighlight)),
    );

  if (footR > 0) {
    const divH = dividerW > 1 ? 16 : 14;
    return h_flex()
      .relative()
      .w_full()
      .h(TAB_H)
      .px(footR)
      .items_end()
      .child(pill)
      .when(c.active, (el) =>
        el
          .child(svg("mods/neonglass-tabs/tab-foot-left.svg").size(footR).absolute().bottom(0).left(0).text_color(activeBg))
          .child(svg("mods/neonglass-tabs/tab-foot-right.svg").size(footR).absolute().bottom(0).right(0).text_color(activeBg)),
      )
      .when(showDivider, (el) =>
        el.child(
          div()
            .absolute()
            .right(Math.floor((footR - dividerW) / 2))
            .bottom(Math.floor((TAB_H - divH) / 2))
            .w(dividerW)
            .h(divH)
            .rounded(1)
            .bg(glass.divider),
        ),
      );
  }

  return h_flex()
    .w_full()
    .h(TAB_H)
    .items_end()
    .child(pill)
    .when(hasNext, (el) =>
      el.child(
        div()
          .w(1)
          .h(14)
          .mx(1)
          .mb(Math.floor((TAB_H - 14) / 2))
          .rounded(1)
          .flex_none()
          .bg(showDivider ? glass.divider : "#00000000"),
      ),
    );
}

class TabSlotView extends View {
  init(p) {
    this.sid = p?.sid;
  }
  render() {
    const entry = TAB_STATE.get(this.sid);
    if (!entry?.snap) return div();
    const nextSid = entry.snap.nextSid;
    const nextHovered = Boolean(nextSid && TAB_STATE.get(nextSid)?.hovered);
    return buildTabItem(entry.snap, entry.hovered, nextHovered, (on, cx) => {
      if (entry.hovered !== on) {
        entry.hovered = on;
        cx.notify();
        if (entry.snap.prevSlot) {
          entry.snap.owner.rec.schedule(entry.snap.prevSlot.ent);
        }
      }
    });
  }
}

function buildWinControls(snap) {
  const { pal, isWin, maximized } = snap;
  return h_flex()
    .flex_none()
    .gap(6)
    .items_center()
    .child(div().w(1).h(14).mx(4).flex_none().bg(pal.borderb2))
    .child(iconBtn(pal, "minimize", isWin ? svg("mods/tabs/win-min.svg").size(15) : "−", "Minimize", () => doRun("window.minimize")))
    .child(
      iconBtn(
        pal,
        "maximize",
        isWin ? svg(`mods/tabs/${maximized ? "win-restore" : "win-max"}.svg`).size(15) : "□",
        maximized ? "Restore" : "Maximize",
        () => doRun("window.maximize"),
      ),
    )
    .child(
      iconBtn(
        pal,
        "close-window",
        isWin ? svg("mods/tabs/win-close.svg").size(15) : svg("mods/pane/close.svg").size(12.5),
        "Close",
        () => doRun("window.close"),
        { danger: true },
      ),
    );
}

class WinControlsSlot extends View {
  init(p) {
    this.sid = p?.sid;
  }
  render() {
    const snap = WIN_STATE.get(this.sid);
    return snap ? buildWinControls(snap) : div();
  }
}

function buildShell(snap) {
  const {
    pal,
    glass,
    owner,
    lightsPadding,
    shellTopRadius,
    buttons,
    isDragging,
    sidebarHidden,
    sidebar,
    sbTip,
    overflow,
    activeIdx,
    itemSpecs,
    winGate,
  } = snap;
  const items = new Array(itemSpecs.length);
  for (let i = 0; i < itemSpecs.length; i++) {
    const sp = itemSpecs[i];
    const childEl = sp.slot ? sp.slot.ent : buildTabItem(sp.snap, false, false, () => {});
    items[i] = div()
      .w(sp.itemW)
      .h(TAB_H)
      .when(sp.overlap > 0, (el) => el.ml(-sp.overlap))
      .when(overflow, (el) => el.flex_none())
      .when(!overflow, (el) => el.flex_shrink_1().min_w(0))
      .child(childEl);
  }
  return h_flex()
    .size_full()
    .min_w(0)
    .pl(lightsPadding)
    .pr(10)
    .gap(6)
    .items_center()
    .when(shellTopRadius > 0, (el) => el.rounded_t(shellTopRadius).bg(glass.tray))
    .when(isDragging, (el) =>
      el.on_window_mouse_up("left", (_e, cx) => {
        if (owner.pressedId === null) return;
        const token = owner.pressToken;
        cx.spawn(async (acx) => {
          await acx.sleep(1);
          if (owner.pressToken === token && owner.pressedId !== null) {
            owner.pressedId = null;
            owner.notifyRoot();
          }
        });
      }),
    )
    .on_scroll_wheel((e) => owner.wheel(e))
    .when(sidebarHidden, (el) =>
      el.child(
        iconBtn(pal, "restore-sidebar", svg("mods/workspace-chrome/sidebar.svg").size(14.5), sbTip, () => restoreSidebar(sidebar)),
      ),
    )
    .child(
      h_flex()
        .id("tab-area")
        .flex_1()
        .min_w(0)
        .h_full()
        .items_end()
        .gap(AREA_GAP)
        .on_size_change((size, cx) => {
          const nextW = Math.floor(size.width);
          if (nextW > 0 && nextW !== owner.areaWidth) {
            owner.areaWidth = nextW;
            owner.notifyRoot(cx);
          }
        })
        .child(
          h_flex()
            .id("tab-strip")
            .flex_initial()
            .min_w(0)
            .h_full()
            .items_end()
            .gap(0)
            .when(overflow, (el) =>
              el
                .overflow_x_scroll()
                .track_scroll(owner.scroll)
                .on_size_change((_size, cx) => {
                  if (activeIdx >= 0) {
                    owner.scroll.scroll_to_item(activeIdx);
                    owner.notifyRoot(cx);
                  }
                }),
            )
            .when(!overflow, (el) => el.overflow_hidden())
            .children(items),
        )
        .child(
          h_flex()
            .h(TAB_H)
            .self_end()
            .flex_none()
            .items_center()
            .child(
              iconBtn(
                pal,
                "tab-new",
                svg("mods/workspace-chrome/plus.svg").size(13.5),
                "New tab (Ctrl+Shift+T)",
                () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }),
                { round: true, size: PLUS_BTN_W },
              ),
            ),
        ),
    )
    .when(buttons, (el) => el.child(div().flex_none().child(winGate.ent)));
}

class ShellSlot extends View {
  init(p) {
    this.sid = p?.sid;
  }
  render() {
    const snap = SHELL_STATE.get(this.sid);
    return snap ? buildShell(snap) : div();
  }
}

class Reconciler {
  constructor(cx, checkMode) {
    this.acx = cx;
    this.checkMode = checkMode;
    this.queue = new Set();
    this.growTabNeed = 0;
    this.onGrowTabs = null;
    this.notifySelf = false;
    this.scheduled = false;
    this.closed = false;
  }

  flush() {
    if (this.scheduled || this.checkMode || this.closed) return;
    this.scheduled = true;
    try {
      this.acx.timer.after(0, (tcx) => {
        this.scheduled = false;
        if (this.closed) return;
        if (this.growTabNeed > 0 && this.onGrowTabs) {
          const need = this.growTabNeed;
          this.growTabNeed = 0;
          try {
            this.onGrowTabs(tcx, need);
          } catch {}
        }
        if (this.queue.size > 0) {
          const batch = [...this.queue];
          this.queue.clear();
          for (let i = 0; i < batch.length; i++) {
            try {
              tcx.notify(batch[i]);
            } catch {}
          }
        }
        if (this.notifySelf) {
          this.notifySelf = false;
          try {
            tcx.notify();
          } catch {}
        }
      });
    } catch {
      this.scheduled = false;
    }
  }

  schedule(ent) {
    this.queue.add(ent);
    this.flush();
  }

  notifyRoot() {
    this.notifySelf = true;
    this.flush();
  }

  requestTabs(need) {
    if (need > this.growTabNeed) {
      this.growTabNeed = need;
      this.flush();
    }
  }

  close() {
    this.closed = true;
  }
}

class PooledSingleSlot {
  constructor(cx, SlotClass, sid, reconciler) {
    this.sid = sid;
    this.rec = reconciler;
    this.ent = cx.new(SlotClass, { sid });
    this.sig = null;
  }

  update(sig, forceNotify = false) {
    if (this.sig === null) {
      this.sig = sig;
      if (forceNotify) this.rec.schedule(this.ent);
      return this.ent;
    }
    if (sig !== this.sig || forceNotify) {
      this.sig = sig;
      this.rec.schedule(this.ent);
    }
    return this.ent;
  }
}

const INITIAL_TAB_POOL = 12;

export default class NeonGlassTabs extends View {
  init(_props, cx) {
    this.pressedId = null;
    this.pressToken = 0;
    this.areaWidth = 0;
    this.scroll = ScrollHandle.new();
    this.selected = null;
    this.selectedIndex = -1;
    this.shownIds = [];
    this._qPrev = [];
    this._qLen = -1;
    this._kVer = -1;
    this._kLayout = null;
    this._kMac = null;
    this._sbTip = "Show sidebar (Ctrl+Shift+B)";
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
    this.sid = `ngt-${NEXT_SID++}`;
    this.winSid = `${this.sid}-win`;

    const isCheck = checking();
    this.rec = new Reconciler(cx, isCheck);
    this.shellGate = new PooledSingleSlot(cx, ShellSlot, this.sid, this.rec);
    this.winGate = new PooledSingleSlot(cx, WinControlsSlot, this.winSid, this.rec);
    this.winMounted = false;
    this.tabSlots = [];
    this.tabSids = [];
    this.mountedTabCount = 0;
    for (let i = 0; i < INITIAL_TAB_POOL; i++) {
      this.addTabSlot(cx);
    }
    this.rec.onGrowTabs = (acx, need) => {
      const target = Math.min(64, need + 4);
      while (this.tabSlots.length < target) this.addTabSlot(acx);
      acx.notify();
    };
  }

  addTabSlot(cx) {
    const sid = `${this.sid}-t${this.tabSlots.length}`;
    this.tabSids.push(sid);
    TAB_STATE.set(sid, { snap: null, hovered: false });
    this.tabSlots.push(new PooledSingleSlot(cx, TabSlotView, sid, this.rec));
  }

  notifyRoot() {
    this.rec?.notifyRoot();
  }

  beginPress(tabId) {
    this.pressedId = tabId;
    this.pressToken++;
    this.notifyRoot();
  }

  finishPress(tabId, index) {
    const fromId = this.pressedId;
    this.pressedId = null;
    this.pressToken++;
    if (fromId && fromId !== tabId && this.shownIds.includes(fromId)) {
      doRun("tab.move", { id: fromId, index: index + 1 });
    } else {
      doRun("tab.select", { id: tabId });
    }
    this.notifyRoot();
  }

  close() {
    this.rec?.close();
    SHELL_STATE.delete(this.sid);
    WIN_STATE.delete(this.winSid);
    for (let i = 0; i < this.tabSids.length; i++) TAB_STATE.delete(this.tabSids[i]);
  }

  wheel(e) {
    if (e.delta_lines) {
      if (e.delta_lines.y) doRun(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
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
    doRun(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  syncSidebar(bus, sidebar) {
    const previous = this.sidebarMode;
    const mode = (this.sidebarMode = sidebarMode(bus));
    if (!sidebar || checking()) return;
    const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH;
    if (mode === "hide" && !sidebarExpanded(width) && (previous === "rail" || sidebar.hidden)) {
      if (previous === "rail" && !sidebar.hidden) doRun("layout.hide", { id: "sidebar" });
      const saved = shared("sidebar.width");
      doRun("layout.resize", { id: "sidebar", px: sidebarExpanded(saved) ? saved : DEFAULT_SIDEBAR_WIDTH });
    } else if (mode === "rail" && previous === "hide" && sidebar.hidden) {
      if (sidebarExpanded(width)) doSetShared("sidebar.width", width);
      doRun("layout.resize", { id: "sidebar", px: sidebarRailWidth(bus) });
      doRun("layout.show", { id: "sidebar" });
    }
  }

  render() {
    const bus = getBus().begin("neonglass-tabs", this.rec?.checkMode ? null : this.rec?.acx);
    const pal = getPalette(bus);
    const glass = glassTabColors(bus, pal);
    const sp = bus.wave("spaces", spaces);
    const space = bus.wave("activeSpace", () => sp.find((p) => p.active) ?? null);
    const shown = space?.tabs ?? [];

    const nodes = getLayoutNodes(bus);
    const root = nodes.root;
    const sidebar = nodes.sidebar;
    const workShell = nodes.workShell;
    const shellTopRadius =
      workShell && typeof workShell.radius === "number"
        ? Math.max(0, workShell.radius - (workShell.border?.width ?? 0))
        : 0;
    this.syncSidebar(bus, sidebar);

    const w = bus.wave("window", window);
    const isFullscreen = Boolean(w?.fullscreen);
    const mac = w?.platform === "macos";
    const isWin = w?.platform === "windows";
    const buttons = Boolean(w?.buttons);
    const maximized = Boolean(w?.maximized);

    const layoutName = shared("layout");
    ensureKeysFresh(bus);
    if (this._kVer !== bus.keysVer || this._kLayout !== layoutName || this._kMac !== mac) {
      const layoutSection = typeof layoutName === "string" && layoutName ? `layout:${layoutName}` : null;
      const sbKey = getFormattedKeyMulti(bus, layoutSection, mac, SB_ACTIONS, mac ? "⌘⇧B" : "Ctrl+Shift+B");
      this._sbTip = `Show sidebar (${sbKey})`;
      this._kVer = bus.keysVer;
      this._kLayout = layoutName;
      this._kMac = mac;
    }
    const sbTip = this._sbTip;

    const zoom = bus.wave("settings", settings)?.zoom || 1;
    const sidebarHidden = Boolean(sidebar?.hidden);
    const lightsPadding =
      mac && w?.titlebar === "none" && !isFullscreen && root?.traffic_lights
        ? Math.max(14, (root.traffic_lights[0] + 64) / zoom - (sidebarHidden ? 0 : sidebar?.size?.px ?? 0))
        : 10;

    const areaW = this.areaWidth > 0 ? Math.floor(this.areaWidth / zoom) : 0;
    const leads = getPaneMaps(bus).leads;
    const spaceId = space?.id ?? "";
    const isDragging = this.pressedId !== null;
    const pooledTabs = Math.min(shown.length, this.tabSlots.length);

    if (this._qLen >= 0 && this.shellGate.sig !== null) {
      const prev = this._qPrev;
      const expectLen = 13 + shown.length * 11;
      if (
        this._qLen === expectLen &&
        prev[0] === pal.id &&
        prev[1] === lightsPadding &&
        prev[2] === shellTopRadius &&
        prev[3] === areaW &&
        prev[4] === buttons &&
        prev[5] === isWin &&
        prev[6] === maximized &&
        prev[7] === isDragging &&
        prev[8] === sidebarHidden &&
        prev[9] === sbTip &&
        prev[10] === spaceId &&
        prev[11] === shown.length &&
        prev[12] === pooledTabs
      ) {
        let k = 13;
        let same = true;
        for (let i = 0; i < shown.length; i++) {
          const c = shown[i];
          const lead = leads.get(c.id);
          const prog = lead?.program;
          if (
            prev[k++] !== c.id ||
            prev[k++] !== c.active ||
            prev[k++] !== c.zoomed ||
            prev[k++] !== c.status ||
            prev[k++] !== c.named ||
            prev[k++] !== c.name ||
            prev[k++] !== lead?.title ||
            prev[k++] !== lead?.terminal ||
            prev[k++] !== prog?.key ||
            prev[k++] !== prog?.icon ||
            prev[k++] !== prog?.tint
          ) {
            same = false;
            break;
          }
        }
        if (same) return this.shellGate.ent;
      }
    }

    const saveQuick = () => {
      if (this.shellGate.sig === null) {
        this._qLen = -1;
        return;
      }
      const prev = this._qPrev;
      let k = 0;
      prev[k++] = pal.id;
      prev[k++] = lightsPadding;
      prev[k++] = shellTopRadius;
      prev[k++] = areaW;
      prev[k++] = buttons;
      prev[k++] = isWin;
      prev[k++] = maximized;
      prev[k++] = isDragging;
      prev[k++] = sidebarHidden;
      prev[k++] = sbTip;
      prev[k++] = spaceId;
      prev[k++] = shown.length;
      prev[k++] = pooledTabs;
      for (let i = 0; i < shown.length; i++) {
        const c = shown[i];
        const lead = leads.get(c.id);
        const prog = lead?.program;
        prev[k++] = c.id;
        prev[k++] = c.active;
        prev[k++] = c.zoomed;
        prev[k++] = c.status;
        prev[k++] = c.named;
        prev[k++] = c.name;
        prev[k++] = lead?.title;
        prev[k++] = lead?.terminal;
        prev[k++] = prog?.key;
        prev[k++] = prog?.icon;
        prev[k++] = prog?.tint;
      }
      this._qLen = k;
    };

    const activeIdx = shown.findIndex((tab) => tab.active);
    const activeId = shown[activeIdx]?.id ?? null;
    const stripRoom = areaW > 0 ? Math.max(0, areaW - PLUS_BTN_W - AREA_GAP) : 0;
    const { pillW, footR, dividerW, overflow } = computeTabLayout(shown.length, stripRoom);
    const iconOnly = pillW < 48;
    const compact = pillW < 124;
    const showBranch = pillW >= 176;
    const showIndex = pillW >= 124;
    const showAgentCount = pillW >= 110;
    const allowHoverClose = pillW >= 76;
    const closeSize = compact ? 16 : 18;
    const closeIconSize = compact ? 9.5 : 10.5;

    if (activeId !== this.selected || activeIdx !== this.selectedIndex) {
      this.selected = activeId;
      this.selectedIndex = activeIdx;
      if (overflow && activeIdx >= 0) this.scroll.scroll_to_item(activeIdx);
    }

    if (shown.length > this.tabSlots.length) {
      this.rec.requestTabs(shown.length);
    }

    const shownIds = new Array(shown.length);
    const tabSigs = new Array(shown.length);
    const tabSnaps = new Array(shown.length);
    for (let i = 0; i < shown.length; i++) {
      const c = shown[i];
      shownIds[i] = c.id;
      const lead = leads.get(c.id);
      const program = lead?.program ?? null;
      const name = label(bus, c, lead);
      const title = titlePartsCached(bus, name);
      const next = shown[i + 1];
      const hasNext = Boolean(next);
      const nextActive = Boolean(next?.active);
      const prevSlot = i > 0 && i - 1 < this.tabSlots.length ? this.tabSlots[i - 1] : null;
      const nextSid = i + 1 < shown.length && i + 1 < this.tabSlots.length ? this.tabSids[i + 1] : null;
      tabSigs[i] = `${c.id}|${c.active ? 1 : 0}|${c.zoomed ? 1 : 0}|${c.status ?? ""}|${name}|${program?.icon ?? ""}|${program?.tint ? 1 : 0}|${hasNext ? 1 : 0}|${nextActive ? 1 : 0}|${pillW}|${footR}|${dividerW}|${pal.id}`;
      tabSnaps[i] = {
        pal,
        glass,
        c,
        i,
        spaceId,
        name,
        title,
        program,
        hasNext,
        nextActive,
        pillW,
        footR,
        dividerW,
        prevSlot,
        nextSid,
        iconOnly,
        compact,
        showBranch,
        showIndex,
        showAgentCount,
        allowHoverClose,
        closeSize,
        closeIconSize,
        owner: this,
      };
    }
    this.shownIds = shownIds;

    const winSig = `${isWin ? 1 : 0}|${maximized ? 1 : 0}|${pal.id}`;
    const winSnap = { pal, isWin, maximized };
    WIN_STATE.set(this.winSid, winSnap);

    const itemSpecs = new Array(shown.length);
    let shellStructSig = `${pal.id}|${lightsPadding}|${shellTopRadius}|${buttons ? 1 : 0}|${isDragging ? 1 : 0}|${sidebarHidden ? 1 : 0}|${sbTip}|${overflow ? 1 : 0}|${pillW}|${footR}|${dividerW}|${shown.length}|${pooledTabs}`;
    for (let i = 0; i < shown.length; i++) {
      const snap = tabSnaps[i];
      const itemW = footR > 0 ? pillW + footR * 2 : pillW + (snap.hasNext ? 3 : 0);
      const overlap = i > 0 ? footR : 0;
      if (i < this.tabSlots.length) {
        const sid = this.tabSids[i];
        const entry = TAB_STATE.get(sid);
        if (entry.snap?.c?.id !== shown[i].id) entry.hovered = false;
        entry.snap = snap;
        itemSpecs[i] = { itemW, overlap, slot: this.tabSlots[i], sig: tabSigs[i], snap, entry };
      } else {
        shellStructSig += `|${tabSigs[i]}`;
        itemSpecs[i] = { itemW, overlap, slot: null, sig: tabSigs[i], snap, entry: null };
      }
    }

    const firstRender = this.shellGate.sig === null;
    if (this.shellGate.sig !== shellStructSig) {
      const shellSnap = {
        pal,
        glass,
        owner: this,
        lightsPadding,
        shellTopRadius,
        buttons,
        isDragging,
        sidebarHidden,
        sidebar,
        sbTip,
        overflow,
        activeIdx,
        itemSpecs,
        winGate: this.winGate,
      };
      SHELL_STATE.set(this.sid, shellSnap);
      this.shellGate.update(shellStructSig);
    }

    if (buttons) {
      this.winGate.update(winSig, !firstRender && !this.winMounted);
    }
    this.winMounted = buttons;
    const prevMounted = this.mountedTabCount;
    for (let i = 0; i < pooledTabs; i++) {
      this.tabSlots[i].update(tabSigs[i], !firstRender && i >= prevMounted);
    }
    this.mountedTabCount = pooledTabs;

    saveQuick();
    return this.shellGate.ent;
  }
}
