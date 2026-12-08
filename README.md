# Herdr Neon Glass

A liquid-glass layout, `neon-glass` dark theme, unified Spaces + Agents sidebar, and live Glass & Wallpaper Studio for [Herdr](https://herdr.dev).

![Neon Glass Preview](preview.png)

## Features

- **Liquid Glass Aesthetics**: Shadowless flat frosted-glass sidebar, tab bar, status bar, and `bare` Files/Changes side panel over vibrant backdrops with crisp cyan rim highlights (`themes/neon-glass.json`).
- **Low-CPU Retained Rendering Architecture**: All 5 resident mods share a per-frame snapshot bus (`herdr.neonglass.bus.v4`), retained single-slot view entities with zero-allocation fast paths, per-row hover isolation (hovering or switching tabs/agents repaints only affected rows), static working indicators (no 30fps spinner repaints), and native `SpaceInfo.branch` + `AgentInfo.since` support.
- **Unified Space + Agent Sidebar**: Groups live agents inside each Space card with `All / Active` agent filtering, `Space / Agents` view toggle, persistent helper folding, drag-to-reorder, and `Fold to rail` / `Hide` sidebar button modes (`Settings → Look`).
- **Responsive Tab Strip & Pane Headers**: Dynamically sizes tabs down to compact/icon-only pills before scrolling, includes double-click rename, middle-click close, hover close, sidebar restore button when hidden, and pane headers with folder/branch pills and clickable `Zoomed (N)` badges.
- **Liquid & Frosted Glass Studio** (`neonglass-studio`): Click the sparkles icon in the bottom-left footer to switch between 6 built-in presets (`Neon Liquid Glass`, `macOS 27 Liquid Glass`, `Aurora Frost`, `Desktop Blur`, `Night Glass`, `Readable Frost`), toggle **Frosted Glass Texture** on/off with 5 strength levels (`10%` Soft Focus / `25%` / `55%` / `80%` / `100%` — from full-resolution soft focus that softens detail behind text while keeping window edges crisp, to deep Gaussian backdrop diffusion + 1:1 frosted acrylic micro-grain + optical saturation boost + satin panel sheen, prewarmed and cached locally for instant switching), or pick any local wallpaper (JPG/PNG/WEBP/BMP/GIF/SVG) with automatic normalization and a live cover-cropped thumbnail card for 1-click toggling (inheriting the active preset's glass style).
- **macOS 27 Liquid Glass Preset**: Inspired by macOS 27 (Golden Gate) dark-mode Liquid Glass — neutral obsidian graphite chrome (`#363639` → `#222225` top-down 180° lighting), pure-white specular hairlines, `14px` rounded surfaces, `1.55×` optical vibrancy frosted diffusion over an original dark liquid ribbon backdrop, and Apple dark-mode semantic accents (`#0a84ff`, `#30d158`, `#ff9f0a`, `#ff453a`).
- **Anti-Glare Terminal Dark Scrim**: Dedicated 4-level terminal scrim (`78%` / `88%` / `93%` / `97%`) keeps terminal text sharp and effortless to read even over bright 4K wallpapers, automatically activating `93%` eye-care scrim + chrome readability floor when using custom wallpapers.
- **Zero Third-Party Dependencies**: Uses only shipped Herdr icons and built-in overlays (auto-detects `better-search` if installed and falls back cleanly to built-in `picker`).
- **Cross-Platform**: Works on Windows, macOS, and Linux.

## Package Structure

```text
herdr-neon-glass/
├── layouts/
│   ├── neon-glass.json           # Complete window layout
│   └── neon-glass.svg            # Preview graphic for Herdr Settings
├── themes/
│   └── neon-glass.json           # High-contrast neon-glass dark theme
├── mods/
│   ├── neonglass-chrome/         # Brand bar, server switcher, bottom footer
│   ├── neonglass-sidebar/        # Unified Space cards + live Agent tree
│   ├── neonglass-tabs/           # Frosted tab strip & window buttons
│   ├── neonglass-pane/           # Pane header with CWD pill & status badges
│   ├── neonglass-status/         # Bottom status strip & panel toggles
│   └── neonglass-studio/         # Glass & Wallpaper Studio + bundled backdrops
├── install.sh                    # macOS / Linux installer & uninstaller
├── install.ps1                   # Windows PowerShell installer & uninstaller
├── RECIPE.md                     # Herdr community gallery metadata
└── preview.png                   # Gallery thumbnail
```

## Installation

### Option 1: One-click via `herdr-customize` (Recommended)

1. Open [herdr-customize](https://github.com/wapenshaw/herdr-customize) (`Ctrl+Shift+Y` / `Cmd+Shift+Y`).
2. Go to **Layouts → Community gallery** (or enter `szxypi/herdr-neon-glass`).
3. Review and click **Install**, then switch to **`neon-glass`**.

### Option 2: Shell script (macOS / Linux)

```bash
git clone --depth 1 https://github.com/szxypi/herdr-neon-glass.git
cd herdr-neon-glass
./install.sh
```

To uninstall:

```bash
./install.sh --uninstall
```

### Option 3: PowerShell (Windows)

```powershell
git clone --depth 1 https://github.com/szxypi/herdr-neon-glass.git
cd herdr-neon-glass
.\install.ps1
```

To uninstall:

```powershell
.\install.ps1 -Uninstall
```

### Option 4: Ask an agent running in Herdr

> Install the Herdr layout package from `https://github.com/szxypi/herdr-neon-glass` into my Herdr config folder and switch to the `neon-glass` layout.

## Usage

- Switch layout: **Settings → Layouts → `neon-glass`** (or cycle layouts with `Ctrl+Shift+L` / `Cmd+Shift+L`).
- Open **Glass & Wallpaper Studio**: click the sparkles icon (`✨`) in the bottom-left sidebar footer.
- Custom wallpapers picked via the studio are copied to `~/.config/herdr-app/backgrounds/custom-wallpaper-*` so package updates or reinstalls never overwrite them.

## License

[MIT](LICENSE)
