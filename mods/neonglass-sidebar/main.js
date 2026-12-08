// Unified warm sidebar: each Space is a soft rounded card holding its live Agents,
// with retained per-row hover entities, shared cross-mod snapshot bus, and minimal git polling.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import {
  spaces,
  machines,
  agents,
  terminals,
  panes,
  focused,
  run,
  openOverlay,
  exec,
  hc,
  checking,
  theme,
  shared,
  setShared,
  setAgentOrder,
  window,
  layout,
  layoutOptions,
} from "herdr";

const BUS_SYM = Symbol.for("herdr.neonglass.bus.v4");
const HEAD_STATE = new Map();
const AGENT_STATE = new Map();
const SPONLY_STATE = new Map();
const BODY_STATE = new Map();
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

function spaceCwds(sp, ps) {
  const spaceByTab = new Map();
  for (let i = 0; i < sp.length; i++) {
    const s = sp[i];
    const tabs = s.tabs;
    if (tabs) {
      for (let j = 0; j < tabs.length; j++) spaceByTab.set(tabs[j].id, s.id);
    }
  }
  const cwds = new Map();
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i];
    if (!p.cwd) continue;
    const sid = spaceByTab.get(p.tab);
    if (sid && !cwds.has(sid)) cwds.set(sid, p.cwd);
  }
  for (let i = 0; i < sp.length; i++) {
    const s = sp[i];
    if (!cwds.has(s.id)) cwds.set(s.id, s.folder || "");
  }
  return cwds;
}

const whereKey = (machine, cwd) => `${machine ?? ""}\0${cwd || ""}`;
const FALLBACK = 300000;
const MIN_REPO_GAP = 30000;
const GIT_TIMEOUT = 6000;
const MACHINES_EVERY = 180000;
const GIT_READ = ["--no-optional-locks", "-c", "core.fsmonitor=false"];

const machineOfId = (id) => {
  const i = id.indexOf("/");
  return i < 0 ? null : id.slice(0, i);
};

function buildChildMap(all) {
  const byParent = new Map();
  for (let i = 0; i < all.length; i++) {
    const k = all[i];
    if (!k.parent || k.state !== "live") continue;
    let kids = byParent.get(k.parent);
    if (!kids) {
      kids = [];
      byParent.set(k.parent, kids);
    }
    kids.push(k);
  }
  return byParent;
}

function getTermInfo(bus, agentCount, paneCount) {
  const termKey = `${agentCount}|${paneCount}`;
  const now = bus.waveAt >= 0 ? bus.waveAt : performance.now();
  if (
    bus.termChildMap !== null &&
    bus.termChildMap.size === 0 &&
    bus.termKey === termKey &&
    bus.termAt >= 0 &&
    now - bus.termAt < 500
  ) {
    return { childMap: bus.termChildMap, subSig: "" };
  }
  const allTerminals = bus.wave("terminals", terminals);
  const childMap = buildChildMap(allTerminals);
  let subSig = "";
  if (childMap.size > 0) {
    for (const [parent, kids] of childMap) {
      subSig += `|T:${parent}:`;
      for (let i = 0; i < kids.length; i++) {
        const k = kids[i];
        subSig += `${k.address},${k.status ?? ""},${k.name ?? ""},${k.template ?? ""};`;
      }
    }
  }
  bus.termAt = now;
  bus.termKey = termKey;
  bus.termChildMap = childMap;
  bus.termSubSig = subSig;
  return { childMap, subSig };
}

const MARK = {
  ansi6: "#38f2ff",
  ansi3: "#ff9e5e",
  ansi4: "#72c4ff",
  ansi5: "#e294ff",
  ansi2: "#3ef5a8",
  ansi1: "#ff7a9f",
};
const PALETTE = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];

const EMOJI =
  /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;
const CLEAN_RE =
  /^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u;
const PATH_STRIP_RE = /^[^\p{L}\p{N}~/]+/u;
const PATH_HEAD_RE = /^[~/]|^[A-Za-z]:\\/;

function spaceAvatarCached(bus, name) {
  const key = name ?? "";
  let hit = bus.avatarMap.get(key);
  if (hit !== undefined) return hit;
  const em = EMOJI.exec(key)?.[0] ?? null;
  const avatar = em ?? ([...key][0]?.toUpperCase() ?? "?");
  const fullLower = key.toLowerCase();
  const cleanLower = em ? key.slice(em.length).trim().toLowerCase() : fullLower;
  hit = { avatar, fullLower, cleanLower };
  if (bus.avatarMap.size >= 256) bus.avatarMap.clear();
  bus.avatarMap.set(key, hit);
  return hit;
}

function cleanCached(bus, s) {
  if (!s) return "";
  let hit = bus.cleanMap.get(s);
  if (hit !== undefined) return hit;
  hit = s.replace(CLEAN_RE, "").trim();
  if (bus.cleanMap.size >= 256) bus.cleanMap.clear();
  bus.cleanMap.set(s, hit);
  return hit;
}

function tabTitle(bus, tab, l) {
  const prog = l?.program?.name;
  const rawTitle = l?.title ?? "";
  const live = cleanCached(bus, rawTitle);
  const isPath = PATH_HEAD_RE.test(rawTitle.replace(PATH_STRIP_RE, ""));
  const telling =
    live &&
    live !== (l?.terminal ?? l?.address) &&
    live !== prog &&
    !isPath &&
    !live.includes("@") &&
    live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}

const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
const kidStatus = (k, listed) => {
  if (listed.has(k.address)) return listed.get(k.address);
  const s = k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

function progIcon(iconPath, tint, size, color) {
  if (!iconPath) return null;
  return tint ? svg(iconPath).size(size).flex_none().text_color(color) : image(iconPath).w(size).h(size).flex_none();
}

function statusMark(pal, status, compact = false) {
  const t = pal.t;
  if (status === "working") {
    return div().size(compact ? 6.5 : 7).mx(2).flex_none().rounded(4).bg(t.working);
  }
  if (status === "blocked") {
    if (compact) {
      return div()
        .size(14)
        .flex_none()
        .rounded(4)
        .bg(pal.blocked28)
        .text_size(10)
        .font_bold()
        .text_color(t.blocked)
        .flex()
        .items_center()
        .justify_center()
        .child("!");
    }
    return div()
      .flex_none()
      .px(5)
      .h(17)
      .rounded(4)
      .bg(pal.blocked28)
      .text_size(10)
      .font_semibold()
      .text_color(t.blocked)
      .flex()
      .items_center()
      .child("Needs you");
  }
  if (status === "done") {
    return div().size(6.5).mx(2).flex_none().rounded(4).bg(t.done);
  }
  return null;
}

function gitChip(branch, ahead, behind, t) {
  if (!branch && !ahead && !behind) return null;
  return h_flex()
    .flex_none()
    .gap(6)
    .items_center()
    .text_size(12)
    .when(Boolean(branch), (el) =>
      el.child(
        h_flex()
          .flex_none()
          .gap(4)
          .items_center()
          .tooltip(branch)
          .child(svg("mods/workspace-chrome/branch.svg").size(12).mt(2.5).flex_none().text_color(t.muted))
          .child(div().max_w(96).truncate().text_color(t.muted).child(branch)),
      ),
    )
    .when(ahead > 0, (el) => el.child(div().flex_none().font_medium().text_color(t.ansi2).child(`↑${ahead}`)))
    .when(behind > 0, (el) => el.child(div().flex_none().font_medium().text_color(t.ansi1).child(`↓${behind}`)));
}

function computeGitDisplay(bus, rawBranch, ahead, behind, spaceName) {
  if (!rawBranch && !ahead && !behind) return { branch: "", ahead: 0, behind: 0 };
  const av = spaceAvatarCached(bus, spaceName);
  const raw = rawBranch || "";
  const rawLower = raw.toLowerCase();
  const branch = !raw || rawLower === av.fullLower || rawLower === av.cleanLower || raw === "master" || raw === "main" ? "" : raw;
  return { branch, ahead: ahead || 0, behind: behind || 0 };
}

function buildSpaceHead(snap, hovered, onHover) {
  const {
    pal,
    w,
    mineLen,
    folded,
    filter,
    fill,
    fillBg,
    fillBorder,
    avatar,
    gitBranch,
    gitAhead,
    gitBehind,
    topStatus,
    hasUrgent,
    owner,
  } = snap;
  const t = pal.t;
  const badge = !hovered ? gitChip(gitBranch, gitAhead, gitBehind, t) : null;
  const urgentBg = topStatus === "blocked" ? pal.blocked26 : topStatus === "working" ? pal.working26 : pal.done26;

  return h_flex()
    .id(`sp-head-${w.id}`)
    .h(32)
    .px(6)
    .gap(7)
    .flex_none()
    .rounded(7)
    .items_center()
    .cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_hover(onHover)
    .on_mouse_down("left", () => owner.beginDrag(w.id))
    .on_mouse_down("right", (_e, cx) => {
      cx.stop_propagation();
      owner.spaceMenu(w);
    })
    .child(
      h_flex()
        .id(`sp-fold-${w.id}`)
        .size(20)
        .flex_none()
        .rounded(6)
        .bg(fillBg)
        .border_1()
        .border_color(fillBorder)
        .items_center()
        .justify_center()
        .text_size(11.5)
        .font_bold()
        .text_color(fill)
        .tooltip(mineLen > 0 ? (folded ? "Expand agents" : "Collapse agents") : w.name)
        .on_mouse_down("left", (_e, cx) => {
          if (mineLen > 0 && filter === "all") cx.stop_propagation();
        })
        .on_click((_e, cx) => {
          if (mineLen > 0 && filter === "all") {
            cx.stop_propagation();
            owner.toggleFoldSpace(w.id);
          }
        })
        .child(folded ? "▸" : avatar),
    )
    .child(div().flex_1().min_w(0).truncate().text_size(14).font_semibold().text_color(t.foreground).child(w.name))
    .when(Boolean(badge), (el) => el.child(badge))
    .when(hovered, (el) =>
      el.child(
        div()
          .id(`sp-addtab-${w.id}`)
          .size(22)
          .flex_none()
          .flex()
          .items_center()
          .justify_center()
          .rounded(5)
          .text_color(t.dim)
          .tooltip(`New tab in ${w.name}`)
          .hover((s) => s.bg(t.raised).text_color(t.foreground))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => {
            cx.stop_propagation();
            doRun("tab.new", { space: w.id });
          })
          .child(svg("mods/workspace-chrome/plus.svg").size(13)),
      ),
    )
    .when(folded && mineLen > 0, (el) =>
      el.child(
        div()
          .px(5)
          .py(0.5)
          .rounded(4)
          .when(hasUrgent, (e) => e.bg(urgentBg).text_color(t[topStatus]))
          .when(!hasUrgent, (e) => e.bg(t.hover).text_color(t.muted))
          .text_size(12)
          .font_medium()
          .child(String(mineLen)),
      ),
    );
}

class SpaceHeadView extends View {
  init(p) {
    this.sid = p?.sid;
  }
  render() {
    const entry = HEAD_STATE.get(this.sid);
    if (!entry?.snap) return div();
    return buildSpaceHead(entry.snap, entry.hovered, (on, cx) => {
      if (entry.hovered !== on) {
        entry.hovered = on;
        cx.notify();
      }
    });
  }
}

function buildAgentMainRow(snap, hovered, onHover, onPinDone) {
  const {
    pal,
    address,
    pane,
    status,
    isFocused,
    isActive,
    isPinned,
    iconPath,
    iconTint,
    name,
    showSpacePrefix,
    spaceName,
    subsLen,
    topSubStatus,
    forcedOpen,
    helperFolded,
    whenAt,
    owner,
  } = snap;
  const t = pal.t;
  const pic = progIcon(iconPath, iconTint, 15, isFocused ? t.foreground : t.muted);
  const mark = statusMark(pal, status, false);
  const hasPrefix = showSpacePrefix && Boolean(spaceName);
  const titleEl = div()
    .flex_1()
    .min_w(0)
    .truncate()
    .text_size(14)
    .when(isFocused, (el) => el.font_medium())
    .text_color(isFocused || isActive ? t.foreground : t.muted)
    .child(name);

  return h_flex()
    .id(`ag-${address}`)
    .h(30)
    .px(isFocused ? 6 : 7)
    .gap(7)
    .flex_none()
    .rounded(6)
    .items_center()
    .cursor_pointer()
    .when(isFocused, (el) => el.bg(t.selected).border_1().border_color(t.input))
    .when(!isFocused, (el) => el.hover((s) => s.bg(t.hover)))
    .on_hover(onHover)
    .on_click(() => doRun("pane.focus", { pane }))
    .when(Boolean(pic), (el) =>
      el.child(
        div()
          .id(`af-${address}`)
          .flex_none()
          .when(subsLen > 0 && !forcedOpen, (el) =>
            el.on_click((_e, cx) => {
              cx.stop_propagation();
              owner.setHelperFolded(address, !helperFolded);
            }),
          )
          .child(pic),
      ),
    )
    .when(hasPrefix, (el) =>
      el.child(
        h_flex()
          .flex_1()
          .min_w(0)
          .gap(4)
          .items_center()
          .child(div().flex_none().max_w(100).truncate().text_size(12.5).text_color(t.dim).child(spaceName))
          .child(titleEl),
      ),
    )
    .when(!hasPrefix, (el) => el.child(titleEl))
    .when(subsLen > 0, (el) =>
      el.child(
        div()
          .id(`subfold-${address}`)
          .px(3)
          .rounded(4)
          .text_size(11.5)
          .text_color(helperFolded && topSubStatus && topSubStatus !== "idle" ? t[topSubStatus] : t.dim)
          .when(!forcedOpen, (btn) =>
            btn
              .cursor_pointer()
              .tooltip(helperFolded ? "Show helpers" : "Hide helpers")
              .hover((s) => s.bg(t.raised).text_color(t.foreground))
              .on_click((_e, cx) => {
                cx.stop_propagation();
                owner.setHelperFolded(address, !helperFolded);
              }),
          )
          .child(helperFolded ? `+${subsLen}` : "▾"),
      ),
    )
    .when(hovered, (el) =>
      el.child(
        div()
          .id(`pin-${address}`)
          .p(2)
          .rounded(4)
          .text_color(t.dim)
          .tooltip(isPinned ? "Unpin" : "Pin")
          .hover((s) => s.bg(t.raised).text_color(t.foreground))
          .on_click((_e, cx) => {
            cx.stop_propagation();
            doRun("terminal.pin", { terminal: address, pinned: !isPinned });
            onPinDone(cx);
          })
          .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(13)),
      ),
    )
    .when(hovered && Boolean(whenAt), (el) =>
      el.child(div().flex_none().text_size(12).text_color(t.dim).child(duration(Date.now() - whenAt))),
    )
    .when(Boolean(mark), (el) => el.child(mark));
}

class AgentRowView extends View {
  init(p) {
    this.sid = p?.sid;
  }
  render() {
    const entry = AGENT_STATE.get(this.sid);
    if (!entry?.snap) return div();
    return buildAgentMainRow(
      entry.snap,
      entry.hovered,
      (on, cx) => {
        if (entry.hovered !== on) {
          entry.hovered = on;
          entry.snap.owner.setHoveredAgentEntry(on ? entry : null, entry);
          cx.notify();
        }
      },
      (cx) => {
        entry.hovered = false;
        entry.snap.owner.setHoveredAgentEntry(null, entry);
        cx.notify();
      },
    );
  }
}

function buildSpaceOnlyRow(snap, hovered, onHover) {
  const { pal, w, i, fromIdx, isPressed, isOver, fill, fillBg, fillBorder, avatar, gitBranch, gitAhead, gitBehind, topStatus, owner } = snap;
  const t = pal.t;
  const mark = statusMark(pal, topStatus, true);
  const badge = !hovered ? gitChip(gitBranch, gitAhead, gitBehind, t) : null;

  return h_flex()
    .relative()
    .id(`sp-only-${w.id}`)
    .h(38)
    .px(8)
    .gap(8)
    .flex_none()
    .rounded(9)
    .items_center()
    .cursor_pointer()
    .when(w.active, (el) => el.bg(pal.selected80).border_1().border_color(t.input))
    .when(!w.active, (el) => el.bg(pal.raised55).border_1().border_color(pal.border94).hover((s) => s.bg(pal.raisedb0).border_color(t.input)))
    .when(isPressed && !isOver, (el) => el.opacity(0.5))
    .when(isOver, (el) =>
      el.child(
        div()
          .absolute()
          .left(4)
          .right(4)
          .h(2)
          .rounded(1)
          .bg(t.accent)
          .when(fromIdx < i, (line) => line.bottom(0))
          .when(fromIdx > i, (line) => line.top(0)),
      ),
    )
    .on_hover(onHover)
    .on_mouse_down("left", () => owner.beginDrag(w.id))
    .when(owner.pressed !== null, (el) => el.on_mouse_move((e) => owner.moveDrag(e, w)))
    .on_mouse_up("left", () => owner.endDrag(w))
    .on_mouse_down("right", (_e, cx) => {
      cx.stop_propagation();
      owner.spaceMenu(w);
    })
    .child(
      h_flex()
        .size(22)
        .flex_none()
        .rounded(6)
        .bg(fillBg)
        .border_1()
        .border_color(fillBorder)
        .items_center()
        .justify_center()
        .text_size(12)
        .font_bold()
        .text_color(fill)
        .child(avatar),
    )
    .child(div().flex_1().min_w(0).truncate().text_size(14).font_semibold().text_color(t.foreground).child(w.name))
    .when(Boolean(badge), (el) => el.child(badge))
    .when(hovered, (el) =>
      el.child(
        div()
          .id(`sp-only-add-${w.id}`)
          .size(22)
          .flex_none()
          .flex()
          .items_center()
          .justify_center()
          .rounded(5)
          .text_color(t.dim)
          .tooltip(`New tab in ${w.name}`)
          .hover((s) => s.bg(t.raised).text_color(t.foreground))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => {
            cx.stop_propagation();
            doRun("tab.new", { space: w.id });
          })
          .child(svg("mods/workspace-chrome/plus.svg").size(13)),
      ),
    )
    .when(Boolean(mark), (el) => el.child(mark));
}

class SpaceOnlyView extends View {
  init(p) {
    this.sid = p?.sid;
  }
  render() {
    const entry = SPONLY_STATE.get(this.sid);
    if (!entry?.snap) return div();
    return buildSpaceOnlyRow(entry.snap, entry.hovered, (on, cx) => {
      if (entry.hovered !== on) {
        entry.hovered = on;
        cx.notify();
      }
    });
  }
}

function buildSubRow(pal, s, shown, listed) {
  const t = pal.t;
  const k = s.t;
  const st = kidStatus(k, listed);
  const pic = progIcon(k.program?.icon, k.program?.tint, 14, t.muted);
  const on = k.address === shown;
  const mark = statusMark(pal, st, true);
  return h_flex()
    .id(`sub-${k.address}`)
    .pl(26)
    .pr(6)
    .h(28)
    .flex_none()
    .rounded(6)
    .gap(0)
    .items_center()
    .text_size(14)
    .cursor_pointer()
    .when(on, (el) => el.bg(t.selected))
    .when(!on, (el) => el.hover((el) => el.bg(t.hover)))
    .on_click(() => (listed.has(k.address) ? doRun("pane.focus", { terminal: k.address }) : doRun("terminal.peek", { terminal: k.address })))
    .children(
      s.lines.map((l) =>
        div()
          .self_start()
          .mt(-4)
          .w(8)
          .h(17)
          .mr(4)
          .flex_none()
          .when(Boolean(l), (el) => el.border_l(1).border_color(t.input))
          .when(l === "└" || l === "├", (el) => el.border_b(1).rounded_bl(5)),
      ),
    )
    .when(Boolean(pic), (el) => el.child(div().mr(6).child(pic)))
    .child(div().flex_1().min_w(0).truncate().text_color(on ? t.foreground : t.dim).child(k.name || k.template || k.program?.name || k.address))
    .when(Boolean(mark), (el) => el.child(mark));
}

function buildSidebarBody(snap) {
  const { mode, pal, owner } = snap;
  const t = pal.t;

  if (mode === "rail") {
    const { railItems } = snap;
    return v_flex()
      .size_full()
      .min_h(0)
      .py(6)
      .gap(4)
      .items_center()
      .overflow_y_scrollbar()
      .mode("scrolling")
      .children(
        railItems.map((it) =>
          h_flex()
            .id(`rail-${it.id}`)
            .relative()
            .size(30)
            .flex_none()
            .rounded(8)
            .items_center()
            .justify_center()
            .cursor_pointer()
            .tooltip(it.name)
            .when(it.active, (el) => el.bg(t.selected).border_1().border_color(t.input))
            .when(!it.active, (el) => el.hover((s) => s.bg(t.hover)))
            .on_click(() => doRun("space.select", { id: it.id }))
            .child(div().text_size(11.5).font_bold().text_color(it.color).child(it.avatar))
            .when(Boolean(it.dotColor), (el) => el.child(div().absolute().right(3).top(3).size(5.5).rounded(3).bg(it.dotColor))),
        ),
      );
  }

  if (mode === "spaces") {
    const { spCount, newSpaceTip, newSpaceArgs, emptyLabel, isDragging, rowSpecs } = snap;
    const spaceItems = new Array(rowSpecs.length);
    for (let i = 0; i < rowSpecs.length; i++) {
      const rs = rowSpecs[i];
      spaceItems[i] = rs.slot ? rs.slot.ent : buildSpaceOnlyRow(rs.snap, false, () => {});
    }
    return v_flex()
      .size_full()
      .min_h(0)
      .when(isDragging, (el) => el.on_window_mouse_up("left", (_e, cx) => owner.clearDrag(cx)))
      .child(
        h_flex()
          .h(44)
          .px(10)
          .flex_none()
          .items_center()
          .justify_between()
          .child(
            h_flex()
              .gap(6)
              .items_center()
              .child(div().text_size(14).font_semibold().text_color(t.muted).child("Spaces"))
              .when(spCount > 0, (el) =>
                el.child(div().px(5).py(0.5).rounded(4).bg(pal.raised80).text_size(12).text_color(t.muted).child(String(spCount))),
              ),
          )
          .child(
            div()
              .id("space-new-only")
              .size(30)
              .flex_none()
              .flex()
              .items_center()
              .justify_center()
              .rounded(7)
              .bg(pal.raised80)
              .border_1()
              .border_color(pal.borderb8)
              .text_color(t.foreground)
              .cursor_pointer()
              .tooltip(newSpaceTip)
              .hover((s) => s.bg(t.raised).border_color(t.input).text_color(t.foreground))
              .on_click(() => doRun("space.new", newSpaceArgs))
              .child(svg("mods/workspace-chrome/plus.svg").size(14)),
          ),
      )
      .when(spaceItems.length === 0, (el) =>
        el.child(
          v_flex()
            .flex_1()
            .items_center()
            .justify_center()
            .gap(8)
            .px(16)
            .child(div().text_size(14).font_medium().text_color(t.muted).child(emptyLabel))
            .child(
              h_flex()
                .id("empty-space-new-only")
                .h(30)
                .px(12)
                .gap(6)
                .rounded(7)
                .items_center()
                .cursor_pointer()
                .bg(t.hover)
                .border_1()
                .border_color(t.border)
                .text_size(13)
                .text_color(t.foreground)
                .hover((s) => s.bg(t.raised))
                .on_click(() => doRun("space.new", newSpaceArgs))
                .child(svg("mods/workspace-chrome/plus.svg").size(13))
                .child("新建 Space"),
            ),
        ),
      )
      .when(spaceItems.length > 0, (el) =>
        el.child(
          v_flex()
            .id("spaces-only-list")
            .flex_1()
            .min_h(0)
            .px(10)
            .pt(4)
            .pb(10)
            .gap(8)
            .overflow_y_scrollbar()
            .mode("scrolling")
            .track_scroll(owner.spacesScroll)
            .children(spaceItems),
        ),
      );
  }

  // Unified Agents + Space Cards view
  const {
    filter,
    totalAgents,
    activeAgents,
    newSpaceTip,
    newSpaceArgs,
    emptyLabel,
    isDragging,
    pinnedSpecs,
    cardSpecs,
    shownAgent,
    listed,
  } = snap;

  const renderAgentSpec = (as) => {
    const mainEl = as.slot ? as.slot.ent : buildAgentMainRow(as.snap, false, () => {}, () => {});
    if (!as.subs || as.subs.length === 0) return [mainEl];
    const out = [mainEl];
    for (let i = 0; i < as.subs.length; i++) out.push(buildSubRow(pal, as.subs[i], shownAgent, listed));
    return out;
  };

  const cards = [];
  if (pinnedSpecs.length > 0) {
    const rows = [];
    for (let i = 0; i < pinnedSpecs.length; i++) {
      const r = renderAgentSpec(pinnedSpecs[i]);
      for (let j = 0; j < r.length; j++) rows.push(r[j]);
    }
    cards.push(
      v_flex()
        .id("card-pinned")
        .p(4)
        .gap(2)
        .flex_none()
        .rounded(10)
        .bg(pal.raised55)
        .border_1()
        .border_color(pal.border94)
        .child(
          h_flex()
            .h(26)
            .px(6)
            .gap(6)
            .items_center()
            .child(svg("mods/workspace-chrome/pin.svg").size(12).text_color(t.accent))
            .child(div().text_size(14).font_semibold().text_color(t.muted).child("Pinned")),
        )
        .children(rows),
    );
  }

  for (let i = 0; i < cardSpecs.length; i++) {
    const cs = cardSpecs[i];
    const w = cs.w;
    const headEl = cs.headSlot ? cs.headSlot.ent : buildSpaceHead(cs.headSnap, false, () => {});
    let agentChildren = null;
    if (cs.agentSpecs.length > 0) {
      agentChildren = [];
      for (let j = 0; j < cs.agentSpecs.length; j++) {
        const r = renderAgentSpec(cs.agentSpecs[j]);
        for (let k = 0; k < r.length; k++) agentChildren.push(r[k]);
      }
    }
    cards.push(
      v_flex()
        .relative()
        .id(`card-${w.id}`)
        .p(5)
        .gap(3)
        .flex_none()
        .rounded(10)
        .when(w.active, (el) => el.bg(pal.selected4c).border_1().border_color(pal.inputd8))
        .when(!w.active, (el) => el.bg(pal.raised55).border_1().border_color(pal.border94).hover((s) => s.bg(pal.raisedb0).border_color(t.input)))
        .when(cs.isPressed && !cs.isOver, (el) => el.opacity(0.5))
        .when(cs.isOver, (el) =>
          el.child(
            div()
              .absolute()
              .left(4)
              .right(4)
              .h(2)
              .rounded(1)
              .bg(t.accent)
              .when(cs.fromIndex < cs.spIdx, (line) => line.bottom(0))
              .when(cs.fromIndex > cs.spIdx, (line) => line.top(0)),
          ),
        )
        .when(isDragging, (el) => el.on_mouse_move((e) => owner.moveDrag(e, w)))
        .on_mouse_up("left", () => owner.endDrag(w))
        .child(headEl)
        .when(Boolean(agentChildren), (el) =>
          el.child(
            v_flex()
              .ml(15)
              .pl(8)
              .mt(1)
              .pb(2)
              .gap(2)
              .border_l(1)
              .border_color(pal.borderc4)
              .children(agentChildren),
          ),
        ),
    );
  }

  const segBtn = (id, text, count, active, activeTone = null) =>
    h_flex()
      .id(`seg-${id}`)
      .flex_1()
      .h(26)
      .px(active ? 8 : 9)
      .gap(5)
      .rounded(6)
      .items_center()
      .justify_center()
      .cursor_pointer()
      .text_size(14)
      .when(active, (el) => el.bg(t.selected).border_1().border_color(t.input).font_medium().text_color(t.foreground))
      .when(!active, (el) => el.text_color(t.muted).hover((s) => s.text_color(t.foreground)))
      .on_click(() => owner.setFilter(id))
      .child(text)
      .when(count > 0, (el) =>
        el.child(div().text_size(12).font_medium().text_color(activeTone ?? (active ? t.foreground : t.muted)).child(String(count))),
      );

  return v_flex()
    .size_full()
    .min_h(0)
    .when(isDragging, (el) => el.on_window_mouse_up("left", (_e, cx) => owner.clearDrag(cx)))
    .child(
      h_flex()
        .h(44)
        .px(10)
        .gap(6)
        .flex_none()
        .items_center()
        .child(
          h_flex()
            .flex_1()
            .p(2)
            .gap(2)
            .rounded(8)
            .bg(pal.chrome60)
            .border_1()
            .border_color(pal.borderaa)
            .items_center()
            .child(segBtn("all", "All", totalAgents, filter === "all"))
            .child(segBtn("active", "Active", activeAgents, filter === "active", activeAgents > 0 ? t.working : null)),
        )
        .child(
          div()
            .id("space-new")
            .size(30)
            .flex_none()
            .flex()
            .items_center()
            .justify_center()
            .rounded(7)
            .bg(pal.raised80)
            .border_1()
            .border_color(pal.borderb8)
            .text_color(t.foreground)
            .cursor_pointer()
            .tooltip(newSpaceTip)
            .hover((s) => s.bg(t.raised).border_color(t.input).text_color(t.foreground))
            .on_click(() => doRun("space.new", newSpaceArgs))
            .child(svg("mods/workspace-chrome/plus.svg").size(14)),
        ),
    )
    .when(cards.length === 0, (el) =>
      el.child(
        v_flex()
          .flex_1()
          .items_center()
          .justify_center()
          .gap(8)
          .px(16)
          .child(div().text_size(14).font_medium().text_color(t.muted).child(emptyLabel))
          .when(filter === "active", (e) =>
            e.child(div().text_size(13).text_color(t.dim).child("No agents are working or waiting right now.")),
          )
          .when(filter !== "active", (e) =>
            e.child(
              h_flex()
                .id("empty-space-new")
                .h(30)
                .px(12)
                .gap(6)
                .rounded(7)
                .items_center()
                .cursor_pointer()
                .bg(t.hover)
                .border_1()
                .border_color(t.border)
                .text_size(13)
                .text_color(t.foreground)
                .hover((s) => s.bg(t.raised))
                .on_click(() => doRun("space.new", newSpaceArgs))
                .child(svg("mods/workspace-chrome/plus.svg").size(13))
                .child("新建 Space"),
            ),
          ),
      ),
    )
    .when(cards.length > 0, (el) =>
      el.child(
        v_flex()
          .id("unified-list")
          .flex_1()
          .min_h(0)
          .px(10)
          .pt(4)
          .pb(10)
          .gap(8)
          .overflow_y_scrollbar()
          .mode("scrolling")
          .track_scroll(owner.scroll)
          .children(cards),
      ),
    );
}

class SidebarBodySlot extends View {
  init(p) {
    this.sid = p?.sid;
  }
  render() {
    const snap = BODY_STATE.get(this.sid);
    return snap ? buildSidebarBody(snap) : div();
  }
}

class Reconciler {
  constructor(cx, checkMode) {
    this.acx = cx;
    this.checkMode = checkMode;
    this.queue = new Set();
    this.growReq = { heads: 0, agents: 0, sponly: 0 };
    this.onGrow = null;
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
        if (this.onGrow && (this.growReq.heads > 0 || this.growReq.agents > 0 || this.growReq.sponly > 0)) {
          const req = { ...this.growReq };
          this.growReq.heads = 0;
          this.growReq.agents = 0;
          this.growReq.sponly = 0;
          try {
            this.onGrow(tcx, req);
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

  requestGrow(kind, need) {
    if (need > this.growReq[kind]) {
      this.growReq[kind] = need;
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

const INIT_HEAD_POOL = 12;
const INIT_AGENT_POOL = 24;
const INIT_SPONLY_POOL = 12;

export default class NeonGlassSidebar extends View {
  init(_props, cx) {
    this.aheadBehind = {};
    this.checked = {};
    this.pending = new Set();
    this.busy = {};
    this.ready = {};
    this.at = {};
    this.pressed = null;
    this.over = null;
    this.pressToken = 0;
    this.hoveredAgentEntry = null;
    this.scroll = ScrollHandle.new();
    this.spacesScroll = ScrollHandle.new();
    this.revealedSpace = null;
    this.revealedAt = -1;
    this.revealedSpacesMode = null;
    this.revealedSpacesAt = -1;
    this.machinesKey = "";
    this.machinesBusy = false;
    this.machinesStale = false;
    this.foldedSpaces = new Set();
    this.helperChoices = {};
    this.changedDirty = false;
    this.lastGitSig = "";
    this.lastNavOrderKey = "";
    this.lastColorsSig = "";
    this._qPrev = [];
    this._qLen = -1;
    this.foldRev = 0;
    this.helperRev = 0;
    this.gitRev = 0;
    this.keptColors = {};
    this.spById = new Map();
    this.spIndexById = new Map();
    this.filter = shared("neonglass.filter") === "active" ? "active" : "all";
    this.sid = `sb-${NEXT_SID++}`;

    const isCheck = checking();
    this.rec = new Reconciler(cx, isCheck);
    this.bodyGate = new PooledSingleSlot(cx, SidebarBodySlot, this.sid, this.rec);
    this.mountedSlots = new Set();
    this.headSlots = [];
    this.headSids = [];
    this.agentSlots = [];
    this.agentSids = [];
    this.spOnlySlots = [];
    this.spOnlySids = [];
    for (let i = 0; i < INIT_HEAD_POOL; i++) this.addHeadSlot(cx);
    for (let i = 0; i < INIT_AGENT_POOL; i++) this.addAgentSlot(cx);
    for (let i = 0; i < INIT_SPONLY_POOL; i++) this.addSpOnlySlot(cx);
    this.rec.onGrow = (acx, req) => {
      let grew = false;
      const hTarget = Math.min(64, req.heads + 4);
      while (this.headSlots.length < hTarget) {
        this.addHeadSlot(acx);
        grew = true;
      }
      const aTarget = Math.min(128, req.agents + 8);
      while (this.agentSlots.length < aTarget) {
        this.addAgentSlot(acx);
        grew = true;
      }
      const sTarget = Math.min(64, req.sponly + 4);
      while (this.spOnlySlots.length < sTarget) {
        this.addSpOnlySlot(acx);
        grew = true;
      }
      if (grew) acx.notify();
    };

    try {
      this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}");
    } catch {
      this.changed = {};
    }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};

    try {
      this.foldedSpaces = new Set(JSON.parse(localStorage.getItem("spaces.folded") ?? "[]"));
    } catch {
      this.foldedSpaces = new Set();
    }

    try {
      const rawHelpers = JSON.parse(localStorage.getItem("helpers.folded") ?? "{}");
      this.helperChoices = rawHelpers && typeof rawHelpers === "object" && !Array.isArray(rawHelpers) ? rawHelpers : {};
    } catch {
      this.helperChoices = {};
    }

    if (isCheck) return;
    // Prune stale fallback timestamps (> 24h) on startup to keep store.json tiny.
    const cutoff = Date.now() - 86400000;
    let pruned = false;
    for (const [k, c] of Object.entries(this.changed)) {
      if (!c || typeof c.at !== "number" || c.at < cutoff) {
        delete this.changed[k];
        pruned = true;
      }
    }
    if (pruned) {
      try {
        localStorage.setItem("changed", JSON.stringify(this.changed));
      } catch {}
    }

    this.refreshMachines(cx);
    this.tickGit(cx);
    cx.timer.every(MACHINES_EVERY, (tcx) => this.refreshMachines(tcx));
    cx.timer.every(60000, (tcx) => {
      if (this.changedDirty) {
        this.changedDirty = false;
        try {
          localStorage.setItem("changed", JSON.stringify(this.changed));
        } catch {}
      }
      this.tickGit(tcx);
    });
    // Refresh elapsed duration only for the single currently hovered agent row entity.
    cx.timer.every(30000, (tcx) => {
      if (window()?.visible !== false && this.hoveredAgentEntry?.slot) {
        try {
          tcx.notify(this.hoveredAgentEntry.slot.ent);
        } catch {}
      }
    });
  }

  addHeadSlot(cx) {
    const sid = `${this.sid}-h${this.headSlots.length}`;
    this.headSids.push(sid);
    HEAD_STATE.set(sid, { snap: null, hovered: false });
    this.headSlots.push(new PooledSingleSlot(cx, SpaceHeadView, sid, this.rec));
  }

  addAgentSlot(cx) {
    const sid = `${this.sid}-a${this.agentSlots.length}`;
    this.agentSids.push(sid);
    const slot = new PooledSingleSlot(cx, AgentRowView, sid, this.rec);
    AGENT_STATE.set(sid, { snap: null, hovered: false, slot });
    this.agentSlots.push(slot);
  }

  addSpOnlySlot(cx) {
    const sid = `${this.sid}-o${this.spOnlySlots.length}`;
    this.spOnlySids.push(sid);
    SPONLY_STATE.set(sid, { snap: null, hovered: false });
    this.spOnlySlots.push(new PooledSingleSlot(cx, SpaceOnlyView, sid, this.rec));
  }

  close() {
    this.rec?.close();
    BODY_STATE.delete(this.sid);
    for (let i = 0; i < this.headSids.length; i++) HEAD_STATE.delete(this.headSids[i]);
    for (let i = 0; i < this.agentSids.length; i++) AGENT_STATE.delete(this.agentSids[i]);
    for (let i = 0; i < this.spOnlySids.length; i++) SPONLY_STATE.delete(this.spOnlySids[i]);
  }

  setHoveredAgentEntry(next, source) {
    if (next) this.hoveredAgentEntry = next;
    else if (this.hoveredAgentEntry === source) this.hoveredAgentEntry = null;
  }

  setFilter(next) {
    this.filter = next;
    doSetShared("neonglass.filter", next);
    this.rec.notifyRoot();
  }

  setHelperFolded(address, folded) {
    this.helperChoices[address] = folded;
    this.helperRev++;
    if (!checking()) {
      try {
        localStorage.setItem("helpers.folded", JSON.stringify(this.helperChoices));
      } catch {}
    }
    this.rec.notifyRoot();
  }

  toggleFoldSpace(id) {
    if (!this.foldedSpaces.delete(id)) this.foldedSpaces.add(id);
    this.foldRev++;
    const bus = getBus();
    const sp = bus.wave("spaces", spaces);
    const live = new Set(sp.map((s) => s.id));
    const ms = bus.wave("machines", machines);
    const waiting = new Set();
    for (let i = 0; i < ms.length; i++) if (ms[i].layout !== "ready") waiting.add(ms[i].name ?? null);
    for (const f of this.foldedSpaces) {
      if (!live.has(f) && !waiting.has(machineOfId(f))) this.foldedSpaces.delete(f);
    }
    if (!checking()) localStorage.setItem("spaces.folded", JSON.stringify([...this.foldedSpaces]));
    this.rec.notifyRoot();
  }

  beginDrag(id) {
    this.pressed = id;
    this.over = id;
    this.pressToken++;
    this.rec.notifyRoot();
  }

  moveDrag(e, w) {
    if (this.pressed === null) return;
    if (e.pressed_button !== "left") {
      this.pressed = null;
      this.over = null;
      this.pressToken++;
      this.rec.notifyRoot();
      return;
    }
    const source = this.spById.get(this.pressed);
    const over = source && (source.machine ?? null) === (w.machine ?? null) ? w.id : null;
    if (this.over !== over) {
      this.over = over;
      this.rec.notifyRoot();
    }
  }

  endDrag(w) {
    if (this.pressed === null) return;
    const from = this.pressed;
    const over = this.over;
    this.pressed = null;
    this.over = null;
    this.pressToken++;
    if (over === w.id && from !== w.id) {
      const idx = this.spIndexById.get(w.id);
      if (idx !== undefined) doRun("space.move", { id: from, index: idx + 1 });
    } else if (from === w.id) {
      doRun("space.select", { id: w.id });
    }
    this.rec.notifyRoot();
  }

  clearDrag(cx) {
    if (this.pressed === null && this.over === null) return;
    const token = this.pressToken;
    cx.spawn(async (acx) => {
      await acx.sleep(1);
      if (this.pressToken === token && (this.pressed !== null || this.over !== null)) {
        this.pressed = null;
        this.over = null;
        this.rec.notifyRoot();
      }
    });
  }

  spaceMenu(w) {
    openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: w.id } } });
  }

  track(list, now) {
    let dirty = false;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      // Native AgentInfo.since avoids localStorage persistence entirely.
      if (typeof a.since === "number" && Number.isFinite(a.since)) continue;
      const s = a.status === "done" ? "idle" : a.status;
      const prev = this.changed[a.address];
      if (prev?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) {
      if (!listed.has(k) && now - c.at > 86400000) delete this.changed[k];
    }
    this.changedDirty = true;
  }

  since(a) {
    if (typeof a.since === "number" && Number.isFinite(a.since)) return a.since;
    return this.changed[a.address]?.at ?? 0;
  }

  tickGit(cx) {
    if (window()?.visible === false) return;
    const sp = spaces();
    const ps = panes();
    this.syncGit(Date.now(), sp, ps, spaceCwds(sp, ps), cx);
  }

  syncGit(now, sp, ps, cwds, cx) {
    const due = this.due(now, sp, ps, cwds);
    if (due.size) this.refreshGit(due, cx);
  }

  // Only queries ahead/behind for spaces where Herdr natively reports a git branch.
  due(now, sp, ps, cwds) {
    const at = {};
    const gitKeys = new Map();
    for (let i = 0; i < sp.length; i++) {
      const s = sp[i];
      const cwd = cwds.get(s.id) || "";
      const k = whereKey(s.machine ?? null, cwd);
      at[s.id] = k;
      if (cwd && s.branch) {
        gitKeys.set(k, { on: s.machine ?? null, cwd, branch: s.branch });
      }
    }
    for (const k of Object.keys(this.aheadBehind)) {
      if (!gitKeys.has(k)) {
        delete this.aheadBehind[k];
        delete this.checked[k];
        this.gitRev++;
      }
    }
    const due = new Map();
    for (const [k, meta] of gitKeys) {
      const prev = this.aheadBehind[k];
      if (!prev || prev.branch !== meta.branch) {
        due.set(k, meta);
      }
    }
    for (const [id, k] of Object.entries(at)) {
      if (this.at[id] && this.at[id] !== k && gitKeys.has(k)) {
        due.set(k, gitKeys.get(k));
      }
    }
    this.at = at;

    const spaceOf = new Map();
    for (let i = 0; i < sp.length; i++) {
      const s = sp[i];
      const tabs = s.tabs;
      if (tabs) {
        for (let j = 0; j < tabs.length; j++) spaceOf.set(tabs[j].id, s);
      }
    }
    const busy = {};
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      const s = spaceOf.get(p.tab);
      if (!p.terminal || !s) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) {
        const k = at[s.id];
        const meta = gitKeys.get(k);
        if (meta && now - (this.checked[k] ?? 0) >= MIN_REPO_GAP) due.set(k, meta);
      }
    }
    this.busy = busy;

    const ms = machines();
    for (let i = 0; i < ms.length; i++) {
      const m = ms[i];
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) {
        for (const [k, meta] of gitKeys) {
          if (meta.on === m.name) due.set(k, meta);
        }
      }
      this.ready[m.name] = ready;
    }

    if (window()?.active) {
      for (const [k, meta] of gitKeys) {
        if (meta.cwd.startsWith("/mnt/")) continue;
        if (now - (this.checked[k] ?? 0) > FALLBACK) due.set(k, meta);
      }
    }
    return due;
  }

  refreshMachines(cx) {
    if (window()?.visible === false) {
      this.machinesStale = true;
      return;
    }
    const bus = getBus();
    if (this.machinesBusy || bus.extraMachinesBusy) return;
    this.machinesBusy = true;
    bus.extraMachinesBusy = true;
    this.machinesStale = false;
    cx.spawn(async (acx) => {
      let changed = false;
      try {
        const r = await hc(["machine", "ls", "--json"]);
        if (r.code === 0) {
          const next = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary);
          const key = next
            .map((m) => m.name ?? "")
            .sort()
            .join("\0");
          bus.extraMachines = next;
          bus.extraMachinesLoaded = true;
          if (key !== this.machinesKey) {
            this.machinesKey = key;
            bus.extraMachinesRev = (bus.extraMachinesRev ?? 0) + 1;
            changed = true;
          }
        }
      } catch {} finally {
        this.machinesBusy = false;
        bus.extraMachinesBusy = false;
      }
      if (changed) {
        bus.invalidate();
        acx.notify();
      }
    });
  }

  refreshGit(dueMap, cx) {
    for (const [k, meta] of dueMap) this.pending.add(JSON.stringify([k, meta.on, meta.cwd, meta.branch]));
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (acx) => {
      let changed = false;
      try {
        while (this.pending.size) {
          const batch = [...this.pending];
          this.pending.clear();
          for (let i = 0; i < batch.length; i++) {
            const [k, on, cwd, branch] = JSON.parse(batch[i]);
            if (await this.checkAheadBehind(k, on, cwd, branch)) changed = true;
          }
        }
      } finally {
        this.refreshing = false;
      }
      if (changed) {
        this.gitRev++;
        acx.notify();
      }
    });
  }

  async checkAheadBehind(key, on, cwd, branch) {
    this.checked[key] = Date.now();
    const prev = this.aheadBehind[key];
    try {
      const counts = await exec("git", [...GIT_READ, "rev-list", "--left-right", "--count", "HEAD...@{upstream}"], {
        cwd,
        on,
        timeout: GIT_TIMEOUT,
      });
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const next = {
        branch,
        ahead: Number.isFinite(ahead) ? ahead : 0,
        behind: Number.isFinite(behind) ? behind : 0,
      };
      this.aheadBehind[key] = next;
      return !prev || prev.branch !== next.branch || prev.ahead !== next.ahead || prev.behind !== next.behind;
    } catch {
      const next = { branch, ahead: prev?.ahead ?? 0, behind: prev?.behind ?? 0 };
      this.aheadBehind[key] = next;
      return !prev;
    }
  }

  tree(byParent, addr, lead = [], seen = new Set()) {
    const kids = byParent.get(addr);
    if (!kids?.length) return [];
    const out = [];
    for (let i = 0; i < kids.length; i++) {
      const k = kids[i];
      if (seen.has(k.address)) continue;
      seen.add(k.address);
      const last = i === kids.length - 1;
      out.push({ t: k, lines: [...lead, last ? "└" : "├"] });
      const nested = this.tree(byParent, k.address, [...lead, last ? "" : "│"], seen);
      for (let j = 0; j < nested.length; j++) out.push(nested[j]);
    }
    return out;
  }

  resolveSpaceColors(bus, sp, savedColors) {
    let sig = "";
    for (let i = 0; i < sp.length; i++) sig += `${sp[i].id}:${savedColors[sp[i].id] ?? ""}|`;
    const savedKeys = Object.keys(savedColors);
    sig += `#${savedKeys.length}`;
    if (sig === this.lastColorsSig) return this.keptColors;
    this.lastColorsSig = sig;

    const ids = new Set();
    for (let i = 0; i < sp.length; i++) ids.add(sp[i].id);
    const ms = bus.wave("machines", machines);
    const waiting = new Set();
    for (let i = 0; i < ms.length; i++) if (ms[i].layout !== "ready") waiting.add(ms[i].name ?? null);

    const kept = {};
    const colorCounts = new Map(PALETTE.map((c) => [c, 0]));
    for (let i = 0; i < savedKeys.length; i++) {
      const id = savedKeys[i];
      const col = savedColors[id];
      if (ids.has(id) || waiting.has(machineOfId(id))) {
        kept[id] = col;
        if (colorCounts.has(col)) colorCounts.set(col, colorCounts.get(col) + 1);
      }
    }
    let colorChanged = Object.keys(kept).length !== savedKeys.length;
    for (let i = 0; i < sp.length; i++) {
      const p = sp[i];
      if (kept[p.id] || p.name === "~") continue;
      let best = PALETTE[0];
      let bestCount = colorCounts.get(best);
      for (let idx = 1; idx < PALETTE.length; idx++) {
        const c = PALETTE[idx];
        const cnt = colorCounts.get(c);
        if (cnt < bestCount) {
          best = c;
          bestCount = cnt;
        }
      }
      kept[p.id] = best;
      colorCounts.set(best, bestCount + 1);
      colorChanged = true;
    }
    if (colorChanged && !checking()) doSetShared("space.colors", kept);
    this.keptColors = kept;
    return kept;
  }

  render(cx) {
    const bus = getBus().begin("neonglass-sidebar", this.rec?.checkMode ? null : this.rec?.acx);
    const pal = getPalette(bus);
    const t = pal.t;
    const sbNode = getLayoutNodes(bus).sidebar;
    const collapsed = (sbNode?.size?.px ?? Infinity) < 160;
    const isCheck = checking();
    if (!isCheck && this.machinesStale && bus.wave("window", window)?.visible !== false) {
      this.refreshMachines(cx);
    }

    const sp = bus.wave("spaces", spaces);
    const paneMaps = getPaneMaps(bus);
    const ps = paneMaps.all;
    let list = bus.wave("agents", agents);
    const filter = shared("neonglass.filter") === "active" ? "active" : "all";
    this.filter = filter;
    const viewMode = shared("neonglass.view") === "spaces" ? "spaces" : "agents";
    const rawSrv = shared("neonglass.machine");
    const selectedServer = typeof rawSrv === "string" ? rawSrv : null;
    const savedColors = shared("space.colors") ?? {};
    const ms = bus.wave("machines", machines);
    const defaultHelpersFolded = bus.wave("layoutOptions", layoutOptions).helpers === "folded";

    const needSubs = !collapsed && viewMode === "agents";
    const termInfo = needSubs ? getTermInfo(bus, list.length, ps.length) : null;
    const childMap = termInfo ? termInfo.childMap : null;
    const shownAgent = childMap && childMap.size > 0 ? bus.wave("focused", focused)?.agent ?? "" : "";
    const subSig = termInfo ? termInfo.subSig : "";
    const extraRev = bus.extraMachinesRev ?? 0;

    if (this._qLen >= 0 && this.bodyGate.sig !== null) {
      const prev = this._qPrev;
      if (
        prev[0] === pal.id &&
        prev[1] === collapsed &&
        prev[2] === filter &&
        prev[3] === viewMode &&
        prev[4] === selectedServer &&
        prev[5] === defaultHelpersFolded &&
        prev[6] === this.pressed &&
        prev[7] === this.over &&
        prev[8] === this.foldRev &&
        prev[9] === this.helperRev &&
        prev[10] === this.gitRev &&
        prev[11] === extraRev &&
        prev[12] === this.headSlots.length &&
        prev[13] === this.agentSlots.length &&
        prev[14] === this.spOnlySlots.length &&
        prev[15] === shownAgent &&
        prev[16] === subSig &&
        prev[17] === ms.length &&
        prev[18] === sp.length &&
        prev[19] === list.length &&
        prev[20] === ps.length
      ) {
        let k = 21;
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
            const tabs = s.tabs;
            const tl = tabs ? tabs.length : 0;
            if (
              prev[k++] !== s.id ||
              prev[k++] !== s.active ||
              prev[k++] !== s.name ||
              prev[k++] !== s.status ||
              prev[k++] !== s.branch ||
              prev[k++] !== s.machine ||
              prev[k++] !== s.folder ||
              prev[k++] !== savedColors[s.id] ||
              prev[k++] !== tl
            ) {
              same = false;
              break;
            }
            for (let j = 0; j < tl; j++) {
              const tb = tabs[j];
              if (prev[k++] !== tb.id || prev[k++] !== tb.named || prev[k++] !== tb.name) {
                same = false;
                break;
              }
            }
            if (!same) break;
          }
        }
        if (same) {
          for (let i = 0; i < list.length; i++) {
            const a = list[i];
            const pr = a.program;
            if (
              prev[k++] !== a.address ||
              prev[k++] !== a.pane ||
              prev[k++] !== a.tab ||
              prev[k++] !== a.space ||
              prev[k++] !== a.space_name ||
              prev[k++] !== a.status ||
              prev[k++] !== a.focused ||
              prev[k++] !== a.pinned ||
              prev[k++] !== a.title ||
              prev[k++] !== pr?.key ||
              prev[k++] !== pr?.icon ||
              prev[k++] !== pr?.tint
            ) {
              same = false;
              break;
            }
          }
        }
        if (same) {
          for (let i = 0; i < ps.length; i++) {
            const p = ps[i];
            if (
              prev[k++] !== p.pane ||
              prev[k++] !== p.tab ||
              prev[k++] !== p.cwd ||
              prev[k++] !== p.title ||
              prev[k++] !== p.focused ||
              prev[k++] !== p.status ||
              prev[k++] !== p.program?.key
            ) {
              same = false;
              break;
            }
          }
        }
        if (same && k === this._qLen) {
          return this.bodyGate.ent;
        }
      }
    }

    const rawList = list;
    const saveQuick = () => {
      if (this.bodyGate.sig === null) {
        this._qLen = -1;
        return;
      }
      const prev = this._qPrev;
      let k = 0;
      prev[k++] = pal.id;
      prev[k++] = collapsed;
      prev[k++] = filter;
      prev[k++] = viewMode;
      prev[k++] = selectedServer;
      prev[k++] = defaultHelpersFolded;
      prev[k++] = this.pressed;
      prev[k++] = this.over;
      prev[k++] = this.foldRev;
      prev[k++] = this.helperRev;
      prev[k++] = this.gitRev;
      prev[k++] = extraRev;
      prev[k++] = this.headSlots.length;
      prev[k++] = this.agentSlots.length;
      prev[k++] = this.spOnlySlots.length;
      prev[k++] = shownAgent;
      prev[k++] = subSig;
      prev[k++] = ms.length;
      prev[k++] = sp.length;
      prev[k++] = rawList.length;
      prev[k++] = ps.length;
      for (let i = 0; i < ms.length; i++) {
        prev[k++] = ms[i].name;
        prev[k++] = ms[i].layout;
      }
      for (let i = 0; i < sp.length; i++) {
        const s = sp[i];
        const tabs = s.tabs;
        const tl = tabs ? tabs.length : 0;
        prev[k++] = s.id;
        prev[k++] = s.active;
        prev[k++] = s.name;
        prev[k++] = s.status;
        prev[k++] = s.branch;
        prev[k++] = s.machine;
        prev[k++] = s.folder;
        prev[k++] = savedColors[s.id];
        prev[k++] = tl;
        for (let j = 0; j < tl; j++) {
          const tb = tabs[j];
          prev[k++] = tb.id;
          prev[k++] = tb.named;
          prev[k++] = tb.name;
        }
      }
      for (let i = 0; i < rawList.length; i++) {
        const a = rawList[i];
        const pr = a.program;
        prev[k++] = a.address;
        prev[k++] = a.pane;
        prev[k++] = a.tab;
        prev[k++] = a.space;
        prev[k++] = a.space_name;
        prev[k++] = a.status;
        prev[k++] = a.focused;
        prev[k++] = a.pinned;
        prev[k++] = a.title;
        prev[k++] = pr?.key;
        prev[k++] = pr?.icon;
        prev[k++] = pr?.tint;
      }
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i];
        prev[k++] = p.pane;
        prev[k++] = p.tab;
        prev[k++] = p.cwd;
        prev[k++] = p.title;
        prev[k++] = p.focused;
        prev[k++] = p.status;
        prev[k++] = p.program?.key;
      }
      this._qLen = k;
    };

    const cwds = spaceCwds(sp, ps);
    const now = Date.now();
    if (!isCheck) {
      let gitSig = "";
      for (let i = 0; i < sp.length; i++) {
        const s = sp[i];
        gitSig += `${s.id}:${s.machine ?? ""}:${s.branch ?? ""}:${cwds.get(s.id) ?? ""}|`;
      }
      if (gitSig !== this.lastGitSig) {
        this.lastGitSig = gitSig;
        this.syncGit(now, sp, ps, cwds, cx);
      }
    }

    const kept = this.resolveSpaceColors(bus, sp, savedColors);

    const listed = new Map();
    for (let i = 0; i < list.length; i++) listed.set(list[i].address, list[i].status);
    this.track(list, now);

    const treeCache = new Map();
    const getSubs = (addr) => {
      if (!childMap) return [];
      let subs = treeCache.get(addr);
      if (!subs) {
        subs = this.tree(childMap, addr);
        treeCache.set(addr, subs);
      }
      return subs;
    };

    if (needSubs && childMap.size > 0) {
      const nested = new Set();
      for (let i = 0; i < list.length; i++) {
        const subs = getSubs(list[i].address);
        for (let j = 0; j < subs.length; j++) nested.add(subs[j].t.address);
      }
      if (nested.size > 0) list = list.filter((a) => a.pinned || !nested.has(a.address));
    }

    const remoteSet = new Set();
    let localHasSpaces = false;
    for (let i = 0; i < sp.length; i++) {
      if (sp[i].machine) remoteSet.add(sp[i].machine);
      else localHasSpaces = true;
    }
    const extraM = bus.extraMachines;
    for (let i = 0; i < extraM.length; i++) if (extraM[i]?.name) remoteSet.add(extraM[i].name);
    const remoteMachines = [...remoteSet].sort();
    const singleMachine = !localHasSpaces && remoteMachines.length === 1 ? remoteMachines[0] : null;
    const knownServer =
      selectedServer === "__local__" ||
      remoteSet.has(selectedServer) ||
      ms.some((m) => m.name === selectedServer);
    const filterByServer = Boolean(selectedServer && selectedServer !== "all" && knownServer);

    const visibleSp = filterByServer
      ? sp.filter((w) => (selectedServer === "__local__" ? !w.machine : w.machine === selectedServer))
      : sp;
    const visibleSpaceIds = filterByServer ? new Set(visibleSp.map((w) => w.id)) : null;
    const visibleList = filterByServer ? list.filter((a) => visibleSpaceIds.has(a.space)) : list;

    const pinned = [];
    const unpinned = [];
    const agentsBySpace = new Map();
    let activeVisibleAgentCount = 0;
    for (let i = 0; i < visibleList.length; i++) {
      const a = visibleList[i];
      if (a.status !== "idle") activeVisibleAgentCount++;
      if (a.pinned) pinned.push(a);
      else {
        unpinned.push(a);
        let bucket = agentsBySpace.get(a.space);
        if (!bucket) {
          bucket = [];
          agentsBySpace.set(a.space, bucket);
        }
        bucket.push(a);
      }
    }

    const spById = new Map();
    const spIndexById = new Map();
    for (let i = 0; i < sp.length; i++) {
      spById.set(sp[i].id, sp[i]);
      spIndexById.set(sp[i].id, i);
    }
    this.spById = spById;
    this.spIndexById = spIndexById;

    const updateNavOrder = (order) => {
      const key = order.join("\0");
      if (key !== this.lastNavOrderKey) {
        this.lastNavOrderKey = key;
        setAgentOrder(order);
      }
    };

    if (collapsed) {
      updateNavOrder([...pinned, ...unpinned].map((a) => a.address));
      const railSp = visibleSp.length > 0 ? visibleSp : sp;
      const railItems = new Array(railSp.length);
      let railSig = `rail|${pal.id}`;
      for (let i = 0; i < railSp.length; i++) {
        const w = railSp[i];
        const cName = kept[w.id] ?? "ansi6";
        const fill = cName.startsWith("#") ? cName : (MARK[cName] ?? t[cName]);
        const st = w.status;
        const av = spaceAvatarCached(bus, w.name).avatar;
        const dotColor = st === "blocked" || st === "done" || st === "working" ? t[st] : null;
        const color = w.active ? fill : bus.withAlpha(fill, "cc");
        railItems[i] = { id: w.id, name: w.name, active: Boolean(w.active), avatar: av, color, dotColor };
        railSig += `|${w.id}:${w.active ? 1 : 0}:${w.name}:${color}:${dotColor ?? ""}`;
      }
      this.mountedSlots = new Set();
      if (this.bodyGate.sig !== railSig) {
        const bodySnap = { mode: "rail", pal, owner: this, railItems };
        BODY_STATE.set(this.sid, bodySnap);
        this.bodyGate.update(railSig);
      }
      saveQuick();
      return this.bodyGate.ent;
    }

    const newSpaceTarget = filterByServer ? (selectedServer === "__local__" ? "" : selectedServer) : singleMachine;
    const formatServerName = (m) => (!m ? "This computer" : m.toLowerCase() === "wsl" ? "WSL" : m);
    const newSpaceTip =
      newSpaceTarget !== null && newSpaceTarget !== undefined
        ? `New space on ${formatServerName(newSpaceTarget)} (Ctrl+Shift+N)`
        : "New space (Ctrl+Shift+N)";
    const newSpaceArgs = newSpaceTarget !== null && newSpaceTarget !== undefined ? { machine: newSpaceTarget } : {};
    const isDragging = this.pressed !== null;

    if (viewMode === "spaces") {
      updateNavOrder([...pinned, ...unpinned].map((a) => a.address));
      const allBySpace = new Map();
      for (let i = 0; i < visibleList.length; i++) {
        const a = visibleList[i];
        let bucket = allBySpace.get(a.space);
        if (!bucket) {
          bucket = [];
          allBySpace.set(a.space, bucket);
        }
        bucket.push(a);
      }
      const fromIdx = this.pressed === null ? -1 : visibleSp.findIndex((s) => s.id === this.pressed);
      const activeIdx = visibleSp.findIndex((s) => s.active);
      const activeId = visibleSp[activeIdx]?.id ?? null;
      if (activeId !== this.revealedSpacesMode || activeIdx !== this.revealedSpacesAt) {
        this.revealedSpacesMode = activeId;
        this.revealedSpacesAt = activeIdx;
        if (activeIdx >= 0) this.spacesScroll.scroll_to_item(activeIdx);
      }
      if (visibleSp.length > this.spOnlySlots.length) this.rec.requestGrow("sponly", visibleSp.length);

      const rowSpecs = new Array(visibleSp.length);
      let bodyStructSig = `spaces|${pal.id}|${isDragging ? 1 : 0}|${this.pressed ?? ""}|${this.over ?? ""}|${newSpaceTip}|${visibleSp.length}|${Math.min(visibleSp.length, this.spOnlySlots.length)}`;
      for (let i = 0; i < visibleSp.length; i++) {
        const w = visibleSp[i];
        const mine = allBySpace.get(w.id) ?? [];
        let topStatus = null;
        for (let j = 0; j < mine.length; j++) {
          const st = mine[j].status;
          if ((RANK[st] ?? 0) > (RANK[topStatus] ?? 0)) topStatus = st;
        }
        const ab = this.aheadBehind[whereKey(w.machine ?? null, cwds.get(w.id))];
        const gd = computeGitDisplay(bus, w.branch, ab?.ahead ?? 0, ab?.behind ?? 0, w.name);
        const cName = kept[w.id] ?? "ansi6";
        const fill = cName.startsWith("#") ? cName : (MARK[cName] ?? t[cName]);
        const fillBg = bus.withAlpha(fill, w.active ? "3c" : "28");
        const fillBorder = bus.withAlpha(fill, w.active ? "99" : "66");
        const avatar = spaceAvatarCached(bus, w.name).avatar;
        const isPressed = this.pressed === w.id;
        const isOver = this.pressed !== null && this.over === w.id && this.pressed !== w.id;
        const rSig = `${w.id}|${w.active ? 1 : 0}|${w.name}|${fill}|${topStatus ?? ""}|${gd.branch}|${gd.ahead}|${gd.behind}|${isPressed ? 1 : 0}|${isOver ? 1 : 0}|${fromIdx}|${i}|${pal.id}`;
        const rSnap = {
          pal,
          w,
          i,
          fromIdx,
          isPressed,
          isOver,
          fill,
          fillBg,
          fillBorder,
          avatar,
          gitBranch: gd.branch,
          gitAhead: gd.ahead,
          gitBehind: gd.behind,
          topStatus,
          owner: this,
        };
        if (i < this.spOnlySlots.length) {
          const sid = this.spOnlySids[i];
          const entry = SPONLY_STATE.get(sid);
          if (entry.snap?.w?.id !== w.id) entry.hovered = false;
          entry.snap = rSnap;
          rowSpecs[i] = { slot: this.spOnlySlots[i], sig: rSig, snap: rSnap, entry };
        } else {
          bodyStructSig += `|${rSig}`;
          rowSpecs[i] = { slot: null, sig: rSig, snap: rSnap, entry: null };
        }
      }

      const firstRender = this.bodyGate.sig === null;
      if (this.bodyGate.sig !== bodyStructSig) {
        const emptyLabel = filterByServer ? `${formatServerName(newSpaceTarget)} 暂无 Space` : "No spaces yet";
        const bodySnap = { mode: "spaces", pal, owner: this, spCount: visibleSp.length, newSpaceTip, newSpaceArgs, emptyLabel, isDragging, rowSpecs };
        BODY_STATE.set(this.sid, bodySnap);
        this.bodyGate.update(bodyStructSig);
      }

      const nextMounted = new Set();
      for (let i = 0; i < rowSpecs.length; i++) {
        const rs = rowSpecs[i];
        if (rs.slot) {
          nextMounted.add(rs.slot);
          rs.slot.update(rs.sig, !firstRender && !this.mountedSlots.has(rs.slot));
        }
      }
      this.mountedSlots = nextMounted;
      saveQuick();
      return this.bodyGate.ent;
    }

    // Unified Agents + Space Cards view
    const tabCounts = new Map();
    for (let i = 0; i < list.length; i++) {
      const tb = list[i].tab;
      tabCounts.set(tb, (tabCounts.get(tb) ?? 0) + 1);
    }
    const leads = paneMaps.leads;
    const tabMap = bus.wave("tabMap", () => {
      const m = new Map();
      for (let i = 0; i < sp.length; i++) {
        const tabs = sp[i].tabs;
        if (tabs) for (let j = 0; j < tabs.length; j++) m.set(tabs[j].id, tabs[j]);
      }
      return m;
    });

    const labelOf = (a) => {
      const tab = tabMap.get(a.tab);
      const many = tabCounts.get(a.tab) > 1;
      const raw = tab ? tabTitle(bus, many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : a.title || a.program?.name || "";
      if (/^\d+$/.test(raw)) return a.program?.name || raw;
      return raw;
    };

    let agentSlotIdx = 0;
    const makeAgentSpec = (a, showSpacePrefix) => {
      const subs = getSubs(a.address);
      let topSubStatus = null;
      for (let j = 0; j < subs.length; j++) {
        const st = kidStatus(subs[j].t, listed);
        if ((RANK[st] ?? 0) > (RANK[topSubStatus] ?? 0)) topSubStatus = st;
      }
      const forcedOpen = topSubStatus === "blocked";
      const helperFolded = (this.helperChoices[a.address] ?? defaultHelpersFolded) && !forcedOpen;
      const isActive = a.status !== "idle";
      const isFocused = Boolean(a.focused);
      const isPinned = Boolean(a.pinned);
      const name = labelOf(a);
      const whenAt = this.since(a);
      const iconPath = a.program?.icon ?? null;
      const iconTint = Boolean(a.program?.tint);
      const visibleSubs = helperFolded || subs.length === 0 ? null : subs;

      let subSig = "";
      if (visibleSubs) {
        for (let j = 0; j < visibleSubs.length; j++) {
          const kt = visibleSubs[j].t;
          subSig += `,${kt.address}:${kidStatus(kt, listed)}:${kt.address === shownAgent ? 1 : 0}:${kt.name || kt.template || ""}`;
        }
      }
      const aSig = `${a.address}|${a.pane}|${a.status}|${isFocused ? 1 : 0}|${isPinned ? 1 : 0}|${name}|${showSpacePrefix ? a.space_name ?? "" : ""}|${iconPath ?? ""}|${iconTint ? 1 : 0}|${subs.length}|${topSubStatus ?? ""}|${helperFolded ? 1 : 0}|${forcedOpen ? 1 : 0}|${pal.id}`;
      const aSnap = {
        pal,
        address: a.address,
        pane: a.pane,
        status: a.status,
        isFocused,
        isActive,
        isPinned,
        iconPath,
        iconTint,
        name,
        showSpacePrefix,
        spaceName: a.space_name ?? "",
        subsLen: subs.length,
        topSubStatus,
        forcedOpen,
        helperFolded,
        whenAt,
        owner: this,
      };
      const idx = agentSlotIdx++;
      let slot = null;
      let entry = null;
      if (idx < this.agentSlots.length) {
        const sid = this.agentSids[idx];
        entry = AGENT_STATE.get(sid);
        if (entry.snap?.address !== a.address) {
          entry.hovered = false;
          if (this.hoveredAgentEntry === entry) this.hoveredAgentEntry = null;
        }
        entry.snap = aSnap;
        slot = this.agentSlots[idx];
      }
      return { slot, entry, sig: aSig, subSig, snap: aSnap, subs: visibleSubs };
    };

    const visiblePinned = this.filter === "active" ? pinned.filter((a) => a.status !== "idle") : pinned;
    const navOrder = [];
    const pinnedSpecs = new Array(visiblePinned.length);
    let bodyStructSig = `agents|${pal.id}|${this.filter}|${visibleList.length}|${activeVisibleAgentCount}|${isDragging ? 1 : 0}|${this.pressed ?? ""}|${this.over ?? ""}|${newSpaceTip}|${visiblePinned.length}`;
    for (let i = 0; i < visiblePinned.length; i++) {
      navOrder.push(visiblePinned[i].address);
      const spec = makeAgentSpec(visiblePinned[i], true);
      pinnedSpecs[i] = spec;
      bodyStructSig += `|P:${spec.slot ? spec.slot.sid : spec.sig}${spec.subSig}`;
    }

    const fromIndex = this.pressed === null ? -1 : visibleSp.findIndex((s) => s.id === this.pressed);
    let activeCardIdx = -1;
    let activeSpaceId = null;
    let headSlotIdx = 0;
    const cardSpecs = [];

    for (let i = 0; i < visibleSp.length; i++) {
      const w = visibleSp[i];
      const mine = agentsBySpace.get(w.id) ?? [];
      const shownMine = this.filter === "active" ? mine.filter((a) => a.status !== "idle") : mine;
      if (this.filter === "active" && shownMine.length === 0) continue;

      for (let j = 0; j < shownMine.length; j++) navOrder.push(shownMine[j].address);

      const folded = this.filter === "all" && this.foldedSpaces.has(w.id);
      const ab = this.aheadBehind[whereKey(w.machine ?? null, cwds.get(w.id))];
      const gd = computeGitDisplay(bus, w.branch, ab?.ahead ?? 0, ab?.behind ?? 0, w.name);
      const cName = kept[w.id] ?? "ansi6";
      const fill = cName.startsWith("#") ? cName : (MARK[cName] ?? t[cName]);
      const fillBg = bus.withAlpha(fill, w.active ? "3c" : "28");
      const fillBorder = bus.withAlpha(fill, w.active ? "99" : "66");
      const avatar = spaceAvatarCached(bus, w.name).avatar;
      let topStatus = null;
      for (let j = 0; j < mine.length; j++) {
        const st = mine[j].status;
        if ((RANK[st] ?? 0) > (RANK[topStatus] ?? 0)) topStatus = st;
      }
      const hasUrgent = topStatus === "blocked" || topStatus === "working" || topStatus === "done";

      if (w.active) {
        activeCardIdx = cardSpecs.length + (pinnedSpecs.length > 0 ? 1 : 0);
        activeSpaceId = w.id;
      }

      const headSig = `${w.id}|${w.active ? 1 : 0}|${w.name}|${mine.length}|${folded ? 1 : 0}|${this.filter}|${fill}|${gd.branch}|${gd.ahead}|${gd.behind}|${topStatus ?? ""}|${pal.id}`;
      const headSnap = {
        pal,
        w,
        mineLen: mine.length,
        folded,
        filter: this.filter,
        fill,
        fillBg,
        fillBorder,
        avatar,
        gitBranch: gd.branch,
        gitAhead: gd.ahead,
        gitBehind: gd.behind,
        topStatus,
        hasUrgent,
        owner: this,
      };
      const hIdx = headSlotIdx++;
      let headSlot = null;
      let headEntry = null;
      if (hIdx < this.headSlots.length) {
        const sid = this.headSids[hIdx];
        headEntry = HEAD_STATE.get(sid);
        if (headEntry.snap?.w?.id !== w.id) headEntry.hovered = false;
        headEntry.snap = headSnap;
        headSlot = this.headSlots[hIdx];
      }

      const agentSpecs = [];
      if (!folded && shownMine.length > 0) {
        for (let j = 0; j < shownMine.length; j++) {
          const spec = makeAgentSpec(shownMine[j], false);
          agentSpecs.push(spec);
        }
      }

      const isPressed = this.pressed === w.id;
      const isOver = this.pressed !== null && this.over === w.id && this.pressed !== w.id;
      bodyStructSig += `|C:${w.id}:${w.active ? 1 : 0}:${isPressed ? 1 : 0}:${isOver ? 1 : 0}:${fromIndex}:${i}:${headSlot ? headSlot.sid : headSig}:${agentSpecs.length}`;
      for (let j = 0; j < agentSpecs.length; j++) {
        const as = agentSpecs[j];
        bodyStructSig += `|A:${as.slot ? as.slot.sid : as.sig}${as.subSig}`;
      }

      cardSpecs.push({
        w,
        spIdx: i,
        fromIndex,
        isPressed,
        isOver,
        headSlot,
        headEntry,
        headSig,
        headSnap,
        agentSpecs,
      });
    }

    if (headSlotIdx > this.headSlots.length) this.rec.requestGrow("heads", headSlotIdx);
    if (agentSlotIdx > this.agentSlots.length) this.rec.requestGrow("agents", agentSlotIdx);

    updateNavOrder(navOrder);

    if (activeSpaceId !== this.revealedSpace || activeCardIdx !== this.revealedAt) {
      this.revealedSpace = activeSpaceId;
      this.revealedAt = activeCardIdx;
      if (activeCardIdx >= 0) this.scroll.scroll_to_item(activeCardIdx);
    }

    // Update bodyGate first (only when card structure, active card, fold state, or sub-rows changed),
    // then update only the individual head/agent slots whose signature changed or that were newly mounted.
    const firstRender = this.bodyGate.sig === null;
    if (this.bodyGate.sig !== bodyStructSig) {
      const emptyLabel =
        this.filter === "active"
          ? "All caught up"
          : filterByServer
            ? `${formatServerName(newSpaceTarget)} 暂无 Space`
            : "No spaces yet";

      const bodySnap = {
        mode: "agents",
        pal,
        owner: this,
        filter: this.filter,
        totalAgents: visibleList.length,
        activeAgents: activeVisibleAgentCount,
        newSpaceTip,
        newSpaceArgs,
        emptyLabel,
        isDragging,
        pinnedSpecs,
        cardSpecs,
        shownAgent: shownAgent || null,
        listed,
      };
      BODY_STATE.set(this.sid, bodySnap);
      this.bodyGate.update(bodyStructSig);
    }

    const nextMounted = new Set();
    for (let i = 0; i < pinnedSpecs.length; i++) {
      const psSpec = pinnedSpecs[i];
      if (psSpec.slot) {
        nextMounted.add(psSpec.slot);
        psSpec.slot.update(psSpec.sig, !firstRender && !this.mountedSlots.has(psSpec.slot));
      }
    }
    for (let i = 0; i < cardSpecs.length; i++) {
      const cs = cardSpecs[i];
      if (cs.headSlot) {
        nextMounted.add(cs.headSlot);
        cs.headSlot.update(cs.headSig, !firstRender && !this.mountedSlots.has(cs.headSlot));
      }
      for (let j = 0; j < cs.agentSpecs.length; j++) {
        const as = cs.agentSpecs[j];
        if (as.slot) {
          nextMounted.add(as.slot);
          as.slot.update(as.sig, !firstRender && !this.mountedSlots.has(as.slot));
        }
      }
    }
    this.mountedSlots = nextMounted;

    saveQuick();
    return this.bodyGate.ent;
  }
}
