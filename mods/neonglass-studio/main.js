// Glass & Wallpaper Studio for Neon Glass:
// - Preset glass modes (Neon Liquid Glass, macOS 27 Liquid Glass, Aurora Frost, Desktop Blur, Night Glass, Readable Frost)
// - Synchronous in-memory layout updates via layout.set with latest-wins background frosting and prewarm cache
// - Frost levels from a 1920px soft focus (keeps the wallpaper crisp at the window edges while
//   removing line art behind text) up to heavy frost
// - Lightweight cover-cropped thumbnail preview (168x112 JPEG) to avoid decoding multi-megabyte 4K custom wallpapers in the popup
// - Independent terminal dark scrim (78% / 88% / 93% / 97%) and specular rim controls
// - Custom wallpapers saved before import normalization (large PNG/BMP/WEBP) are re-encoded once when the popup opens
// - While the popup is shown, `neonglass-studio.frost-off` and `neonglass-studio.frost-<level>` switch the frost level

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import * as fs from "fs/promises";
import {
  theme,
  shared,
  setShared,
  props,
  layout,
  run,
  checking,
  closeOverlay,
  pickFiles,
  readTextFile,
  writeTextFile,
  appHome,
  window,
  exec,
  notify,
  nextCommand,
} from "herdr";

const MOD_NAME = "neonglass-studio";
const STATE_KEY = "neonglass.studio";
const BG_PREFIX = "mods/neonglass-studio/backgrounds";
const DEFAULT_LAYOUT = "neon-glass";
const HELPER_EXE_NAME = "herdr-frost-v3.exe";
const THUMB_W = 168;
const THUMB_H = 112;
const CUSTOM_MAX_W = 2560;

const IMAGE_EXTS = new Set(["jpg", "jpeg", "png", "webp", "bmp", "gif", "svg"]);
const RASTER_FROST_EXTS = new Set(["jpg", "jpeg", "png", "webp", "bmp", "gif"]);
const NORMALIZE_EXTS = new Set(["jpg", "jpeg", "png", "webp", "bmp"]);

// Module-scoped cache persists across popup open/close cycles within the same app session.
const KNOWN_CACHE = new Set();
let CACHE_INDEX_LOADED = false;
let CACHE_INDEX_PROMISE = null;
const IN_FLIGHT_JOBS = new Map();
const PREWARM_QUEUED = new Set();
let APPLY_GEN = 0;

function fileBaseName(path) {
  if (typeof path !== "string" || !path) return null;
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? null;
}

function fileStem(path) {
  const name = fileBaseName(path) ?? "backdrop";
  return name.replace(/\.[^.]+$/, "").replace(/[^a-zA-Z0-9._-]/g, "_");
}

function fileExt(path) {
  const m = /\.([a-zA-Z0-9]+)$/.exec(path ?? "");
  return (m?.[1] ?? "").toLowerCase();
}

const ALPHA_CACHE = new Map();
function withAlpha(c, hex) {
  if (typeof c !== "string" || !c.startsWith("#") || (c.length !== 7 && c.length !== 9)) return c;
  const key = `${c}|${hex}`;
  const hit = ALPHA_CACHE.get(key);
  if (hit !== undefined) return hit;
  const base = c.slice(0, 7);
  const a2 = parseInt(hex, 16) / 255;
  if (Number.isNaN(a2)) return c;
  const a1 = c.length === 9 ? parseInt(c.slice(7, 9), 16) / 255 : 1;
  const out = base + Math.max(0, Math.min(255, Math.round(a1 * a2 * 255))).toString(16).padStart(2, "0");
  if (ALPHA_CACHE.size < 256) ALPHA_CACHE.set(key, out);
  return out;
}

function invalidateNeonGlassBus() {
  const b = globalThis[Symbol.for("herdr.neonglass.bus.v4")];
  if (b) b.invalidate(true);
}

function cloneJson(v) {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) {
    const out = new Array(v.length);
    for (let i = 0; i < v.length; i++) out[i] = cloneJson(v[i]);
    return out;
  }
  const out = {};
  const keys = Object.keys(v);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    out[k] = cloneJson(v[k]);
  }
  return out;
}

function mixHex(a, b, ratio) {
  if (typeof a !== "string" || typeof b !== "string" || !a.startsWith("#") || !b.startsWith("#") || a.length < 7 || b.length < 7) {
    return a;
  }
  const t = Math.max(0, Math.min(1, ratio));
  const ar = parseInt(a.slice(1, 3), 16);
  const ag = parseInt(a.slice(3, 5), 16);
  const ab = parseInt(a.slice(5, 7), 16);
  const br = parseInt(b.slice(1, 3), 16);
  const bg = parseInt(b.slice(3, 5), 16);
  const bb = parseInt(b.slice(5, 7), 16);
  const r = Math.round(ar + (br - ar) * t).toString(16).padStart(2, "0");
  const g = Math.round(ag + (bg - ag) * t).toString(16).padStart(2, "0");
  const bl = Math.round(ab + (bb - ab) * t).toString(16).padStart(2, "0");
  return `#${r}${g}${bl}`;
}

const PRESETS = [
  {
    id: "neon",
    label: "霓虹液态玻璃",
    desc: "霓虹青粉紫金折射 + 高清晰高对比文字",
    swatch: ["#27d8ff", "#d42b96"],
    windowBlur: false,
    background: { image: `${BG_PREFIX}/neon-liquid-glass.jpg`, fit: "cover" },
    sidebarTop: "#141930",
    sidebarBot: "#0c0f1f",
    paneHex: "#090b16",
    termBg: "#151929",
    termSelection: "#2858b0",
    termAnsi0: "#1b2036",
    termAnsi8: "#b2bedb",
  },
  {
    id: "macos27",
    label: "macOS 27 液态玻璃",
    desc: "Golden Gate 石墨磨砂 + 顶部白高光 + Apple 系统蓝",
    swatch: ["#0a84ff", "#363639"],
    windowBlur: false,
    background: { image: `${BG_PREFIX}/macos27-liquid-glass.jpg`, fit: "cover" },
    sidebarTop: "#363639",
    sidebarBot: "#222225",
    paneHex: "#18181b",
    canvasHex: "#0c0c0e",
    termBg: "#1c1c20",
    termSelection: "#245db5",
    termAnsi0: "#242428",
    termAnsi8: "#b8bcc8",
    frostTintTop: "#ffffff",
    frostTintBot: "#e5e5ea",
    angleSidebar: 180,
    angleBar: 180,
    radius: 14,
    panelRadius: 12,
    saturate: 1.55,
    rimStyle: "white",
    defaultScrim: "medium",
    accentColors: {
      accent: "#0a84ff",
      working: "#ff9f0a",
      done: "#30d158",
      blocked: "#ff453a",
    },
    controlColors: {
      raised: "#ffffff24",
      raisedFrost: "#ffffff28",
      hover: "#ffffff1a",
      selected: "#ffffff30",
    },
  },
  {
    id: "aurora",
    label: "极光磨砂",
    desc: "Gemini 暗夜极光底图 + 液态玻璃",
    swatch: ["#253a6b", "#141824"],
    windowBlur: false,
    background: { image: `${BG_PREFIX}/gemini-aurora-v2.jpg`, fit: "cover" },
    sidebarTop: "#1a2033",
    sidebarBot: "#0f131f",
    paneHex: "#0c0f18",
    termBg: "#151b29",
    termSelection: "#255ab0",
    termAnsi0: "#1b2234",
    termAnsi8: "#b2bedb",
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
    termBg: "#141822",
    termSelection: "#255ab0",
    termAnsi0: "#1b202d",
    termAnsi8: "#b4bdd2",
  },
  {
    id: "night",
    label: "夜玻璃",
    desc: "深海午夜蓝釉色（借鉴 factory-night）",
    swatch: ["#152645", "#090f1c"],
    windowBlur: false,
    background: { image: `${BG_PREFIX}/gemini-aurora-v2.jpg`, fit: "cover" },
    sidebarTop: "#12203b",
    sidebarBot: "#0a1120",
    paneHex: "#090e1a",
    termBg: "#121a2b",
    termSelection: "#2054a8",
    termAnsi0: "#182238",
    termAnsi8: "#aebdd9",
  },
  {
    id: "readable",
    label: "高可读磨砂",
    desc: "强化文字底板可读下限（长时编码）",
    swatch: ["#232630", "#111318"],
    windowBlur: false,
    background: { image: `${BG_PREFIX}/neon-liquid-glass.jpg`, fit: "cover" },
    sidebarTop: "#161a26",
    sidebarBot: "#0e111b",
    paneHex: "#0b0d16",
    termBg: "#15171e",
    termSelection: "#265ab0",
    termAnsi0: "#1d2029",
    termAnsi8: "#b6bdd0",
    forceDepth: "deep",
    forceScrim: "strong",
  },
];

const DEPTHS = {
  clear: { label: "通透", cardTop: "96", cardBot: "8c", customTop: "cc", customBot: "c4" },
  balanced: { label: "均衡", cardTop: "b8", cardBot: "b0", customTop: "d8", customBot: "d0" },
  deep: { label: "高可读", cardTop: "d2", cardBot: "cc", customTop: "e4", customBot: "dc" },
};

const SCRIMS = {
  clear: { label: "轻透", pct: "78%", alpha: "c8" },
  medium: { label: "标准", pct: "88%", alpha: "e0" },
  strong: { label: "护眼", pct: "93%", alpha: "ed" },
  solid: { label: "实底", pct: "97%", alpha: "f7" },
};

// radius: blur radius in output pixels; maxOut: output width cap scaled to blur strength
// so heavy frost levels avoid allocating 1080p textures for low-frequency blur.
const FROSTS = {
  soft: { label: "柔焦", pct: "10%", radius: 4, grain: 2, lift: 0, sheen: 0.02, desktopAlpha: "1a", maxOut: 1920, satScale: 0.3 },
  light: { label: "轻柔", pct: "25%", radius: 7, grain: 4, lift: 0.015, sheen: 0.04, desktopAlpha: "22", maxOut: 1280 },
  medium: { label: "均衡", pct: "55%", radius: 11, grain: 7, lift: 0.03, sheen: 0.075, desktopAlpha: "30", maxOut: 960 },
  strong: { label: "浓郁", pct: "80%", radius: 13, grain: 10, lift: 0.05, sheen: 0.11, desktopAlpha: "42", maxOut: 640 },
  heavy: { label: "厚磨砂", pct: "100%", radius: 17, grain: 13, lift: 0.075, sheen: 0.15, desktopAlpha: "56", maxOut: 480 },
};

const RIMS = {
  soft: { label: "柔和", border: "#a8e6ff28", input: "#9cebff40" },
  liquid: { label: "液态", border: "#a8e6ff42", input: "#9cebff5c" },
  crisp: { label: "晶莹", border: "#b8f0ff5c", input: "#b8f0ff78" },
};

const WHITE_RIMS = {
  soft: { label: "柔和", border: "#ffffff1c", input: "#ffffff30" },
  liquid: { label: "液态", border: "#ffffff2c", input: "#ffffff44" },
  crisp: { label: "晶莹", border: "#ffffff42", input: "#ffffff5c" },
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

function isWindows() {
  return window()?.platform === "windows";
}

function toAbs(rel) {
  const sep = isWindows() ? "\\" : "/";
  return `${appHome()}${sep}${rel.split("/").join(sep)}`;
}

// Callers pass the preset's saturation; each frost level applies its own share of the boost.
function levelSaturate(saturate, frostKey) {
  const base = Number.isFinite(saturate) && saturate > 0 ? saturate : 1.0;
  const scale = FROSTS[frostKey]?.satScale ?? 1;
  return Math.round((1 + (base - 1) * scale) * 100) / 100;
}

function frostCacheFileName(srcRel, frostKey, saturate = 1.0) {
  const satVal = levelSaturate(saturate, frostKey);
  const satTag = Math.abs(satVal - 1.0) > 0.01 ? `-s${Math.round(satVal * 100)}` : "";
  return `${fileStem(srcRel)}-${frostKey}${satTag}-v1.jpg`;
}

function thumbFileName(srcRel) {
  return `${fileStem(srcRel)}-thumb-v1.jpg`;
}

function thumbRelPath(srcRel) {
  return `backgrounds/frost-cache/${thumbFileName(srcRel)}`;
}

function frostRelPath(srcRel, frostKey, saturate = 1.0) {
  return `backgrounds/frost-cache/${frostCacheFileName(srcRel, frostKey, saturate)}`;
}

function frostSpecFor(srcRel, frostKey, saturate = 1.0) {
  const f = FROSTS[frostKey] ?? FROSTS.medium;
  const satVal = levelSaturate(saturate, frostKey);
  const dstAbs = toAbs(frostRelPath(srcRel, frostKey, saturate));
  const maxOut = f.maxOut ? `|${f.maxOut}` : "";
  return `frost|${dstAbs}|${f.radius}|${f.grain}|${f.lift}|${satVal}${maxOut}`;
}

function thumbSpecFor(srcRel) {
  return `thumb|${toAbs(thumbRelPath(srcRel))}|${THUMB_W}|${THUMB_H}`;
}

function resolveEffectiveState(nextState) {
  const isCustom = nextState.preset === "custom" && Boolean(nextState.customImage);
  const basePresetId =
    !isCustom && PRESETS.some((x) => x.id === nextState.preset)
      ? nextState.preset
      : typeof nextState.basePreset === "string" && PRESETS.some((x) => x.id === nextState.basePreset)
        ? nextState.basePreset
        : "neon";
  const p = PRESETS.find((x) => x.id === (isCustom ? basePresetId : nextState.preset)) ?? PRESETS[0];
  const depthKey = nextState.preset === "readable" && nextState.depth === "clear" ? "deep" : nextState.depth in DEPTHS ? nextState.depth : "balanced";
  let scrimKey = nextState.scrim in SCRIMS ? nextState.scrim : isCustom ? "strong" : (p.defaultScrim ?? "clear");
  if (p.forceScrim && (scrimKey === "clear" || scrimKey === "medium")) scrimKey = p.forceScrim;
  const frostEnabled = typeof nextState.frostEnabled === "boolean" ? nextState.frostEnabled : true;
  const frostKey = nextState.frostLevel in FROSTS ? nextState.frostLevel : "medium";
  const rimKey = nextState.rim in RIMS ? nextState.rim : "liquid";
  return {
    preset: isCustom ? "custom" : p.id,
    basePreset: basePresetId,
    depth: depthKey,
    scrim: scrimKey,
    frostEnabled,
    frostLevel: frostKey,
    rim: rimKey,
    customImage: typeof nextState.customImage === "string" ? nextState.customImage : null,
    customName: typeof nextState.customName === "string" ? nextState.customName : null,
  };
}

function getTargetBackdrop(effectiveState) {
  const isCustom = effectiveState.preset === "custom" && Boolean(effectiveState.customImage);
  const p = PRESETS.find((x) => x.id === (isCustom ? effectiveState.basePreset : effectiveState.preset)) ?? PRESETS[0];
  if (effectiveState.preset === "desktop") {
    return { isDesktop: true, baseImage: null, saturate: 1.0, cacheFile: null, cacheRel: null, needsFrost: false };
  }
  const baseImage = isCustom ? effectiveState.customImage : p.background.image;
  const saturate = p.saturate ?? 1.0;
  const canFrost = effectiveState.frostEnabled && RASTER_FROST_EXTS.has(fileExt(baseImage));
  if (!canFrost) {
    return { isDesktop: false, baseImage, saturate, cacheFile: null, cacheRel: null, needsFrost: false };
  }
  const cacheFile = frostCacheFileName(baseImage, effectiveState.frostLevel, saturate);
  const cacheRel = `backgrounds/frost-cache/${cacheFile}`;
  return { isDesktop: false, baseImage, saturate, cacheFile, cacheRel, needsFrost: true };
}

function patchLayoutDoc(doc, effectiveState, overrideBgImage) {
  const isCustom = effectiveState.preset === "custom" && Boolean(effectiveState.customImage);
  const p = PRESETS.find((x) => x.id === (isCustom ? effectiveState.basePreset : effectiveState.preset)) ?? PRESETS[0];
  const d = DEPTHS[effectiveState.depth] ?? DEPTHS.balanced;
  const s = SCRIMS[effectiveState.scrim] ?? SCRIMS.strong;
  const f = FROSTS[effectiveState.frostLevel] ?? FROSTS.medium;
  const rimMap = p.rimStyle === "white" ? WHITE_RIMS : RIMS;
  const r = rimMap[effectiveState.rim] ?? rimMap.liquid;
  const frostEnabled = effectiveState.frostEnabled;
  const cardTop = isCustom ? d.customTop : d.cardTop;
  const cardBot = isCustom ? d.customBot : d.cardBot;
  const frostTintTop = p.frostTintTop ?? "#dceeff";
  const frostTintBot = p.frostTintBot ?? "#b8d6ff";
  const topHex = frostEnabled ? mixHex(p.sidebarTop, frostTintTop, f.sheen) : p.sidebarTop;
  const botHex = frostEnabled ? mixHex(p.sidebarBot, frostTintBot, f.sheen * 0.45) : p.sidebarBot;
  const rimBorder = frostEnabled ? mixHex(r.border.slice(0, 7), "#ffffff", f.sheen * 1.4) + r.border.slice(7) : r.border;
  const surfaceRadius = p.radius ?? 12;
  const panelRadius = p.panelRadius ?? 10;

  // Enable OS DWM blur only when the window background is translucent (desktop mode).
  doc.window_blur = effectiveState.preset === "desktop" ? frostEnabled : false;
  doc.terminal_opacity = 0;

  if (effectiveState.preset === "desktop") {
    doc.background = frostEnabled ? `#0b1020${f.desktopAlpha}` : "#080b1214";
  } else if (overrideBgImage) {
    doc.background = { image: overrideBgImage, fit: "cover" };
  }

  const canvasBase = p.canvasHex ?? "#070812";
  const ctrl = p.controlColors ?? {
    raised: "#ffffff24",
    raisedFrost: "#ffffff28",
    hover: "#ffffff16",
    selected: "#ffffff28",
  };

  // Use 6-char opaque terminal background so IME preedit boxes and OSC 11 queries match the active glass preset without alpha-to-black artifacts.
  const nextColors = {
    ...(doc.colors ?? {}),
    background: p.termBg ?? p.paneHex,
    selection: p.termSelection ?? "#245db5",
    ansi0: p.termAnsi0 ?? "#1d202b",
    ansi8: p.termAnsi8 ?? "#b4bed2",
    canvas: effectiveState.preset === "desktop" ? (frostEnabled ? `#0b1020${f.desktopAlpha}` : "#080b1214") : `${canvasBase}${isCustom ? "8a" : "66"}`,
    chrome: `${botHex}${cardTop}`,
    surface: `${topHex}${cardBot}`,
    popover: `${topHex}ec`,
    raised: frostEnabled ? ctrl.raisedFrost : ctrl.raised,
    hover: ctrl.hover,
    selected: ctrl.selected,
    border: rimBorder,
    input: r.input,
  };
  delete nextColors.foreground;
  delete nextColors.muted;
  delete nextColors.dim;
  if (p.accentColors) {
    Object.assign(nextColors, p.accentColors);
  } else {
    delete nextColors.accent;
    delete nextColors.working;
    delete nextColors.done;
    delete nextColors.blocked;
  }
  doc.colors = nextColors;

  const sidebar = findNode(doc, "sidebar");
  if (sidebar) {
    sidebar.background = `${mixHex(topHex, botHex, 0.5)}${cardTop}`;
    sidebar.radius = surfaceRadius;
    sidebar.border = { width: 1, color: rimBorder };
    delete sidebar.shadow;
  }

  const workShell = findNode(doc, "work-shell");
  const tabs = findNode(doc, "tabs");
  const workBody = findNode(doc, "work-body");
  const panel = findNode(doc, "panel");
  const main = findNode(doc, "main");

  if (workShell) {
    workShell.background = `${p.paneHex}${s.alpha}`;
    workShell.radius = surfaceRadius;
    workShell.border = { width: 1, color: rimBorder };
    delete workShell.shadow;

    if (tabs) {
      delete tabs.background;
      delete tabs.radius;
      delete tabs.border;
      delete tabs.shadow;
    }

    if (workBody) {
      workBody.gap = 0;
      workBody.divider = { width: 1, color: rimBorder, hover: "accent" };
    }

    if (panel) {
      delete panel.background;
      delete panel.radius;
      delete panel.border;
      delete panel.shadow;
    }

    if (main?.content?.pane) {
      delete main.radius;
      delete main.border;
      delete main.shadow;
      delete main.content.pane.background;
      main.content.pane.gap = 1;
      delete main.content.pane.radius;
      delete main.content.pane.border;
      delete main.content.pane.focus;
      main.content.pane.focus_lone = false;
    }
  } else {
    if (tabs) {
      // Flat frosted surface matching the upper sidebar tone without a steep 42px vertical gradient.
      tabs.background = `${mixHex(topHex, botHex, 0.25)}${cardTop}`;
      tabs.radius = surfaceRadius;
      tabs.border = { width: 1, color: rimBorder };
      delete tabs.shadow;
    }

    if (panel) {
      panel.background = `${botHex}${isCustom ? "ea" : "cc"}`;
      panel.radius = panelRadius;
      panel.border = { width: 1, color: rimBorder };
      delete panel.shadow;
    }

    if (main?.content?.pane) {
      main.content.pane.background = `${p.paneHex}${s.alpha}`;
      main.content.pane.radius = surfaceRadius;
      delete main.content.pane.border;
      delete main.content.pane.focus;
    }
  }

  const status = findNode(doc, "status");
  if (status) {
    status.background = `${mixHex(topHex, botHex, 0.25)}${cardTop}`;
    status.radius = surfaceRadius;
    status.border = { width: 1, color: rimBorder };
    delete status.shadow;
  }

  const gapSet = doc.options?.pane_gaps?.set;
  if (gapSet && typeof gapSet === "object") {
    for (const k of Object.keys(gapSet)) {
      const pNode = gapSet[k]?.main?.content?.pane;
      if (pNode && typeof pNode === "object" && "radius" in pNode) {
        pNode.radius = surfaceRadius;
        if (workShell) pNode.background = `${p.paneHex}${s.alpha}`;
      }
    }
  }
}

async function ensureCacheIndexLoaded() {
  if (CACHE_INDEX_LOADED) return;
  if (!CACHE_INDEX_PROMISE) {
    CACHE_INDEX_PROMISE = (async () => {
      try {
        const entries = await fs.readdir(toAbs("backgrounds/frost-cache"));
        for (const name of entries) KNOWN_CACHE.add(name);
      } catch {}
      CACHE_INDEX_LOADED = true;
    })();
  }
  await CACHE_INDEX_PROMISE;
}

async function runImageHelper(mode, srcAbs, extraArgs) {
  if (isWindows()) {
    const helperAbs = toAbs(`backgrounds/frost-cache/${HELPER_EXE_NAME}`);
    let hasHelper = KNOWN_CACHE.has(HELPER_EXE_NAME);
    if (!hasHelper) {
      try {
        hasHelper = await fs.exists(helperAbs);
        if (hasHelper) KNOWN_CACHE.add(HELPER_EXE_NAME);
      } catch {}
    }
    if (hasHelper) {
      const res = await exec(helperAbs, [mode, srcAbs, ...extraArgs], { timeout: 60000 });
      if (res.code === 0) return;
      // Rebuild helper once if corrupted/incompatible.
      KNOWN_CACHE.delete(HELPER_EXE_NAME);
      try {
        await fs.unlink(helperAbs);
      } catch {}
    }

    const scriptAbs = toAbs(`mods/${MOD_NAME}/frost.ps1`);
    const psArgs = [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      scriptAbs,
      "-BuildHelper",
      helperAbs,
      "-Mode",
      mode,
      "-Src",
      srcAbs,
    ];
    if (mode === "batch") {
      if (extraArgs.length > 0) psArgs.push(...extraArgs);
    } else if (mode === "import") {
      psArgs.push(
        "-NormDst",
        extraArgs[0],
        "-MaxWidth",
        extraArgs[1],
        "-ThumbDst",
        extraArgs[2],
        "-ThumbW",
        extraArgs[3],
        "-ThumbH",
        extraArgs[4],
      );
      if (extraArgs.length > 5) psArgs.push(...extraArgs.slice(5));
    }
    const res = await exec("powershell", psArgs, { timeout: 60000 });
    if (res.code !== 0) throw new Error(res.stderr?.trim() || "Image helper failed");
    KNOWN_CACHE.add(HELPER_EXE_NAME);
    return;
  }

  const scriptAbs = toAbs(`mods/${MOD_NAME}/frost.py`);
  const res = await exec("python3", [scriptAbs, mode, srcAbs, ...extraArgs], { timeout: 60000 });
  if (res.code !== 0) throw new Error(res.stderr?.trim() || "Image helper failed");
}

function runDedupedJob(key, fn) {
  const existing = IN_FLIGHT_JOBS.get(key);
  if (existing) return existing;
  const p = (async () => {
    try {
      return await fn();
    } finally {
      IN_FLIGHT_JOBS.delete(key);
    }
  })();
  IN_FLIGHT_JOBS.set(key, p);
  return p;
}

async function ensureSingleFrost(srcRel, frostKey, saturate) {
  await ensureCacheIndexLoaded();
  const fileName = frostCacheFileName(srcRel, frostKey, saturate);
  const cacheRel = `backgrounds/frost-cache/${fileName}`;
  if (KNOWN_CACHE.has(fileName)) return cacheRel;

  const dstAbs = toAbs(cacheRel);
  try {
    if (await fs.exists(dstAbs)) {
      KNOWN_CACHE.add(fileName);
      return cacheRel;
    }
  } catch {}

  await runDedupedJob(`frost:${fileName}`, async () => {
    await runImageHelper("batch", toAbs(srcRel), [frostSpecFor(srcRel, frostKey, saturate)]);
    KNOWN_CACHE.add(fileName);
  });
  return cacheRel;
}

async function ensureThumb(srcRel) {
  if (!srcRel || !RASTER_FROST_EXTS.has(fileExt(srcRel))) return null;
  await ensureCacheIndexLoaded();
  const fileName = thumbFileName(srcRel);
  const rel = `backgrounds/frost-cache/${fileName}`;
  if (KNOWN_CACHE.has(fileName)) return rel;

  const dstAbs = toAbs(rel);
  try {
    if (await fs.exists(dstAbs)) {
      KNOWN_CACHE.add(fileName);
      return rel;
    }
  } catch {}

  await runDedupedJob(`thumb:${fileName}`, async () => {
    await runImageHelper("batch", toAbs(srcRel), [thumbSpecFor(srcRel)]);
    KNOWN_CACHE.add(fileName);
  });
  return rel;
}

async function prewarmFrostLevels(srcRel, saturate = 1.0) {
  if (!srcRel || !RASTER_FROST_EXTS.has(fileExt(srcRel))) return;
  await ensureCacheIndexLoaded();
  const key = `${srcRel}@${Math.round((saturate || 1) * 100)}`;
  if (PREWARM_QUEUED.has(key)) return;

  const missing = [];
  const names = [];
  for (const level of Object.keys(FROSTS)) {
    const fileName = frostCacheFileName(srcRel, level, saturate);
    if (!KNOWN_CACHE.has(fileName)) {
      missing.push(frostSpecFor(srcRel, level, saturate));
      names.push(fileName);
    }
  }
  if (missing.length === 0) {
    PREWARM_QUEUED.add(key);
    return;
  }

  PREWARM_QUEUED.add(key);
  try {
    await runDedupedJob(`prewarm:${key}`, async () => {
      await runImageHelper("batch", toAbs(srcRel), missing);
      for (const n of names) KNOWN_CACHE.add(n);
    });
  } catch {
    PREWARM_QUEUED.delete(key);
  }
}

// Custom wallpapers imported before normalization keep their original PNG/BMP/WEBP file.
function isLegacyCustom(rel) {
  if (typeof rel !== "string" || !fileBaseName(rel)?.startsWith("custom-wallpaper-")) return false;
  const ext = fileExt(rel);
  return NORMALIZE_EXTS.has(ext) && ext !== "jpg" && ext !== "jpeg";
}

async function cleanupOldCustomFiles(keepName) {
  const bgDir = toAbs("backgrounds");
  const frostDir = toAbs("backgrounds/frost-cache");
  try {
    const entries = await fs.readdir(bgDir);
    for (const name of entries) {
      if (name.startsWith("custom-wallpaper-") && name !== keepName) {
        try {
          await fs.unlink(toAbs(`backgrounds/${name}`));
        } catch {}
      }
    }
  } catch {}

  const keepStem = fileStem(keepName);
  try {
    const entries = await fs.readdir(frostDir);
    for (const name of entries) {
      if (name.startsWith("custom-wallpaper-") && !name.startsWith(`${keepStem}-`)) {
        try {
          await fs.unlink(toAbs(`backgrounds/frost-cache/${name}`));
          KNOWN_CACHE.delete(name);
        } catch {}
      }
    }
  } catch {}
}

function applyLayoutSync(effectiveState, overrideBgImage) {
  const current = layout();
  if (!current || typeof current !== "object") return false;
  const doc = cloneJson(current);
  patchLayoutDoc(doc, effectiveState, overrideBgImage);
  if (JSON.stringify(doc) !== JSON.stringify(current)) {
    invalidateNeonGlassBus();
    run("layout.set", { layout: doc });
  }
  return true;
}

async function applyLayoutFallback(effectiveState, overrideBgImage) {
  const activeLayout = typeof shared("layout") === "string" && shared("layout") ? shared("layout") : DEFAULT_LAYOUT;
  let layoutPath = toAbs(`layouts/${activeLayout}.json`);
  let rawText = await readTextFile(layoutPath);
  if (!rawText && activeLayout !== DEFAULT_LAYOUT) {
    layoutPath = toAbs(`layouts/${DEFAULT_LAYOUT}.json`);
    rawText = await readTextFile(layoutPath);
  }
  if (!rawText) throw new Error(`Cannot read ${activeLayout}.json`);
  const doc = JSON.parse(rawText);
  patchLayoutDoc(doc, effectiveState, overrideBgImage);
  const nextText = JSON.stringify(doc, null, 2) + "\n";
  if (nextText !== rawText) {
    await writeTextFile(layoutPath, nextText, rawText);
  }
}

function sameState(a, b) {
  return (
    a.preset === b.preset &&
    a.basePreset === b.basePreset &&
    a.depth === b.depth &&
    a.scrim === b.scrim &&
    a.frostEnabled === b.frostEnabled &&
    a.frostLevel === b.frostLevel &&
    a.rim === b.rim &&
    a.customImage === b.customImage &&
    a.customName === b.customName
  );
}

export default class NeonGlassStudio extends View {
  init(_props, cx) {
    this.picking = false;
    this.frosting = false;
    this.localState = null;

    if (checking()) return;

    cx.spawn(async (asyncCx) => {
      await ensureCacheIndexLoaded();
      const migrated = await this.migrateLegacyCustom();
      if (migrated && this.state().customImage === migrated.from) {
        this.applyState({ ...this.state(), customImage: migrated.rel }, asyncCx);
        if (this.state().customImage === migrated.rel) cleanupOldCustomFiles(migrated.fileName);
      }
      const st = this.state();
      if (st.customImage && RASTER_FROST_EXTS.has(fileExt(st.customImage))) {
        const tf = thumbFileName(st.customImage);
        if (!KNOWN_CACHE.has(tf)) {
          try {
            await ensureThumb(st.customImage);
            safeNotify(asyncCx);
          } catch {}
        } else {
          safeNotify(asyncCx);
        }
      }
    });

    cx.spawn(async (asyncCx) => {
      for (;;) {
        const command = await nextCommand();
        this.command(command, asyncCx);
      }
    });
  }

  command(name, cx) {
    const st = this.state();
    if (name === "frost-off") {
      this.applyState({ ...st, frostEnabled: false }, cx);
      return;
    }
    const level = typeof name === "string" && name.startsWith("frost-") ? name.slice(6) : null;
    if (level && level in FROSTS) {
      this.applyState({ ...st, frostEnabled: true, frostLevel: level }, cx);
    }
  }

  // Re-encodes a legacy custom wallpaper to a JPEG no wider than CUSTOM_MAX_W, with its thumbnail and
  // the current frost level. Returns the new file, or null when nothing changed.
  async migrateLegacyCustom() {
    const st = this.state();
    const from = st.customImage;
    if (!isLegacyCustom(from) || this.picking) return null;
    const fileName = `custom-wallpaper-${Date.now().toString(36)}.jpg`;
    const rel = `backgrounds/${fileName}`;
    const bd = getTargetBackdrop(resolveEffectiveState({ ...st, customImage: rel }));
    const thumbName = thumbFileName(rel);
    try {
      await runImageHelper("import", toAbs(from), [
        toAbs(rel),
        String(CUSTOM_MAX_W),
        toAbs(`backgrounds/frost-cache/${thumbName}`),
        String(THUMB_W),
        String(THUMB_H),
        ...(bd.needsFrost ? [frostSpecFor(rel, st.frostLevel, bd.saturate)] : []),
      ]);
    } catch {
      return null;
    }
    KNOWN_CACHE.add(thumbName);
    if (bd.needsFrost) KNOWN_CACHE.add(bd.cacheFile);
    return { from, rel, fileName };
  }

  state() {
    const raw = this.localState ?? shared(STATE_KEY);
    const base = raw && typeof raw === "object" ? raw : {};
    return resolveEffectiveState(base);
  }

  applyState(nextState, cx) {
    if (this.picking) return;
    const prevState = this.state();
    const effectiveState = resolveEffectiveState(nextState);
    const bd = getTargetBackdrop(effectiveState);

    const isNoOp = sameState(prevState, effectiveState);
    if (isNoOp) {
      const curBg = layout()?.background;
      const curImg = typeof curBg === "object" ? curBg?.image : null;
      if (bd.isDesktop || (bd.needsFrost ? curImg === bd.cacheRel : curImg === bd.baseImage)) {
        return;
      }
    }

    const gen = ++APPLY_GEN;
    this.localState = effectiveState;

    const prevBd = getTargetBackdrop(prevState);
    const sameWallpaper = Boolean(bd.baseImage && prevBd.baseImage && bd.baseImage === prevBd.baseImage);
    const hasCachedFrost = Boolean(bd.needsFrost && KNOWN_CACHE.has(bd.cacheFile));

    let immediateBgImage = null;
    if (!bd.isDesktop) {
      if (!bd.needsFrost) {
        immediateBgImage = bd.baseImage;
      } else if (hasCachedFrost) {
        immediateBgImage = bd.cacheRel;
      } else if (!sameWallpaper) {
        // Switching to a new wallpaper: show base image immediately while frosting in background.
        immediateBgImage = bd.baseImage;
      }
      // Same wallpaper + uncached frost level: keep current frosted backdrop until new level finishes (zero flash).
    }

    const syncOk = applyLayoutSync(effectiveState, immediateBgImage);
    if (!sameState(resolveEffectiveState(shared(STATE_KEY) ?? {}), effectiveState)) {
      invalidateNeonGlassBus();
      setShared(STATE_KEY, effectiveState);
    }

    const needsAsyncFrost = bd.needsFrost && !hasCachedFrost;
    this.frosting = needsAsyncFrost;
    safeNotify(cx);

    if (!syncOk || needsAsyncFrost) {
      let done;
      const finished = new Promise((resolve) => {
        done = resolve;
      });
      cx.spawn(
        async () => {
          try {
            let finalBgImage = immediateBgImage;
            if (needsAsyncFrost) {
              finalBgImage = await ensureSingleFrost(bd.baseImage, effectiveState.frostLevel, bd.saturate);
            }
            if (gen !== APPLY_GEN) return;
            if (!applyLayoutSync(effectiveState, finalBgImage)) {
              await applyLayoutFallback(effectiveState, finalBgImage);
            }
            if (bd.baseImage) {
              prewarmFrostLevels(bd.baseImage, bd.saturate);
            }
          } catch (err) {
            if (gen === APPLY_GEN) {
              notify({ title: "Glass update failed", body: String(err?.message ?? err), level: "error" });
            }
          } finally {
            if (gen === APPLY_GEN) {
              this.frosting = false;
            }
            done();
          }
        },
        { owner: null },
      );
      cx.spawn(async (asyncCx) => {
        await finished;
        safeNotify(asyncCx);
      });
    } else if (bd.baseImage) {
      cx.spawn(
        async () => {
          await prewarmFrostLevels(bd.baseImage, bd.saturate);
        },
        { owner: null },
      );
    }
  }

  pickWallpaper(cx) {
    if (this.picking) return;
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
      const ext = fileExt(src);
      if (!IMAGE_EXTS.has(ext)) {
        throw new Error(`不支持的图片格式：.${ext || "unknown"}（仅支持 JPG/PNG/WEBP/BMP/GIF/SVG）`);
      }

      await ensureCacheIndexLoaded();
      const cur = this.state();
      const nextScrim = cur.scrim === "clear" ? "strong" : cur.scrim;
      const stamp = Date.now().toString(36);
      const canNormalize = NORMALIZE_EXTS.has(ext);
      const fileName = `custom-wallpaper-${stamp}.${canNormalize ? "jpg" : ext}`;
      const rel = `backgrounds/${fileName}`;
      const dstAbs = toAbs(rel);

      const nextState = resolveEffectiveState({
        ...cur,
        preset: "custom",
        scrim: nextScrim,
        customImage: rel,
        customName: fileBaseName(src),
      });
      const bd = getTargetBackdrop(nextState);

      if (canNormalize) {
        const thumbName = thumbFileName(rel);
        const thumbAbs = toAbs(`backgrounds/frost-cache/${thumbName}`);
        const extraSpecs = bd.needsFrost ? [frostSpecFor(rel, nextState.frostLevel, bd.saturate)] : [];
        await runImageHelper("import", src, [
          dstAbs,
          String(CUSTOM_MAX_W),
          thumbAbs,
          String(THUMB_W),
          String(THUMB_H),
          ...extraSpecs,
        ]);
        KNOWN_CACHE.add(thumbName);
        if (bd.needsFrost) KNOWN_CACHE.add(bd.cacheFile);
      } else {
        await fs.mkdir(toAbs("backgrounds"), { recursive: true });
        try {
          const bytes = await fs.readFile(src);
          await fs.writeFile(dstAbs, bytes);
        } catch {
          if (isWindows()) {
            const q = (s) => `'${s.replace(/['‘’‚‛]/g, "$&$&")}'`;
            const res = await exec("powershell", [
              "-NoProfile",
              "-NonInteractive",
              "-Command",
              `Copy-Item -LiteralPath ${q(src)} -Destination ${q(dstAbs)} -Force -ErrorAction Stop`,
            ]);
            if (res.code !== 0) throw new Error(res.stderr?.trim() || "Copy failed");
          } else {
            const res = await exec("cp", ["-f", src, dstAbs]);
            if (res.code !== 0) throw new Error(res.stderr?.trim() || "Copy failed");
          }
        }
        if (RASTER_FROST_EXTS.has(ext)) {
          const specs = [thumbSpecFor(rel)];
          if (bd.needsFrost) specs.push(frostSpecFor(rel, nextState.frostLevel, bd.saturate));
          await runImageHelper("batch", dstAbs, specs);
          KNOWN_CACHE.add(thumbFileName(rel));
          if (bd.needsFrost) KNOWN_CACHE.add(bd.cacheFile);
        }
      }

      const gen = ++APPLY_GEN;
      this.localState = nextState;
      const finalBgImage = bd.needsFrost ? bd.cacheRel : rel;
      if (!applyLayoutSync(nextState, finalBgImage)) {
        await applyLayoutFallback(nextState, finalBgImage);
      }
      invalidateNeonGlassBus();
      setShared(STATE_KEY, nextState);

      // Cleanup older custom files and prewarm remaining frost levels quietly in background.
      cleanupOldCustomFiles(fileName);
      if (gen === APPLY_GEN && RASTER_FROST_EXTS.has(fileExt(rel))) {
        prewarmFrostLevels(rel, bd.saturate);
      }
    } catch (err) {
      notify({ title: "壁纸加载失败", body: String(err?.message ?? err), level: "error" });
    }
  }

  render() {
    const t = theme();
    const st = this.state();
    const cardBg = withAlpha(t.raised, "38");
    const cardBorder = withAlpha(t.border, "72");
    const segBg = withAlpha(t.canvas, "a8");
    const segBorder = withAlpha(t.border, "80");
    const isCustomActive = st.preset === "custom" && Boolean(st.customImage);
    const activeScrim = SCRIMS[st.scrim] ?? SCRIMS.strong;
    const activeFrost = FROSTS[st.frostLevel] ?? FROSTS.medium;

    let previewImg = null;
    if (st.customImage) {
      if (RASTER_FROST_EXTS.has(fileExt(st.customImage))) {
        const tf = thumbFileName(st.customImage);
        if (KNOWN_CACHE.has(tf)) {
          previewImg = `backgrounds/frost-cache/${tf}`;
        }
      } else {
        previewImg = st.customImage;
      }
    }

    const seg = (group, entries, activeKey, onPick, disabled = false) =>
      h_flex()
        .p(2)
        .gap(2)
        .rounded(8)
        .bg(segBg)
        .border_1()
        .border_color(segBorder)
        .when(disabled, (el) => el.opacity(0.48))
        .children(
          entries.map(([k, cfg]) => {
            const on = !disabled && activeKey === k;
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
              .when(!on, (el) => el.text_color(t.dim).hover((s) => s.text_color(t.foreground)))
              .on_click((_e, cx) => onPick(k, cx))
              .child(cfg.label);
          }),
        );

    return v_flex()
      .size_full()
      .p(12)
      .gap(8)
      .overflow_y_scrollbar()
      .bg(t.popover)
      .text_color(t.foreground)
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .child(
            h_flex()
              .gap(7)
              .items_center()
              .child(svg(`mods/${MOD_NAME}/sparkles.svg`).size(15).text_color(t.working))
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
          .gap(4)
          .child(div().text_size(11.5).text_color(t.dim).child("玻璃预设"))
          .children(
            PRESETS.map((p) => {
              const on = st.preset === p.id;
              return h_flex()
                .id(`preset-${p.id}`)
                .h(40)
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
                      basePreset: p.id,
                      depth: p.forceDepth ?? st.depth,
                      scrim: p.forceScrim ?? p.defaultScrim ?? (st.preset === "custom" ? "clear" : st.scrim),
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
                .h(46)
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
                    .bg(segBg)
                    .border_1()
                    .border_color(t.border)
                    .when(Boolean(previewImg), (box) => box.child(image(previewImg).w(42).h(28))),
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
                        .child(this.picking ? "正在导入并优化壁纸…" : st.customName || (isCustomActive ? "当前已启用本地壁纸" : "点击启用已保存壁纸")),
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
                    .when(this.picking, (btn) => btn.opacity(0.6))
                    .hover((s) => s.bg(t.raised).border_color(t.input))
                    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
                    .on_click((_e, cx) => {
                      cx.stop_propagation();
                      this.pickWallpaper(cx);
                    })
                    .child(svg("mods/workspace-chrome/folder.svg").size(12).mt(1).text_color(t.working))
                    .child(this.picking ? "处理中" : "更换"),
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
                .when(this.picking, (btn) => btn.opacity(0.6))
                .hover((s) => s.bg(t.raised).border_color(t.input))
                .on_click((_e, cx) => this.pickWallpaper(cx))
                .child(svg("mods/workspace-chrome/folder.svg").size(13.5).mt(1).text_color(t.working))
                .child(this.picking ? "正在导入并优化壁纸…" : "选择本地壁纸作为玻璃底图…"),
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
              .child(div().text_size(11.5).text_color(t.dim).child("磨砂玻璃质感"))
              .child(
                h_flex()
                  .gap(8)
                  .items_center()
                  .child(
                    div()
                      .text_size(11)
                      .text_color(this.frosting ? t.accent : st.frostEnabled ? t.muted : t.dim)
                      .child(this.frosting ? `${activeFrost.pct} · 渲染中` : st.frostEnabled ? activeFrost.pct : "已关闭"),
                  )
                  .child(
                    h_flex()
                      .id("frost-toggle")
                      .w(34)
                      .h(18)
                      .px(2)
                      .rounded(9)
                      .items_center()
                      .cursor_pointer()
                      .when(st.frostEnabled, (el) =>
                        el
                          .justify_end()
                          .bg(withAlpha(t.accent, "44"))
                          .border_1()
                          .border_color(withAlpha(t.accent, "bb")),
                      )
                      .when(!st.frostEnabled, (el) =>
                        el
                          .justify_start()
                          .bg(segBg)
                          .border_1()
                          .border_color(segBorder),
                      )
                      .on_click((_e, cx) => this.applyState({ ...st, frostEnabled: !st.frostEnabled }, cx))
                      .child(
                        div()
                          .size(12)
                          .rounded(6)
                          .bg(st.frostEnabled ? t.accent : t.dim),
                      ),
                  ),
              ),
          )
          .child(
            seg(
              "frost",
              Object.entries(FROSTS),
              st.frostLevel,
              (k, cx) => this.applyState({ ...st, frostEnabled: true, frostLevel: k }, cx),
              !st.frostEnabled,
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
