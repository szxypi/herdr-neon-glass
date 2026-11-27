import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, agents, machines, theme, run, window, keys, layout, shared, readTextFile, appHome, checking } from "herdr";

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

function formatKey(allKeys, layoutSection, mac, action, fallback) {
  const mod = {
    cmd: mac ? "⌘" : "Ctrl+",
    ctrl: mac ? "⌃" : "Ctrl+",
    shift: mac ? "⇧" : "Shift+",
    alt: mac ? "⌥" : "Alt+",
    option: mac ? "⌥" : "Alt+",
  };
  const b =
    (layoutSection && allKeys.find((k) => k.section === layoutSection && k.action === action)) ||
    allKeys.find((k) => k.section === "global" && k.action === action);
  if (!b?.keys) return fallback;
  const parts = b.keys.endsWith("--") ? [...b.keys.slice(0, -2).split("-"), "-"] : b.keys.split("-");
  return parts.map((p) => mod[p.toLowerCase()] ?? p.toUpperCase()).join("");
}

export default class StatusWarm extends View {
  init(_props, cx) {
    try { this.panels = JSON.parse(localStorage.getItem("panels") ?? "{}"); } catch { this.panels = {}; }
    if (!this.panels || typeof this.panels !== "object" || Array.isArray(this.panels)) this.panels = {};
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
  }

  syncPanel(sp, space, panel, body, enabled) {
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
            run("layout.select", { stack: "panel-body", child: want });
            run("layout.show", { id: "panel" });
          } else {
            run("layout.hide", { id: "panel" });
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
    // Spaces of a machine that is still loading or offline are not listed: keep their choice.
    const liveIds = new Set(sp.map((s) => s.id));
    const waiting = new Set(machines().filter((m) => m.layout !== "ready").map((m) => m.name ?? null));
    for (const id of Object.keys(this.panels)) {
      const slash = id.indexOf("/");
      const machine = slash < 0 ? null : id.slice(0, slash);
      if (!liveIds.has(id) && !waiting.has(machine)) delete this.panels[id];
    }
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  render() {
    const t = theme();
    const sp = spaces();
    const space = sp.find((s) => s.active);
    const list = agents();
    let working = 0;
    let needs = 0;
    for (const a of list) {
      if (a.status === "working") working++;
      else if (a.status === "blocked") needs++;
    }

    const mac = window()?.platform === "macos";
    const allKeys = keys();
    const layoutName = shared("layout");
    const layoutSection = typeof layoutName === "string" && layoutName ? `layout:${layoutName}` : null;

    const pillBorder = withAlpha(t.border, "aa");
    const sepColor = withAlpha(t.border, "b2");
    const kbdBg = withAlpha(t.raised, "8c");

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
            .bg(kbdBg)
            .border_1()
            .border_color(pillBorder)
            .text_size(10.5)
            .font_medium()
            .text_color(t.foreground)
            .child(keyText),
        )
        .child(desc);

    const vsep = () => div().w(1).h(12).flex_none().bg(sepColor);

    const root = layout();
    const panel = find(root, "panel");
    const body = find(root, "panel-body");
    const saved = shared("workspace.panels");
    const enabled = Array.isArray(saved) && saved.length > 0 ? saved : ["files", "changes"];
    this.syncPanel(sp, space, panel, body, enabled);

    const panelButton = (id, title, iconPath) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex()
        .id(`panel-${id}`)
        .h(26)
        .px(8)
        .gap(5)
        .flex_none()
        .items_center()
        .rounded(6)
        .cursor_pointer()
        .text_size(12)
        .when(on, (el) => el.bg(t.selected).border_1().border_color(t.input).font_medium().text_color(t.foreground))
        .when(!on, (el) => el.border_1().border_color("#00000000").text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
        .on_click(() => {
          if (on) run("layout.hide", { id: "panel" });
          else {
            run("layout.select", { stack: "panel-body", child: id });
            run("layout.show", { id: "panel" });
          }
        })
        .child(svg(iconPath).size(13).flex_none())
        .child(title);
    };

    const hasPanels = enabled.includes("files") || enabled.includes("changes");

    return h_flex()
      .size_full()
      .min_w(0)
      .bg(withAlpha(t.raised, "2a"))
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
              .child(svg(`mods/workspace-chrome/${space?.machine ? "server" : "monitor"}.svg`).size(12.5).flex_none().text_color(t.muted))
              .child(
                div()
                  .font_medium()
                  .text_color(t.foreground)
                  .child(!space?.machine ? "This computer" : space.machine.toLowerCase() === "wsl" ? "WSL" : space.machine),
              ),
          )
          .when(Boolean(space?.name), (el) =>
            el
              .child(vsep())
              .child(div().flex_initial().min_w(0).max_w(160).truncate().text_color(t.muted).child(space.name)),
          )
          .when(Boolean(space?.branch), (el) =>
            el
              .child(vsep())
              .child(
                h_flex()
                  .flex_initial()
                  .min_w(0)
                  .gap(5)
                  .items_center()
                  .tooltip(space.branch)
                  .child(svg("mods/workspace-chrome/branch.svg").size(12).flex_none().text_color(t.muted))
                  .child(div().min_w(0).max_w(180).truncate().text_color(t.muted).child(space.branch)),
              ),
          )
          .child(vsep())
          .child(
            h_flex()
              .flex_none()
              .gap(8)
              .items_center()
              .child(
                div().text_color(t.muted).child(`${list.length} ${list.length === 1 ? "agent" : "agents"}`),
              )
              .when(working > 0, (el) =>
                el.child(
                  h_flex()
                    .px(6)
                    .h(18)
                    .gap(4)
                    .rounded(5)
                    .items_center()
                    .bg(withAlpha(t.working, "1f"))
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
                    .bg(withAlpha(t.blocked, "26"))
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
          .when(enabled.includes("files"), (el) => el.child(panelButton("files", "Files", "mods/files/file.svg")))
          .when(enabled.includes("changes"), (el) => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
          .when(hasPanels, (el) => el.child(div().w(1).h(12).mx(4).flex_none().bg(sepColor)))
          .child(
            pill(
              "status-search",
              formatKey(
                allKeys,
                layoutSection,
                mac,
                `mod.open:${this.searchMod}`,
                this.searchMod === "better-search" ? (mac ? "⌃⌥P" : "Ctrl+Alt+P") : mac ? "⌘P" : "Ctrl+P",
              ),
              "Search",
              () => run("mod.open", { name: this.searchMod }),
            ),
          )
          .child(pill("status-palette", formatKey(allKeys, layoutSection, mac, "app.palette", mac ? "⌘⇧P" : "Ctrl+Shift+P"), "Commands", () => run("app.palette"))),
      );
  }
}
