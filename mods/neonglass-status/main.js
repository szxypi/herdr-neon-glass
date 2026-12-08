import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, agents, machines, theme, run, window, keys, layout, shared, readTextFile, appHome, checking } from "herdr";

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

const KEY_LABELS = {
  enter: "Enter",
  space: "Space",
  escape: "Esc",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Del",
};

function ensureKeysFresh(bus) {
  const now = bus.waveAt >= 0 ? bus.waveAt : performance.now();
  if (bus.keysAt < 0 || now - bus.keysAt > 10000) {
    bus.keysAt = now;
    bus.keysVal = keys();
    bus.keysVer = (bus.keysVer ?? 0) + 1;
    bus.keyFmt.clear();
  }
}

function getFormattedKey(bus, layoutSection, mac, action, fallback) {
  ensureKeysFresh(bus);
  const cacheKey = `${layoutSection ?? ""}|${mac ? 1 : 0}|${action}`;
  const hit = bus.keyFmt.get(cacheKey);
  if (hit !== undefined) return hit;
  const allKeys = bus.keysVal;
  const b =
    (layoutSection && allKeys.find((k) => k.section === layoutSection && k.action === action)) ||
    allKeys.find((k) => k.section === "global" && k.action === action);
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

function buildStatus(snap) {
  const { pal, machineName, hasMachine, spaceName, spaceBranch, total, working, needs, hasFiles, hasChanges, filesOn, changesOn, searchMod, searchKey, paletteKey } = snap;
  const t = pal.t;
  const vsep = () => div().w(1).h(12).flex_none().bg(pal.borderb2);

  const pill = (id, keyText, desc, action) =>
    h_flex()
      .id(id)
      .h(22)
      .px(6)
      .gap(5)
      .flex_none()
      .rounded(6)
      .items_center()
      .cursor_pointer()
      .text_size(11.5)
      .text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click(action)
      .child(
        div()
          .px(6)
          .py(0.5)
          .rounded(5)
          .bg(pal.raised8c)
          .border_1()
          .border_color(pal.borderaa)
          .text_size(10.5)
          .font_medium()
          .text_color(t.foreground)
          .child(keyText),
      )
      .child(desc);

  const panelButton = (id, title, iconPath, on) =>
    h_flex()
      .id(`panel-${id}`)
      .h(26)
      .px(on ? 8 : 9)
      .gap(5)
      .flex_none()
      .items_center()
      .rounded(6)
      .cursor_pointer()
      .text_size(12)
      .when(on, (el) => el.bg(t.selected).border_1().border_color(t.input).font_medium().text_color(t.foreground))
      .when(!on, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .on_click(() => {
        if (on) doRun("layout.hide", { id: "panel" });
        else {
          doRun("layout.select", { stack: "panel-body", child: id });
          doRun("layout.show", { id: "panel" });
        }
      })
      .child(svg(iconPath).size(13).flex_none())
      .child(title);

  const hasPanels = hasFiles || hasChanges;

  return h_flex()
    .size_full()
    .min_w(0)
    .px(14)
    .gap(10)
    .items_center()
    .text_size(11.5)
    .text_color(t.muted)
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .gap(10)
        .items_center()
        .overflow_hidden()
        .child(
          h_flex()
            .flex_none()
            .gap(6)
            .items_center()
            .child(svg(`mods/workspace-chrome/${hasMachine ? "server" : "monitor"}.svg`).size(12.5).flex_none().text_color(t.muted))
            .child(div().font_medium().text_color(t.foreground).child(machineName)),
        )
        .when(Boolean(spaceName), (el) =>
          el
            .child(vsep())
            .child(div().flex_initial().min_w(0).max_w(160).truncate().text_color(t.muted).child(spaceName)),
        )
        .when(Boolean(spaceBranch), (el) =>
          el
            .child(vsep())
            .child(
              h_flex()
                .flex_initial()
                .min_w(0)
                .gap(5)
                .items_center()
                .tooltip(spaceBranch)
                .child(svg("mods/workspace-chrome/branch.svg").size(12).flex_none().text_color(t.muted))
                .child(div().min_w(0).max_w(180).truncate().text_color(t.muted).child(spaceBranch)),
            ),
        )
        .child(vsep())
        .child(
          h_flex()
            .flex_none()
            .gap(8)
            .items_center()
            .child(div().text_color(t.muted).child(`${total} ${total === 1 ? "agent" : "agents"}`))
            .when(working > 0, (el) =>
              el.child(
                h_flex()
                  .px(6)
                  .h(18)
                  .gap(4)
                  .rounded(5)
                  .items_center()
                  .bg(pal.working1f)
                  .text_size(10.5)
                  .font_medium()
                  .text_color(t.working)
                  .child(`${working} working`),
              ),
            )
            .when(needs > 0, (el) =>
              el.child(
                h_flex()
                  .px(6)
                  .h(18)
                  .gap(4)
                  .rounded(5)
                  .items_center()
                  .bg(pal.blocked26)
                  .text_size(10.5)
                  .font_semibold()
                  .text_color(t.blocked)
                  .child(`${needs} ${needs === 1 ? "needs" : "need"} you`),
              ),
            ),
        ),
    )
    .child(
      h_flex()
        .flex_none()
        .gap(4)
        .items_center()
        .when(hasFiles, (el) => el.child(panelButton("files", "Files", "mods/files/file.svg", filesOn)))
        .when(hasChanges, (el) => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg", changesOn)))
        .when(hasPanels, (el) => el.child(div().w(1).h(12).mx(4).flex_none().bg(pal.borderb2)))
        .child(pill("status-search", searchKey, "Search", () => doRun("mod.open", { name: searchMod })))
        .child(pill("status-palette", paletteKey, "Commands", () => doRun("app.palette"))),
    );
}

class StatusSlot extends View {
  init(p) {
    this.sid = p?.sid;
  }
  render() {
    const snap = STATE.get(this.sid);
    return snap ? buildStatus(snap) : div();
  }
}

class SingleSlot {
  constructor(cx, sid, checkMode) {
    this.acx = cx;
    this.checkMode = checkMode;
    this.ent = cx.new(StatusSlot, { sid });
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

export default class NeonGlassStatus extends View {
  init(_props, cx) {
    this.sid = `ngs-${NEXT_SID++}`;
    try {
      this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}");
    } catch {
      this.panels = {};
    }
    if (!this.panels || typeof this.panels !== "object" || Array.isArray(this.panels)) this.panels = {};
    this.searchMod = "picker";
    const isCheck = checking();
    this.gate = new SingleSlot(cx, this.sid, isCheck);
    this._fastOk = false;
    this._kVer = -1;
    this._kLayout = null;
    this._kMac = null;
    this._kSearchMod = null;
    this._searchKey = "Ctrl+P";
    this._paletteKey = "Ctrl+Shift+P";
    if (!isCheck) {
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
  }

  close() {
    this.gate?.close();
    STATE.delete(this.sid);
  }

  syncPanel(bus, sp, space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id;
      this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null;
        const want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) {
            doRun("layout.select", { stack: "panel-body", child: want });
            doRun("layout.show", { id: "panel" });
          } else {
            doRun("layout.hide", { id: "panel" });
          }
          return;
        }
      }
    }
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    const liveIds = new Set(sp.map((s) => s.id));
    const ms = bus.wave("machines", machines);
    const waiting = new Set(ms.filter((m) => m.layout !== "ready").map((m) => m.name ?? null));
    for (const id of Object.keys(this.panels)) {
      const slash = id.indexOf("/");
      const machine = slash < 0 ? null : id.slice(0, slash);
      if (!liveIds.has(id) && !waiting.has(machine)) delete this.panels[id];
    }
    if (!checking()) localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  render() {
    const bus = getBus().begin("neonglass-status", this.gate?.checkMode ? null : this.gate?.acx);
    const pal = getPalette(bus);
    const sp = bus.wave("spaces", spaces);
    const space = bus.wave("activeSpace", () => sp.find((s) => s.active) ?? null);
    const stats = getAgentStats(bus);

    const nodes = getLayoutNodes(bus);
    const panel = nodes.panel;
    const body = nodes.panelBody;
    const saved = shared("workspace.panels");
    const enabled = Array.isArray(saved) && saved.length > 0 ? saved : ["files", "changes"];
    this.syncPanel(bus, sp, space, panel, body, enabled);

    const mac = bus.wave("window", window)?.platform === "macos";
    const layoutName = shared("layout");
    const searchMod = this.searchMod;
    ensureKeysFresh(bus);
    if (this._kVer !== bus.keysVer || this._kLayout !== layoutName || this._kMac !== mac || this._kSearchMod !== searchMod) {
      const layoutSection = typeof layoutName === "string" && layoutName ? `layout:${layoutName}` : null;
      const searchFallback = searchMod === "better-search" ? (mac ? "⌃⌥P" : "Ctrl+Alt+P") : mac ? "⌘P" : "Ctrl+P";
      this._searchKey = getFormattedKey(bus, layoutSection, mac, `mod.open:${searchMod}`, searchFallback);
      this._paletteKey = getFormattedKey(bus, layoutSection, mac, "app.palette", mac ? "⌘⇧P" : "Ctrl+Shift+P");
      this._kVer = bus.keysVer;
      this._kLayout = layoutName;
      this._kMac = mac;
      this._kSearchMod = searchMod;
    }
    const searchKey = this._searchKey;
    const paletteKey = this._paletteKey;

    const hasFiles = enabled.includes("files");
    const hasChanges = enabled.includes("changes");
    const panelVisible = Boolean(panel && !panel.hidden);
    const filesOn = panelVisible && body?.active === "files";
    const changesOn = panelVisible && body?.active === "changes";
    const rawMachine = space?.machine ?? null;
    const spaceName = space?.name ?? "";
    const spaceBranch = space?.branch ?? "";

    if (
      this._fastOk &&
      this.gate &&
      this.gate.sig !== null &&
      this._palId === pal.id &&
      this._rawMachine === rawMachine &&
      this._spaceName === spaceName &&
      this._spaceBranch === spaceBranch &&
      this._total === stats.total &&
      this._working === stats.working &&
      this._blocked === stats.blocked &&
      this._hasFiles === hasFiles &&
      this._hasChanges === hasChanges &&
      this._filesOn === filesOn &&
      this._changesOn === changesOn &&
      this._fSearchMod === searchMod &&
      this._fSearch === searchKey &&
      this._fPalette === paletteKey
    ) {
      return this.gate.ent;
    }

    const hasMachine = Boolean(rawMachine);
    const machineName = !rawMachine ? "This computer" : rawMachine.toLowerCase() === "wsl" ? "WSL" : rawMachine;
    const sig = `${machineName}|${spaceName}|${spaceBranch}|${stats.total}|${stats.working}|${stats.blocked}|${hasFiles ? 1 : 0}|${hasChanges ? 1 : 0}|${filesOn ? 1 : 0}|${changesOn ? 1 : 0}|${searchMod}|${searchKey}|${paletteKey}|${pal.id}`;
    const saveFast = () => {
      this._palId = pal.id;
      this._rawMachine = rawMachine;
      this._spaceName = spaceName;
      this._spaceBranch = spaceBranch;
      this._total = stats.total;
      this._working = stats.working;
      this._blocked = stats.blocked;
      this._hasFiles = hasFiles;
      this._hasChanges = hasChanges;
      this._filesOn = filesOn;
      this._changesOn = changesOn;
      this._fSearchMod = searchMod;
      this._fSearch = searchKey;
      this._fPalette = paletteKey;
      this._fastOk = Boolean(this.gate && this.gate.sig !== null);
    };
    if (this.gate && this.gate.sig === sig) {
      saveFast();
      return this.gate.ent;
    }
    const snap = {
      pal,
      machineName,
      hasMachine,
      spaceName,
      spaceBranch,
      total: stats.total,
      working: stats.working,
      needs: stats.blocked,
      hasFiles,
      hasChanges,
      filesOn,
      changesOn,
      searchMod,
      searchKey,
      paletteKey,
    };
    STATE.set(this.sid, snap);
    const out = this.gate ? this.gate.render(sig) : buildStatus(snap);
    saveFast();
    return out;
  }
}
