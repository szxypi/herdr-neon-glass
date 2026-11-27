// Unified warm sidebar: each Space is a soft rounded card holding its live Agents,
// with a top All / Active segmented filter and zero idle noise.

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
  watchFolder,
  window,
  layout,
} from "herdr";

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

const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

function spaceCwds(sp, ps) {
  const spaceByTab = new Map();
  for (const s of sp) {
    for (const tb of s.tabs ?? []) spaceByTab.set(tb.id, s.id);
  }
  const cwds = new Map();
  for (const p of ps) {
    if (!p.cwd) continue;
    const sid = spaceByTab.get(p.tab);
    if (sid && !cwds.has(sid)) cwds.set(sid, p.cwd);
  }
  for (const s of sp) {
    if (!cwds.has(s.id)) cwds.set(s.id, s.folder || "");
  }
  return cwds;
}

const whereKey = (machine, cwd) => JSON.stringify([machine ?? null, cwd || ""]);

const FALLBACK = 60000;
const AT_ONCE = 6;
const GIT_TIMEOUT = 8000;
const MACHINES_EVERY = 120000;
const GIT_READ = ["--no-optional-locks", "-c", "core.fsmonitor=false"];

// Remote space ids carry a "machine/" prefix; local ids have none.
const machineOfId = (id) => {
  const i = id.indexOf("/");
  return i < 0 ? null : id.slice(0, i);
};

// Machines whose spaces are not listed yet (loading or offline). State saved for
// their spaces is kept until they are ready again.
function notReadyMachines() {
  const out = new Set();
  for (const m of machines()) if (m.layout !== "ready") out.add(m.name ?? null);
  return out;
}

async function both(a, b) {
  const done = await Promise.allSettled([a, b]);
  const failed = done.find((d) => d.status === "rejected");
  if (failed) throw failed.reason;
  return done.map((d) => d.value);
}

function buildChildMap(all) {
  const byParent = new Map();
  for (const k of all) {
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

const MARK = {
  ansi6: "#38f2ff",
  ansi3: "#ff9e5e",
  ansi4: "#72c4ff",
  ansi5: "#e294ff",
  ansi2: "#3ef5a8",
  ansi1: "#ff7a9f",
};

const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;
function spaceAvatar(name) {
  return EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?");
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

function tabTitle(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  const isPath = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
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

function progIcon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint
    ? svg(p.icon).size(size).flex_none().text_color(color)
    : image(p.icon).w(size).h(size).flex_none();
}

export default class SidebarWarm extends View {
  init(_props, cx) {
    this.git = {};
    this.checked = {};
    this.unsure = new Set();
    this.pending = new Set();
    this.busy = {};
    this.ready = {};
    this.at = {};
    this.watching = new Map();
    this.pressed = null;
    this.over = null;
    this.pressToken = 0;
    this.hoveredAgent = null;
    this.hoveredSpace = null;
    this.hoverOnly = false;
    this.scroll = ScrollHandle.new();
    this.spacesScroll = ScrollHandle.new();
    this.revealedSpace = null;
    this.revealedAt = -1;
    this.revealedSpacesMode = null;
    this.revealedSpacesAt = -1;
    this.machines = [];
    this.machinesKey = "";
    this.machinesBusy = false;
    this.machinesStale = false;
    this.foldedSpaces = new Set();
    this.foldedAgents = new Set();
    this.filter = shared("neonglass.filter") === "active" ? "active" : "all";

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

    if (checking()) return;
    this.refreshMachines(cx);
    this.tickGit(cx);
    cx.timer.every(MACHINES_EVERY, (cx) => this.refreshMachines(cx));
    cx.timer.every(5000, (cx) => this.tickGit(cx));
    cx.timer.every(30000, (cx) => {
      if (window()?.visible !== false && this.hoveredAgent) cx.notify();
    });
  }

  setFilter(next, cx) {
    this.filter = next;
    setShared("neonglass.filter", next);
    cx.notify();
  }

  toggleFoldSpace(id, cx) {
    if (!this.foldedSpaces.delete(id)) this.foldedSpaces.add(id);
    const live = new Set(spaces().map((s) => s.id));
    const waiting = notReadyMachines();
    for (const f of this.foldedSpaces) {
      if (!live.has(f) && !waiting.has(machineOfId(f))) this.foldedSpaces.delete(f);
    }
    localStorage.setItem("spaces.folded", JSON.stringify([...this.foldedSpaces]));
    cx.notify();
  }

  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) {
      if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    }
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  since(a) {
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

  due(now, sp, ps, cwds) {
    const at = {};
    const keys = new Set();
    const keyMachine = new Map();
    for (const s of sp) {
      const cwd = cwds.get(s.id) || "";
      const k = whereKey(s.machine ?? null, cwd);
      at[s.id] = k;
      if (cwd) {
        keys.add(k);
        keyMachine.set(k, s.machine ?? null);
      }
    }
    for (const k of Object.keys(this.git)) {
      if (!keys.has(k)) {
        delete this.git[k];
        delete this.checked[k];
        this.unsure.delete(k);
      }
    }
    const repos = new Set(Object.values(this.git).filter(Boolean).map((g) => g.repo));
    for (const [repo, pending] of this.watching) {
      if (!repos.has(JSON.stringify([null, repo]))) {
        this.watching.delete(repo);
        pending.cancel();
      }
    }
    const due = new Set();
    for (const k of keys) {
      if (!(k in this.git)) due.add(k);
    }
    for (const [id, k] of Object.entries(at)) {
      if (this.at[id] && this.at[id] !== k && keys.has(k)) due.add(k);
    }
    this.at = at;
    const spaceOf = new Map();
    for (const s of sp) {
      for (const tb of s.tabs ?? []) spaceOf.set(tb.id, s);
    }
    const busy = {};
    for (const p of ps) {
      const s = spaceOf.get(p.tab);
      if (!p.terminal || !s) continue;
      busy[p.pane] = p.status === "working" || !(p.program?.shell || p.program?.agent);
      if (this.busy[p.pane] && !busy[p.pane]) {
        for (const k of this.sameRepo(at[s.id], keys)) due.add(k);
      }
    }
    this.busy = busy;
    for (const m of machines()) {
      const ready = m.layout === "ready";
      if (ready && this.ready[m.name] === false) {
        for (const k of keys) {
          if (keyMachine.get(k) === m.name) due.add(k);
        }
      }
      this.ready[m.name] = ready;
    }
    if (window()?.active) {
      for (const k of keys) {
        if ((this.git[k] || this.unsure.has(k)) && now - (this.checked[k] ?? 0) > FALLBACK) due.add(k);
      }
    }
    return due;
  }

  sameRepo(key, keys) {
    const repo = this.git[key]?.repo;
    if (!repo) return keys.has(key) ? [key] : [];
    const out = [];
    if (keys.has(key)) out.push(key);
    for (const k of keys) {
      if (k !== key && this.git[k]?.repo === repo) out.push(k);
    }
    return out;
  }

  refreshMachines(cx) {
    if (window()?.visible === false) {
      this.machinesStale = true;
      return;
    }
    if (this.machinesBusy) return;
    this.machinesBusy = true;
    this.machinesStale = false;
    cx.spawn(async (cx) => {
      let changed = false;
      try {
        const r = await hc(["machine", "ls", "--json"]);
        if (r.code === 0) {
          const next = (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary);
          const key = next.map((m) => m.name ?? "").sort().join("\0");
          if (key !== this.machinesKey) {
            this.machinesKey = key;
            this.machines = next;
            changed = true;
          }
        }
      } catch {} finally {
        this.machinesBusy = false;
      }
      if (changed) cx.notify();
    });
  }

  refreshGit(keys, cx) {
    for (const k of keys) this.pending.add(k);
    if (this.refreshing) return;
    this.refreshing = true;
    cx.spawn(async (cx) => {
      let changed = false;
      try {
        while (this.pending.size) {
          const batch = [...this.pending];
          this.pending.clear();
          let next = 0;
          await Promise.all(
            Array.from({ length: Math.min(AT_ONCE, batch.length) }, async () => {
              while (next < batch.length) {
                if (await this.checkGit(batch[next++], cx)) changed = true;
              }
            }),
          );
        }
      } finally {
        this.refreshing = false;
      }
      if (changed) cx.notify();
    });
  }

  async checkGit(key, cx) {
    const [on, cwd] = JSON.parse(key);
    this.checked[key] = Date.now();
    this.unsure.delete(key);
    const prev = this.git[key];
    const sameInfo = (a, b) =>
      a === b ||
      (Boolean(a) && Boolean(b) && a.branch === b.branch && a.ahead === b.ahead && a.behind === b.behind && a.repo === b.repo);
    const opts = { cwd, on, timeout: GIT_TIMEOUT };
    const readHead = () =>
      both(
        exec("git", [...GIT_READ, "symbolic-ref", "-q", "HEAD"], opts),
        exec("git", [...GIT_READ, "rev-list", "--left-right", "--count", "HEAD...@{upstream}"], opts),
      );
    try {
      // A folder already known as a repo skips the repo lookup. `symbolic-ref -q`
      // exits 1 on a detached HEAD; any higher code means the lookup must run again.
      let repo = prev?.repo ? JSON.parse(prev.repo)[1] : null;
      let branch = null;
      let counts = null;
      if (repo) {
        [branch, counts] = await readHead();
        if (branch.code > 1) repo = null;
      }
      if (!repo) {
        const common = await exec("git", [...GIT_READ, "rev-parse", "--path-format=absolute", "--git-common-dir"], opts);
        if (common.code !== 0) {
          if (!/not a git repository/i.test(common.stderr)) {
            this.unsure.add(key);
            this.git[key] ??= null;
          } else {
            this.git[key] = null;
          }
          return !sameInfo(prev, this.git[key]);
        }
        repo = common.stdout.replace(/\r?\n$/, "");
        [branch, counts] = await readHead();
      }
      const [ahead, behind] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0];
      const next = {
        branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs\/heads\//, "") : "(detached)",
        ahead: Number.isFinite(ahead) ? ahead : 0,
        behind: Number.isFinite(behind) ? behind : 0,
        repo: JSON.stringify([on, repo]),
      };
      this.git[key] = next;
      if (!on) this.watch(repo, cx);
      return !sameInfo(prev, next);
    } catch {
      this.git[key] ??= null;
      this.unsure.add(key);
      return !sameInfo(prev, this.git[key]);
    }
  }

  watch(repo, cx) {
    if (this.watching.has(repo)) return;
    const pending = watchFolder(repo);
    this.watching.set(repo, pending);
    cx.spawn(async (cx) => {
      let current = pending;
      try {
        for (;;) {
          await current;
          if (this.watching.get(repo) !== current) return;
          const mine = JSON.stringify([null, repo]);
          const keys = Object.keys(this.git).filter((k) => this.git[k]?.repo === mine);
          if (!keys.length) break;
          this.refreshGit(keys, cx);
          current = watchFolder(repo);
          this.watching.set(repo, current);
        }
      } catch {}
      if (this.watching.get(repo) === current) this.watching.delete(repo);
    });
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
      for (const n of nested) out.push(n);
    }
    return out;
  }

  statusMark(t, status, compact = false) {
    if (status === "working") {
      return svg("mods/workspace-chrome/spinner.svg").size(11.5).flex_none().text_color(t.working).spin(900);
    }
    if (status === "blocked") {
      if (compact) {
        return div()
          .size(14)
          .flex_none()
          .rounded(4)
          .bg(withAlpha(t.blocked, "28"))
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
        .bg(withAlpha(t.blocked, "28"))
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
    // Idle stays silent: no hollow rings cluttering the list.
    return null;
  }

  subRow(t, s, shown) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = progIcon(k.program, 14, t.muted);
    const on = k.address === shown;
    const mark = this.statusMark(t, st, true);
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
      .on_click(() => (this.listed.has(k.address) ? run("pane.focus", { terminal: k.address }) : run("terminal.peek", { terminal: k.address })))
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

  gitChip(g, name, t) {
    if (!g) return null;
    const raw = g.branch ?? "detached";
    const fullName = name.toLowerCase();
    const emoji = EMOJI.exec(name)?.[0];
    const cleanName = emoji ? name.slice(emoji.length).trim().toLowerCase() : fullName;
    const same = (a) => {
      const s = a.toLowerCase();
      return s === fullName || s === cleanName;
    };
    const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw;
    if (!branch && !g.ahead && !g.behind) return null;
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
      .when(g.ahead > 0, (el) => el.child(div().flex_none().font_medium().text_color(t.ansi2).child(`↑${g.ahead}`)))
      .when(g.behind > 0, (el) => el.child(div().flex_none().font_medium().text_color(t.ansi1).child(`↓${g.behind}`)));
  }

  spaceMenu(w) {
    openOverlay({ mod: "menu", kind: "popup", width: 200, height: 260, props: { tab: "space", target: { id: w.id } } });
  }

  render(cx) {
    const hoverOnly = this.hoverOnly;
    this.hoverOnly = false;
    const t = theme();
    const collapsed = narrow();
    const sp = spaces();
    const ps = panes();
    const allTerminals = terminals();
    const shownAgent = focused()?.agent;
    const now = Date.now();
    const cwds = spaceCwds(sp, ps);

    if (!checking()) {
      if (this.machinesStale && window()?.visible !== false) this.refreshMachines(cx);
      if (!hoverOnly) this.syncGit(now, sp, ps, cwds, cx);
    }

    this.filter = shared("neonglass.filter") === "active" ? "active" : "all";

    const palette = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
    const ids = new Set(sp.map((p) => p.id));
    const savedColors = shared("space.colors") ?? {};
    const kept = {};
    const colorCounts = new Map(palette.map((c) => [c, 0]));
    const waiting = notReadyMachines();
    let savedLen = 0;
    for (const [id, col] of Object.entries(savedColors)) {
      savedLen++;
      if (ids.has(id) || waiting.has(machineOfId(id))) {
        kept[id] = col;
        if (colorCounts.has(col)) colorCounts.set(col, colorCounts.get(col) + 1);
      }
    }
    let colorChanged = Object.keys(kept).length !== savedLen;
    for (const p of sp) {
      if (kept[p.id] || p.name === "~") continue;
      let best = palette[0];
      let bestCount = colorCounts.get(best);
      for (let idx = 1; idx < palette.length; idx++) {
        const c = palette[idx];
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
    if (colorChanged) setShared("space.colors", kept);

    let list = agents();
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    this.track(list, now);

    const childMap = collapsed ? null : buildChildMap(allTerminals);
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

    const nested = new Set();
    if (!collapsed) {
      for (const a of list) {
        for (const s of getSubs(a.address)) nested.add(s.t.address);
      }
    }
    list = list.filter((a) => a.pinned || !nested.has(a.address));

    const tabCounts = new Map();
    for (const a of list) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);
    const leads = leadPanes(ps);
    const tabMap = new Map();
    for (const s of sp) {
      for (const tb of s.tabs ?? []) tabMap.set(tb.id, tb);
    }

    const labelOf = (a) => {
      const tab = tabMap.get(a.tab);
      const many = tabCounts.get(a.tab) > 1;
      const raw = tab
        ? tabTitle(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab))
        : a.title || a.program?.name || "";
      if (/^\d+$/.test(raw)) return a.program?.name || raw;
      return raw;
    };

    const remoteMachines = [...new Set([...sp.map((w) => w.machine).filter(Boolean), ...this.machines.map((m) => m.name)])].sort();
    const localHasSpaces = sp.some((w) => !w.machine);
    const singleMachine = !localHasSpaces && remoteMachines.length === 1 ? remoteMachines[0] : null;
    const selectedServer = typeof shared("neonglass.machine") === "string" ? shared("neonglass.machine") : null;
    // A saved server that no longer exists shows every space instead of an empty list.
    const knownServer =
      selectedServer === "__local__" ||
      remoteMachines.includes(selectedServer) ||
      machines().some((m) => m.name === selectedServer);
    const filterByServer = Boolean(selectedServer && selectedServer !== "all" && knownServer);
    const visibleSp = filterByServer
      ? sp.filter((w) => (selectedServer === "__local__" ? !w.machine : w.machine === selectedServer))
      : sp;
    const visibleSpaceIds = new Set(visibleSp.map((w) => w.id));
    const visibleList = filterByServer ? list.filter((a) => visibleSpaceIds.has(a.space)) : list;

    const pinned = visibleList.filter((a) => a.pinned);
    const unpinned = visibleList.filter((a) => !a.pinned);
    const agentsBySpace = new Map();
    for (const a of unpinned) {
      let bucket = agentsBySpace.get(a.space);
      if (!bucket) {
        bucket = [];
        agentsBySpace.set(a.space, bucket);
      }
      bucket.push(a);
    }

    const cardBg = withAlpha(t.raised, "55");
    const cardHoverBg = withAlpha(t.raised, "b0");
    const cardBorder = withAlpha(t.border, "94");
    const activeRowBg = withAlpha(t.selected, "80");
    const activeCardBg = withAlpha(t.selected, "4c");
    const activeCardBorder = withAlpha(t.input, "d8");
    const pillBg = withAlpha(t.raised, "80");
    const segTrackBg = withAlpha(t.chrome, "60");
    const segTrackBorder = withAlpha(t.border, "aa");

    if (collapsed) {
      setAgentOrder([...pinned, ...unpinned].map((a) => a.address));
      const railSp = visibleSp.length > 0 ? visibleSp : sp;
      return v_flex()
        .size_full()
        .min_h(0)
        .py(6)
        .gap(4)
        .items_center()
        .overflow_y_scrollbar()
        .mode("scrolling")
        .children(
          railSp.map((w) => {
            const cName = kept[w.id] ?? "ansi6";
            const fill = cName.startsWith("#") ? cName : (MARK[cName] ?? t[cName]);
            const st = w.status;
            return h_flex()
              .id(`rail-${w.id}`)
              .relative()
              .size(30)
              .flex_none()
              .rounded(8)
              .items_center()
              .justify_center()
              .cursor_pointer()
              .tooltip(w.name)
              .when(w.active, (el) => el.bg(t.selected).border_1().border_color(t.input))
              .when(!w.active, (el) => el.hover((s) => s.bg(t.hover)))
              .on_click(() => run("space.select", { id: w.id }))
              .child(
                div()
                  .text_size(11.5)
                  .font_bold()
                  .text_color(w.active ? fill : withAlpha(fill, "cc"))
                  .child(spaceAvatar(w.name)),
              )
              .when(st === "blocked" || st === "done" || st === "working", (el) =>
                el.child(div().absolute().right(3).top(3).size(5.5).rounded(3).bg(t[st])),
              );
          }),
        );
    }

    const newSpaceTarget = filterByServer
      ? (selectedServer === "__local__" ? "" : selectedServer)
      : singleMachine;
    const formatServerName = (m) => (!m ? "This computer" : m.toLowerCase() === "wsl" ? "WSL" : m);
    const newSpaceTip =
      newSpaceTarget !== null && newSpaceTarget !== undefined
        ? `New space on ${formatServerName(newSpaceTarget)} (Ctrl+Shift+N)`
        : "New space (Ctrl+Shift+N)";
    const newSpaceArgs = newSpaceTarget !== null && newSpaceTarget !== undefined ? { machine: newSpaceTarget } : {};
    const activeVisibleAgentCount = visibleList.filter((a) => a.status !== "idle").length;
    const viewMode = shared("neonglass.view") === "spaces" ? "spaces" : "agents";
    const spById = new Map(sp.map((s) => [s.id, s]));
    const spIndexById = new Map(sp.map((s, idx) => [s.id, idx]));

    const clearDrag = (cx) => {
      if (this.pressed === null && this.over === null) return;
      const token = this.pressToken;
      cx.spawn(async (cx) => {
        await cx.sleep(1);
        if (this.pressToken === token && (this.pressed !== null || this.over !== null)) {
          this.pressed = null;
          this.over = null;
          cx.notify();
        }
      });
    };

    const setHoveredSpace = (id, on, cx) => {
      const next = on ? id : this.hoveredSpace === id ? null : this.hoveredSpace;
      if (next !== this.hoveredSpace) {
        this.hoveredSpace = next;
        this.hoverOnly = true;
        cx.notify();
      }
    };

    const setHoveredAgent = (addr, on, cx) => {
      const next = on ? addr : this.hoveredAgent === addr ? null : this.hoveredAgent;
      if (next !== this.hoveredAgent) {
        this.hoveredAgent = next;
        this.hoverOnly = true;
        cx.notify();
      }
    };

    // Pure Space list view (when bottom "Space" button is selected)
    if (viewMode === "spaces") {
      setAgentOrder([...pinned, ...unpinned].map((a) => a.address));
      const allBySpace = new Map();
      for (const a of visibleList) {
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
      const spaceItems = visibleSp.map((w, i) => {
        const mine = allBySpace.get(w.id) ?? [];
        const topStatus = mine.reduce((m, a) => ((RANK[a.status] ?? 0) > (RANK[m] ?? 0) ? a.status : m), null);
        const mark = this.statusMark(t, topStatus, true);
        const g = this.git[whereKey(w.machine ?? null, cwds.get(w.id))] ?? null;
        const gitBadge = this.gitChip(g, w.name, t);
        const cName = kept[w.id] ?? "ansi6";
        const fill = cName.startsWith("#") ? cName : (MARK[cName] ?? t[cName]);
        const isHovered = this.hoveredSpace === w.id;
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
          .when(w.active, (el) => el.bg(activeRowBg).border_1().border_color(t.input))
          .when(!w.active, (el) =>
            el
              .bg(cardBg)
              .border_1()
              .border_color(cardBorder)
              .hover((s) => s.bg(cardHoverBg).border_color(t.input)),
          )
          .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
          .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) =>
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
          .on_hover((on, cx) => setHoveredSpace(w.id, on, cx))
          .on_mouse_down("left", () => {
            this.pressed = w.id;
            this.over = w.id;
            this.pressToken++;
          })
          .on_mouse_move((e, cx) => {
            if (this.pressed === null) return;
            if (e.pressed_button !== "left") {
              this.pressed = null;
              this.over = null;
              this.pressToken++;
              cx.notify();
              return;
            }
            const source = spById.get(this.pressed);
            const over = source && (source.machine ?? null) === (w.machine ?? null) ? w.id : null;
            if (this.over !== over) {
              this.over = over;
              cx.notify();
            }
          })
          .on_mouse_up("left", (_e, cx) => {
            if (this.pressed === null) return;
            const from = this.pressed;
            const over = this.over;
            this.pressed = null;
            this.over = null;
            this.pressToken++;
            if (over === w.id && from !== w.id) {
              const idx = spIndexById.get(w.id);
              if (idx !== undefined) run("space.move", { id: from, index: idx + 1 });
            } else if (from === w.id) {
              run("space.select", { id: w.id });
            }
            cx.notify();
          })
          .on_mouse_down("right", (_e, cx) => {
            cx.stop_propagation();
            this.spaceMenu(w);
          })
          .child(
            h_flex()
              .size(22)
              .flex_none()
              .rounded(6)
              .bg(withAlpha(fill, w.active ? "3c" : "28"))
              .border_1()
              .border_color(withAlpha(fill, w.active ? "99" : "66"))
              .items_center()
              .justify_center()
              .text_size(12)
              .font_bold()
              .text_color(fill)
              .child(spaceAvatar(w.name)),
          )
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(14)
              .font_semibold()
              .text_color(t.foreground)
              .child(w.name),
          )
          .when(Boolean(gitBadge) && !isHovered, (el) => el.child(gitBadge))
          .when(isHovered, (el) =>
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
                  run("tab.new", { space: w.id });
                })
                .child(svg("mods/workspace-chrome/plus.svg").size(13)),
            ),
          )
          .when(Boolean(mark), (el) => el.child(mark));
      });

      return v_flex()
        .size_full()
        .min_h(0)
        .on_window_mouse_up("left", (_e, cx) => clearDrag(cx))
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
                .when(visibleSp.length > 0, (el) =>
                  el.child(div().px(5).py(0.5).rounded(4).bg(pillBg).text_size(12).text_color(t.muted).child(String(visibleSp.length))),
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
                .bg(pillBg)
                .border_1()
                .border_color(withAlpha(t.border, "b8"))
                .text_color(t.foreground)
                .cursor_pointer()
                .tooltip(newSpaceTip)
                .hover((s) => s.bg(t.raised).border_color(t.input).text_color(t.foreground))
                .on_click(() => run("space.new", newSpaceArgs))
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
              .child(
                div()
                  .text_size(14)
                  .font_medium()
                  .text_color(t.muted)
                  .child(filterByServer ? `${formatServerName(newSpaceTarget)} 暂无 Space` : "No spaces yet"),
              )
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
                  .on_click(() => run("space.new", newSpaceArgs))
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
              .track_scroll(this.spacesScroll)
              .children(spaceItems),
          ),
        );
    }

    // Agent row inside a project card (compact, zero idle noise)
    const renderAgentRow = (a, showSpacePrefix = false) => {
      const subs = getSubs(a.address);
      const isHovered = this.hoveredAgent === a.address;
      const isActive = a.status !== "idle";
      const isFocused = Boolean(a.focused);
      const pic = progIcon(a.program, 15, isFocused ? t.foreground : t.muted);
      const mark = this.statusMark(t, a.status, false);
      const when = this.since(a);
      const isPinned = a.pinned;
      const name = labelOf(a);

      const mainRow = h_flex()
        .id(`ag-${a.address}`)
        .h(30)
        .px(6)
        .gap(7)
        .flex_none()
        .rounded(6)
        .items_center()
        .cursor_pointer()
        .when(isFocused, (el) => el.bg(t.selected).border_1().border_color(t.input))
        .when(!isFocused, (el) => el.border_1().border_color("#00000000").hover((s) => s.bg(t.hover)))
        .on_hover((on, cx) => setHoveredAgent(a.address, on, cx))
        .on_click(() => run("pane.focus", { pane: a.pane }))
        .when(Boolean(pic), (el) =>
          el.child(
            div()
              .id(`af-${a.address}`)
              .flex_none()
              .when(subs.length > 0, (el) =>
                el.on_click((_e, cx) => {
                  cx.stop_propagation();
                  this.foldedAgents.has(a.address) ? this.foldedAgents.delete(a.address) : this.foldedAgents.add(a.address);
                  cx.notify();
                }),
              )
              .child(pic),
          ),
        )
        .child(
          h_flex()
            .flex_1()
            .min_w(0)
            .gap(4)
            .items_center()
            .when(showSpacePrefix && Boolean(a.space_name), (el) =>
              el.child(div().flex_none().max_w(100).truncate().text_size(12.5).text_color(t.dim).child(a.space_name)),
            )
            .child(
              div()
                .flex_1()
                .min_w(0)
                .truncate()
                .text_size(14)
                .when(isFocused, (el) => el.font_medium())
                .text_color(isFocused || isActive ? t.foreground : t.muted)
                .child(name),
            ),
        )
        .when(subs.length > 0, (el) =>
          el.child(
            div()
              .id(`subfold-${a.address}`)
              .px(3)
              .rounded(4)
              .text_size(11.5)
              .text_color(t.dim)
              .hover((s) => s.bg(t.raised).text_color(t.foreground))
              .on_click((_e, cx) => {
                cx.stop_propagation();
                this.foldedAgents.has(a.address) ? this.foldedAgents.delete(a.address) : this.foldedAgents.add(a.address);
                cx.notify();
              })
              .child(this.foldedAgents.has(a.address) ? `+${subs.length}` : "▾"),
          ),
        )
        .when(isHovered, (el) =>
          el.child(
            div()
              .id(`pin-${a.address}`)
              .p(2)
              .rounded(4)
              .text_color(t.dim)
              .tooltip(isPinned ? "Unpin" : "Pin")
              .hover((s) => s.bg(t.raised).text_color(t.foreground))
              .on_click((_e, cx) => {
                cx.stop_propagation();
                run("terminal.pin", { terminal: a.address, pinned: !isPinned });
                this.hoveredAgent = null;
                cx.notify();
              })
              .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(13)),
          ),
        )
        .when(isHovered && Boolean(when), (el) =>
          el.child(div().flex_none().text_size(12).text_color(t.dim).child(duration(now - when))),
        )
        .when(Boolean(mark), (el) => el.child(mark));

      if (this.foldedAgents.has(a.address) || subs.length === 0) return [mainRow];
      return [mainRow, ...subs.map((s) => this.subRow(t, s, shownAgent))];
    };

    const visiblePinned = this.filter === "active" ? pinned.filter((a) => a.status !== "idle") : pinned;
    const navOrder = [...visiblePinned.map((a) => a.address)];
    const cards = [];

    if (visiblePinned.length > 0) {
      cards.push(
        v_flex()
          .id("card-pinned")
          .p(4)
          .gap(2)
          .flex_none()
          .rounded(10)
          .bg(cardBg)
          .border_1()
          .border_color(cardBorder)
          .child(
            h_flex()
              .h(26)
              .px(6)
              .gap(6)
              .items_center()
              .child(svg("mods/workspace-chrome/pin.svg").size(12).text_color(t.accent))
              .child(div().text_size(14).font_semibold().text_color(t.muted).child("Pinned")),
          )
          .children(visiblePinned.flatMap((a) => renderAgentRow(a, true))),
      );
    }

    const fromIndex = this.pressed === null ? -1 : visibleSp.findIndex((s) => s.id === this.pressed);
    const indentColor = withAlpha(t.border, "c4");
    let activeCardIdx = -1;
    let activeSpaceId = null;

    for (let i = 0; i < visibleSp.length; i++) {
      const w = visibleSp[i];
      const mine = agentsBySpace.get(w.id) ?? [];
      const shownMine = this.filter === "active" ? mine.filter((a) => a.status !== "idle") : mine;

      if (this.filter === "active" && shownMine.length === 0) continue;

      for (const a of shownMine) navOrder.push(a.address);

      const folded = this.filter === "all" && this.foldedSpaces.has(w.id);
      const isHoverCard = this.hoveredSpace === w.id;
      const g = this.git[whereKey(w.machine ?? null, cwds.get(w.id))] ?? null;
      const cName = kept[w.id] ?? "ansi6";
      const fill = cName.startsWith("#") ? cName : (MARK[cName] ?? t[cName]);
      const topStatus = mine.reduce((m, a) => ((RANK[a.status] ?? 0) > (RANK[m] ?? 0) ? a.status : m), null);
      const hasUrgent = topStatus === "blocked" || topStatus === "working" || topStatus === "done";
      const gitBadge = this.gitChip(g, w.name, t);

      if (w.active) {
        activeCardIdx = cards.length;
        activeSpaceId = w.id;
      }

      const headerRow = h_flex()
        .id(`sp-head-${w.id}`)
        .h(32)
        .px(6)
        .gap(7)
        .flex_none()
        .rounded(7)
        .items_center()
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_hover((on, cx) => setHoveredSpace(w.id, on, cx))
        .on_mouse_down("left", () => {
          this.pressed = w.id;
          this.over = w.id;
          this.pressToken++;
        })
        .on_mouse_down("right", (_e, cx) => {
          cx.stop_propagation();
          this.spaceMenu(w);
        })
        .child(
          h_flex()
            .id(`sp-fold-${w.id}`)
            .size(20)
            .flex_none()
            .rounded(6)
            .bg(withAlpha(fill, w.active ? "3c" : "28"))
            .border_1()
            .border_color(withAlpha(fill, w.active ? "99" : "66"))
            .items_center()
            .justify_center()
            .text_size(11.5)
            .font_bold()
            .text_color(fill)
            .tooltip(mine.length > 0 ? (folded ? "Expand agents" : "Collapse agents") : w.name)
            .on_mouse_down("left", (_e, cx) => {
              if (mine.length > 0 && this.filter === "all") cx.stop_propagation();
            })
            .on_click((_e, cx) => {
              if (mine.length > 0 && this.filter === "all") {
                cx.stop_propagation();
                this.toggleFoldSpace(w.id, cx);
              }
            })
            .child(folded ? "▸" : spaceAvatar(w.name)),
        )
        .child(
          div()
            .flex_1()
            .min_w(0)
            .truncate()
            .text_size(14)
            .font_semibold()
            .text_color(t.foreground)
            .child(w.name),
        )
        .when(Boolean(gitBadge) && !isHoverCard, (el) => el.child(gitBadge))
        .when(isHoverCard, (el) =>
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
                run("tab.new", { space: w.id });
              })
              .child(svg("mods/workspace-chrome/plus.svg").size(13)),
          ),
        )
        .when(folded && mine.length > 0, (el) =>
          el.child(
            div()
              .px(5)
              .py(0.5)
              .rounded(4)
              .when(hasUrgent, (e) => e.bg(withAlpha(t[topStatus], "26")).text_color(t[topStatus]))
              .when(!hasUrgent, (e) => e.bg(t.hover).text_color(t.muted))
              .text_size(12)
              .font_medium()
              .child(String(mine.length)),
          ),
        );

      cards.push(
        v_flex()
          .relative()
          .id(`card-${w.id}`)
          .p(5)
          .gap(3)
          .flex_none()
          .rounded(10)
          .when(w.active, (el) => el.bg(activeCardBg).border_1().border_color(activeCardBorder))
          .when(!w.active, (el) =>
            el
              .bg(cardBg)
              .border_1()
              .border_color(cardBorder)
              .hover((s) => s.bg(cardHoverBg).border_color(t.input)),
          )
          .when(this.pressed === w.id && this.over !== w.id, (el) => el.opacity(0.5))
          .when(this.pressed !== null && this.over === w.id && this.pressed !== w.id, (el) =>
            el.child(
              div()
                .absolute()
                .left(4)
                .right(4)
                .h(2)
                .rounded(1)
                .bg(t.accent)
                .when(fromIndex < i, (line) => line.bottom(0))
                .when(fromIndex > i, (line) => line.top(0)),
            ),
          )
          .on_mouse_move((e, cx) => {
            if (this.pressed === null) return;
            if (e.pressed_button !== "left") {
              this.pressed = null;
              this.over = null;
              this.pressToken++;
              cx.notify();
              return;
            }
            const source = spById.get(this.pressed);
            const over = source && (source.machine ?? null) === (w.machine ?? null) ? w.id : null;
            if (this.over !== over) {
              this.over = over;
              cx.notify();
            }
          })
          .on_mouse_up("left", (_e, cx) => {
            if (this.pressed === null) return;
            const from = this.pressed;
            const over = this.over;
            this.pressed = null;
            this.over = null;
            this.pressToken++;
            if (over === w.id && from !== w.id) {
              const idx = spIndexById.get(w.id);
              if (idx !== undefined) run("space.move", { id: from, index: idx + 1 });
            } else if (from === w.id) {
              run("space.select", { id: w.id });
            }
            cx.notify();
          })
          .child(headerRow)
          .when(!folded && shownMine.length > 0, (el) =>
            el.child(
              v_flex()
                .ml(15)
                .pl(8)
                .mt(1)
                .pb(2)
                .gap(2)
                .border_l(1)
                .border_color(indentColor)
                .children(shownMine.flatMap((a) => renderAgentRow(a, false))),
            ),
          ),
      );
    }

    setAgentOrder(navOrder);

    if (activeSpaceId !== this.revealedSpace || activeCardIdx !== this.revealedAt) {
      this.revealedSpace = activeSpaceId;
      this.revealedAt = activeCardIdx;
      if (activeCardIdx >= 0) this.scroll.scroll_to_item(activeCardIdx);
    }

    const segBtn = (id, text, count, active, activeTone = null) =>
      h_flex()
        .id(`seg-${id}`)
        .flex_1()
        .h(26)
        .px(8)
        .gap(5)
        .rounded(6)
        .items_center()
        .justify_center()
        .cursor_pointer()
        .text_size(14)
        .when(active, (el) =>
          el
            .bg(t.selected)
            .border_1()
            .border_color(t.input)
            .font_medium()
            .text_color(t.foreground),
        )
        .when(!active, (el) => el.border_1().border_color("#00000000").text_color(t.muted).hover((s) => s.text_color(t.foreground)))
        .on_click((_e, cx) => this.setFilter(id, cx))
        .child(text)
        .when(count > 0, (el) =>
          el.child(
            div()
              .text_size(12)
              .font_medium()
              .text_color(activeTone ?? (active ? t.foreground : t.muted))
              .child(String(count)),
          ),
        );

    return v_flex()
      .size_full()
      .min_h(0)
      .on_window_mouse_up("left", (_e, cx) => clearDrag(cx))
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
              .bg(segTrackBg)
              .border_1()
              .border_color(segTrackBorder)
              .items_center()
              .child(segBtn("all", "All", visibleList.length, this.filter === "all"))
              .child(segBtn("active", "Active", activeVisibleAgentCount, this.filter === "active", activeVisibleAgentCount > 0 ? t.working : null)),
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
              .bg(pillBg)
              .border_1()
              .border_color(withAlpha(t.border, "b8"))
              .text_color(t.foreground)
              .cursor_pointer()
              .tooltip(newSpaceTip)
              .hover((s) => s.bg(t.raised).border_color(t.input).text_color(t.foreground))
              .on_click(() => run("space.new", newSpaceArgs))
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
            .child(
              div()
                .text_size(14)
                .font_medium()
                .text_color(t.muted)
                .child(
                  this.filter === "active"
                    ? "All caught up"
                    : filterByServer
                      ? `${formatServerName(newSpaceTarget)} 暂无 Space`
                      : "No spaces yet",
                ),
            )
            .when(this.filter === "active", (e) =>
              e.child(div().text_size(13).text_color(t.dim).child("No agents are working or waiting right now.")),
            )
            .when(this.filter !== "active", (e) =>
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
                  .on_click(() => run("space.new", newSpaceArgs))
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
            .track_scroll(this.scroll)
            .children(cards),
        ),
      );
  }
}
