// Glass & Wallpaper Studio for Neon Glass:
// - Preset glass modes (Neon Liquid Glass, Aurora Frost, Desktop Blur, Night Glass, Readable Frost)
// - Independent terminal dark scrim (78% / 88% / 93% / 97%) to preserve readability over bright wallpapers
// - Specular rim intensity control & custom local wallpaper picker with live thumbnail preview

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  theme,
  shared,
  setShared,
  props,
  closeOverlay,
  pickFiles,
  readTextFile,
  writeTextFile,
  appHome,
  window,
  exec,
  notify,
} from "herdr";

const IMAGE_EXTS = new Set(["jpg", "jpeg", "png", "webp", "bmp", "gif", "svg"]);

function fileBaseName(path) {
  if (typeof path !== "string" || !path) return null;
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? null;
}

function withAlpha(c, hex) {
  if (typeof c !== "string" || !c.startsWith("#") || (c.length !== 7 && c.length !== 9)) return c;
  const base = c.slice(0, 7);
  const a2 = parseInt(hex, 16) / 255;
  if (Number.isNaN(a2)) return c;
  const a1 = c.length === 9 ? parseInt(c.slice(7, 9), 16) / 255 : 1;
  return base + Math.max(0, Math.min(255, Math.round(a1 * a2 * 255))).toString(16).padStart(2, "0");
}

const PRESETS = [
  {
    id: "neon",
    label: "霓虹液态玻璃",
    desc: "霓虹青粉紫金折射 + 高清晰高对比文字",
    swatch: ["#27d8ff", "#d42b96"],
    windowBlur: true,
    background: { image: "mods/neonglass-studio/backgrounds/neon-liquid-glass.jpg", fit: "cover" },
    sidebarTop: "#141930",
    sidebarBot: "#0c0f1f",
    paneHex: "#090b16",
  },
  {
    id: "aurora",
    label: "极光磨砂",
    desc: "Gemini 暗夜极光底图 + 液态玻璃",
    swatch: ["#253a6b", "#141824"],
    windowBlur: true,
    background: { image: "mods/neonglass-studio/backgrounds/gemini-aurora-v2.jpg", fit: "cover" },
    sidebarTop: "#1a2033",
    sidebarBot: "#0f131f",
    paneHex: "#0c0f18",
  },
  {
    id: "desktop",
    label: "桌面透窗",
    desc: "系统级实时毛玻璃穿透桌面",
    swatch: ["#3b4c70", "#0b0e16"],
    windowBlur: true,
    background: "#080b1218",
    sidebarTop: "#14192a",
    sidebarBot: "#0c0f1b",
    paneHex: "#0a0d16",
  },
  {
    id: "night",
    label: "夜玻璃",
    desc: "深海午夜蓝釉色（借鉴 factory-night）",
    swatch: ["#152645", "#090f1c"],
    windowBlur: true,
    background: { image: "mods/neonglass-studio/backgrounds/gemini-aurora-v2.jpg", fit: "cover" },
    sidebarTop: "#12203b",
    sidebarBot: "#0a1120",
    paneHex: "#090e1a",
  },
  {
    id: "readable",
    label: "高可读磨砂",
    desc: "强化文字底板可读下限（长时编码）",
    swatch: ["#232630", "#111318"],
    windowBlur: true,
    background: { image: "mods/neonglass-studio/backgrounds/neon-liquid-glass.jpg", fit: "cover" },
    sidebarTop: "#161a26",
    sidebarBot: "#0e111b",
    paneHex: "#0b0d16",
    forceDepth: "deep",
    forceScrim: "strong",
  },
];

// Glass translucency for chrome (sidebar / tabs / status); custom wallpapers enforce a higher readability floor.
const DEPTHS = {
  clear: { label: "通透", cardTop: "96", cardBot: "8c", customTop: "cc", customBot: "c4" },
  balanced: { label: "均衡", cardTop: "b8", cardBot: "b0", customTop: "d8", customBot: "d0" },
  deep: { label: "高可读", cardTop: "d2", cardBot: "cc", customTop: "e4", customBot: "dc" },
};

// Dedicated dark scrim behind terminal text to prevent bright wallpapers from hurting legibility.
const SCRIMS = {
  clear: { label: "轻透", pct: "78%", alpha: "c8" },
  medium: { label: "标准", pct: "88%", alpha: "e0" },
  strong: { label: "护眼", pct: "93%", alpha: "ed" },
  solid: { label: "实底", pct: "97%", alpha: "f7" },
};

const RIMS = {
  soft: { label: "柔和", border: "#a8e6ff28", input: "#9cebff40" },
  liquid: { label: "液态", border: "#a8e6ff42", input: "#9cebff5c" },
  crisp: { label: "晶莹", border: "#b8f0ff5c", input: "#b8f0ff78" },
};

function findNode(node, id) {
  if (!node) return null;
  if (node.id === id) return node;
  for (const ch of node.children ?? []) {
    const f = findNode(ch, id);
    if (f) return f;
  }
  return null;
}

function safeNotify(cx) {
  try {
    cx.notify();
  } catch {}
}

export default class GlassWarm extends View {
  init() {
    this.busy = false;
    this.picking = false;
  }

  state() {
    const raw = shared("neonglass.studio");
    const base = raw && typeof raw === "object" ? raw : {};
    const preset = typeof base.preset === "string" ? base.preset : "neon";
    const defaultScrim = preset === "custom" || preset === "readable" ? "strong" : "clear";
    return {
      preset,
      depth: base.depth in DEPTHS ? base.depth : "balanced",
      scrim: base.scrim in SCRIMS ? base.scrim : defaultScrim,
      rim: base.rim in RIMS ? base.rim : "liquid",
      customImage: typeof base.customImage === "string" ? base.customImage : null,
      customName: typeof base.customName === "string" ? base.customName : null,
    };
  }

  applyState(nextState, cx) {
    if (this.busy || this.picking) return;
    this.busy = true;
    safeNotify(cx);
    let done;
    const finished = new Promise((resolve) => {
      done = resolve;
    });
    cx.spawn(
      async () => {
        try {
          await this.runApplyState(nextState);
        } finally {
          this.busy = false;
          done();
        }
      },
      { owner: null },
    );
    cx.spawn(async (asyncCx) => {
      await finished;
      safeNotify(asyncCx);
    });
  }

  async runApplyState(nextState, { rethrow = false } = {}) {
    try {
      const sep = window()?.platform === "windows" ? "\\" : "/";
      const activeLayout = typeof shared("layout") === "string" && shared("layout") ? shared("layout") : "neon-glass";
      let layoutPath = `${appHome()}${sep}layouts${sep}${activeLayout}.json`;
      let rawText = await readTextFile(layoutPath);
      if (!rawText && activeLayout !== "neon-glass") {
        layoutPath = `${appHome()}${sep}layouts${sep}neon-glass.json`;
        rawText = await readTextFile(layoutPath);
      }
      if (!rawText) throw new Error(`Cannot read ${activeLayout}.json`);
      const doc = JSON.parse(rawText);

      const isCustom = nextState.preset === "custom" && Boolean(nextState.customImage);
      const p = PRESETS.find((x) => x.id === nextState.preset) ?? PRESETS[0];
      const depthKey = nextState.preset === "readable" && nextState.depth === "clear" ? "deep" : nextState.depth;
      let scrimKey = nextState.scrim in SCRIMS ? nextState.scrim : isCustom ? "strong" : "clear";
      if (p.forceScrim && (scrimKey === "clear" || scrimKey === "medium")) scrimKey = p.forceScrim;

      const effectiveState = { ...nextState, depth: depthKey, scrim: scrimKey };
      const d = DEPTHS[depthKey] ?? DEPTHS.balanced;
      const s = SCRIMS[scrimKey] ?? SCRIMS.strong;
      const r = RIMS[effectiveState.rim] ?? RIMS.liquid;
      const cardTop = isCustom ? d.customTop : d.cardTop;
      const cardBot = isCustom ? d.customBot : d.cardBot;

      doc.window_blur = p.windowBlur;
      doc.terminal_opacity = 0;

      if (isCustom) {
        doc.background = { image: effectiveState.customImage, fit: "cover" };
      } else {
        doc.background = p.background;
      }

      // Keep colors.background unset so 6-char theme.background matches prompt glass without 8-char alpha-to-black IME artifacts.
      const nextColors = {
        ...(doc.colors ?? {}),
        canvas: effectiveState.preset === "desktop" ? "#080b1218" : isCustom ? "#0708128a" : "#07081266",
        chrome: `${p.sidebarBot}${cardTop}`,
        surface: `${p.sidebarTop}${cardBot}`,
        popover: `${p.sidebarTop}ec`,
        raised: "#ffffff24",
        hover: "#ffffff16",
        selected: "#ffffff28",
        border: r.border,
        input: r.input,
      };
      delete nextColors.background;
      delete nextColors.foreground;
      delete nextColors.muted;
      delete nextColors.dim;
      doc.colors = nextColors;

      const sidebar = findNode(doc, "sidebar");
      if (sidebar) {
        sidebar.background = { gradient: [`${p.sidebarTop}${cardTop}`, `${p.sidebarBot}${cardBot}`], angle: 162 };
        sidebar.border = { width: 1, color: r.border };
      }

      const tabs = findNode(doc, "tabs");
      if (tabs) {
        tabs.background = { gradient: [`${p.sidebarTop}${cardTop}`, `${p.sidebarBot}${cardBot}`], angle: 175 };
        tabs.border = { width: 1, color: r.border };
      }

      const status = findNode(doc, "status");
      if (status) {
        status.background = { gradient: [`${p.sidebarTop}${cardTop}`, `${p.sidebarBot}${cardBot}`], angle: 175 };
        status.border = { width: 1, color: r.border };
      }

      const panel = findNode(doc, "panel");
      if (panel) {
        panel.background = `${p.sidebarBot}${isCustom ? "ea" : "cc"}`;
      }

      const main = findNode(doc, "main");
      if (main?.content?.pane) {
        main.content.pane.background = `${p.paneHex}${s.alpha}`;
        delete main.content.pane.border;
        delete main.content.pane.focus;
      }

      await writeTextFile(layoutPath, JSON.stringify(doc, null, 2) + "\n", rawText);
      setShared("neonglass.studio", effectiveState);
    } catch (err) {
      if (rethrow) throw err;
      notify({ title: "Glass update failed", body: String(err?.message ?? err), level: "error" });
    }
  }

  pickWallpaper(cx) {
    if (this.busy || this.picking) return;
    this.picking = true;
    safeNotify(cx);
    let done;
    const finished = new Promise((resolve) => {
      done = resolve;
    });
    cx.spawn(
      async () => {
        try {
          await this.runPickWallpaper();
        } finally {
          this.picking = false;
          done();
        }
      },
      { owner: null },
    );
    cx.spawn(async (asyncCx) => {
      await finished;
      safeNotify(asyncCx);
    });
  }

  async runPickWallpaper() {
    try {
      const files = await pickFiles({ prompt: "设为壁纸", multiple: false });
      const src = files?.[0];
      if (!src) return;
      const extMatch = /\.([a-zA-Z0-9]+)$/.exec(src);
      const ext = (extMatch?.[1] ?? "").toLowerCase();
      if (!IMAGE_EXTS.has(ext)) {
        throw new Error(`不支持的图片格式：.${ext || "unknown"}（仅支持 JPG/PNG/WEBP/BMP/GIF/SVG）`);
      }
      const stamp = Date.now().toString(36);
      const fileName = `custom-wallpaper-${stamp}.${ext}`;
      const rel = `backgrounds/${fileName}`;
      const isWin = window()?.platform === "windows";
      const sep = isWin ? "\\" : "/";
      const bgDir = `${appHome()}${sep}backgrounds`;
      const dst = `${bgDir}${sep}${fileName}`;

      if (isWin) {
        const q = (s) => `'${s.replace(/['‘’‚‛]/g, "$&$&")}'`;
        const res = await exec("powershell", [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `New-Item -ItemType Directory -Force -Path ${q(bgDir)} | Out-Null; Copy-Item -LiteralPath ${q(src)} -Destination ${q(dst)} -Force -ErrorAction Stop; Get-ChildItem -LiteralPath ${q(bgDir)} -Filter 'custom-wallpaper-*' -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne ${q(fileName)} } | Remove-Item -Force -ErrorAction SilentlyContinue`,
        ]);
        if (res.code !== 0) throw new Error(res.stderr?.trim() || "Copy failed");
      } else {
        const res = await exec("sh", [
          "-c",
          'mkdir -p "$1" && cp -f "$2" "$3" && find "$1" -maxdepth 1 -name "custom-wallpaper-*" ! -name "$4" -delete',
          "_",
          bgDir,
          src,
          dst,
          fileName,
        ]);
        if (res.code !== 0) throw new Error(res.stderr?.trim() || "Copy failed");
      }

      const cur = this.state();
      const nextScrim = cur.scrim === "clear" ? "strong" : cur.scrim;
      await this.runApplyState(
        {
          ...cur,
          preset: "custom",
          scrim: nextScrim,
          customImage: rel,
          customName: fileBaseName(src),
        },
        { rethrow: true },
      );
    } catch (err) {
      notify({ title: "壁纸加载失败", body: String(err?.message ?? err), level: "error" });
    }
  }

  render() {
    const t = theme();
    const st = this.state();
    const busy = this.busy || this.picking;
    const cardBg = withAlpha(t.raised, "38");
    const cardBorder = withAlpha(t.border, "72");
    const segBg = withAlpha(t.canvas, "a8");
    const segBorder = withAlpha(t.border, "80");
    const isCustomActive = st.preset === "custom" && Boolean(st.customImage);
    const activeScrim = SCRIMS[st.scrim] ?? SCRIMS.strong;

    const seg = (group, entries, activeKey, onPick) =>
      h_flex()
        .p(2)
        .gap(2)
        .rounded(8)
        .bg(segBg)
        .border_1()
        .border_color(segBorder)
        .children(
          entries.map(([k, cfg]) => {
            const on = activeKey === k;
            return h_flex()
              .id(`${group}-${k}`)
              .flex_1()
              .h(26)
              .rounded(6)
              .items_center()
              .justify_center()
              .cursor_pointer()
              .text_size(12.5)
              .when(on, (el) =>
                el
                  .bg(t.selected)
                  .border_1()
                  .border_color(t.input)
                  .font_medium()
                  .text_color(t.foreground),
              )
              .when(!on, (el) => el.border_1().border_color("#00000000").text_color(t.dim).hover((s) => s.text_color(t.foreground)))
              .on_click((_e, cx) => onPick(k, cx))
              .child(cfg.label);
          }),
        );

    return v_flex()
      .size_full()
      .p(12)
      .gap(10)
      .overflow_y_scrollbar()
      .bg(t.popover)
      .text_color(t.foreground)
      .when(busy, (el) => el.opacity(0.72))
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .child(
            h_flex()
              .gap(7)
              .items_center()
              .child(svg("mods/neonglass-studio/sparkles.svg").size(15).text_color(t.working))
              .child(div().text_size(14).font_semibold().child("玻璃材质与壁纸")),
          )
          .child(
            div()
              .id("glass-close")
              .size(24)
              .flex()
              .items_center()
              .justify_center()
              .rounded(6)
              .text_color(t.dim)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_click(() => {
                const oid = props()?.overlay;
                if (oid) closeOverlay(oid);
              })
              .child(svg("mods/workspace-chrome/x.svg").size(13)),
          ),
      )
      .child(
        v_flex()
          .gap(5)
          .child(div().text_size(11.5).text_color(t.dim).child("玻璃预设"))
          .children(
            PRESETS.map((p) => {
              const on = st.preset === p.id;
              return h_flex()
                .id(`preset-${p.id}`)
                .h(42)
                .px(8)
                .gap(9)
                .rounded(8)
                .items_center()
                .cursor_pointer()
                .when(on, (el) =>
                  el
                    .bg(t.selected)
                    .border_1()
                    .border_color(t.input),
                )
                .when(!on, (el) =>
                  el
                    .bg(cardBg)
                    .border_1()
                    .border_color(cardBorder)
                    .hover((s) => s.bg(t.hover).border_color(t.border)),
                )
                .on_click((_e, cx) =>
                  this.applyState(
                    {
                      ...st,
                      preset: p.id,
                      depth: p.forceDepth ?? st.depth,
                      scrim: p.forceScrim ?? (st.preset === "custom" ? "clear" : st.scrim),
                    },
                    cx,
                  ),
                )
                .child(
                  div()
                    .size(22)
                    .flex_none()
                    .rounded(6)
                    .bg(p.swatch[0])
                    .border_1()
                    .border_color(t.border),
                )
                .child(
                  v_flex()
                    .flex_1()
                    .min_w(0)
                    .gap(1)
                    .child(div().text_size(13).font_medium().text_color(t.foreground).child(p.label))
                    .child(div().text_size(11).truncate().text_color(t.dim).child(p.desc)),
                )
                .when(on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(13).text_color(t.working)));
            }),
          ),
      )
      .child(
        v_flex()
          .gap(5)
          .child(div().text_size(11.5).text_color(t.dim).child("自定义壁纸"))
          .when(Boolean(st.customImage), (el) =>
            el.child(
              h_flex()
                .id("preset-custom")
                .h(48)
                .px(8)
                .gap(9)
                .rounded(8)
                .items_center()
                .cursor_pointer()
                .when(isCustomActive, (e) => e.bg(t.selected).border_1().border_color(t.input))
                .when(!isCustomActive, (e) =>
                  e
                    .bg(cardBg)
                    .border_1()
                    .border_color(cardBorder)
                    .hover((s) => s.bg(t.hover).border_color(t.border)),
                )
                .on_click((_e, cx) =>
                  this.applyState(
                    {
                      ...st,
                      preset: "custom",
                      scrim: st.scrim === "clear" ? "strong" : st.scrim,
                    },
                    cx,
                  ),
                )
                .child(
                  div()
                    .w(42)
                    .h(28)
                    .flex_none()
                    .overflow_hidden()
                    .rounded(5)
                    .border_1()
                    .border_color(t.border)
                    .child(image(st.customImage).w(42).h(28)),
                )
                .child(
                  v_flex()
                    .flex_1()
                    .min_w(0)
                    .gap(1)
                    .child(
                      h_flex()
                        .gap(5)
                        .items_center()
                        .child(div().text_size(13).font_medium().text_color(t.foreground).child("本地壁纸"))
                        .when(isCustomActive, (c) => c.child(svg("mods/workspace-chrome/check.svg").size(12).text_color(t.working))),
                    )
                    .child(
                      div()
                        .text_size(11)
                        .truncate()
                        .text_color(t.dim)
                        .child(st.customName || (isCustomActive ? "当前已启用本地壁纸" : "点击启用已保存壁纸")),
                    ),
                )
                .child(
                  h_flex()
                    .id("pick-wallpaper")
                    .h(26)
                    .px(8)
                    .gap(4)
                    .flex_none()
                    .rounded(6)
                    .items_center()
                    .cursor_pointer()
                    .bg(t.hover)
                    .border_1()
                    .border_color(t.border)
                    .text_size(12)
                    .text_color(t.foreground)
                    .hover((s) => s.bg(t.raised).border_color(t.input))
                    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                    .on_click((_e, cx) => {
                      cx.stop_propagation();
                      this.pickWallpaper(cx);
                    })
                    .child(svg("mods/workspace-chrome/folder.svg").size(12).mt(1).text_color(t.working))
                    .child("更换"),
                ),
            ),
          )
          .when(!st.customImage, (el) =>
            el.child(
              h_flex()
                .id("pick-wallpaper")
                .h(36)
                .px(10)
                .gap(7)
                .rounded(8)
                .items_center()
                .justify_center()
                .cursor_pointer()
                .bg(t.hover)
                .border_1()
                .border_color(t.border)
                .text_size(12.5)
                .font_medium()
                .text_color(t.foreground)
                .hover((s) => s.bg(t.raised).border_color(t.input))
                .on_click((_e, cx) => this.pickWallpaper(cx))
                .child(svg("mods/workspace-chrome/folder.svg").size(13.5).mt(1).text_color(t.working))
                .child("选择本地壁纸作为玻璃底图…"),
            ),
          ),
      )
      .child(
        v_flex()
          .gap(5)
          .child(
            h_flex()
              .items_center()
              .justify_between()
              .child(div().text_size(11.5).text_color(t.dim).child("终端深色蒙板"))
              .child(div().text_size(11).text_color(t.muted).child(activeScrim.pct)),
          )
          .child(seg("scrim", Object.entries(SCRIMS), st.scrim, (k, cx) => this.applyState({ ...st, scrim: k }, cx))),
      )
      .child(
        v_flex()
          .gap(5)
          .child(div().text_size(11.5).text_color(t.dim).child("玻璃通透度"))
          .child(seg("depth", Object.entries(DEPTHS), st.depth, (k, cx) => this.applyState({ ...st, depth: k }, cx))),
      )
      .child(
        v_flex()
          .gap(5)
          .child(div().text_size(11.5).text_color(t.dim).child("玻璃高光描边"))
          .child(seg("rim", Object.entries(RIMS), st.rim, (k, cx) => this.applyState({ ...st, rim: k }, cx))),
      );
  }
}
