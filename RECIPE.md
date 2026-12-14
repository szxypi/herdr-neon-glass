# Neon Glass

A liquid-glass Herdr layout, dark high-contrast `neon-glass` theme, unified Spaces + Agents sidebar, and live Glass & Wallpaper Studio with an independent terminal dark scrim.

![Neon Glass preview](preview.png)

## What is included

- **Layout**: `layouts/neon-glass.json` (unified Chrome-style window shell, `pane_gaps`, `sidebar_button`, and `helpers` Look options, shadowless flat surfaces, and `bare` side panels) + `layouts/neon-glass.svg` preview
- **Theme**: `themes/neon-glass.json` (high-contrast dark palette tuned for translucent glass)
- **Mods** (sharing a per-frame snapshot bus, retained single-slot entities, and row-level hover isolation for low CPU usage):
  - `neonglass-chrome` — frosted brand header, multi-machine server switcher, `rail`/`hide` sidebar button support, bottom Space/Agents view switch, and quick launch buttons
  - `neonglass-sidebar` — unified Space cards with nested live Agents, `All / Active` filter, persistent helper folding, native `SpaceInfo.branch` + minimal ahead/behind polling, `AgentInfo.since` durations, drag-to-reorder, and narrow rail mode
  - `neonglass-tabs` — Chrome-style tab bar with concave-foot active tab seamlessly joined to the terminal pane, hover-isolated dividers, double-click rename, middle-click close, circular `+`/`×` buttons, sidebar restore trigger, scroll-wheel switching, drag-to-reorder, and native Windows/macOS controls
  - `neonglass-pane` — unified pane header matching the active tab surface, with program icon, folder and git branch pills, clickable `Zoomed (N)` badge, static agent status badges, double-click zoom, and split/zoom/close controls
  - `neonglass-status` — status strip with machine, space, branch, active agent counters, Files/Changes drawer toggles, and search/command palette triggers
  - `neonglass-studio` — live Glass & Wallpaper Studio popup with 6 glass presets (including `macOS 27 Liquid Glass` with obsidian graphite chrome, `14px` corners, pure-white hairlines, `1.55×` vibrancy saturation, and Apple dark-mode accents), local wallpaper picker with auto-normalization and live thumbnail preview, Frosted Glass texture toggle + 5-level strength (`10%` Soft Focus / `25% / 55% / 80% / 100%` blur-scaled resolution cache), 4-level terminal dark scrim (`78% / 88% / 93% / 97%`), glass translucency, and specular rim controls (bundles 3 built-in wallpapers in `mods/neonglass-studio/backgrounds/`)

## Install

1. Install via **herdr-customize** (Layouts → Community gallery → `szxypi/herdr-neon-glass`), or run `install.sh` (macOS/Linux) / `install.ps1` (Windows).
2. Switch to the `neon-glass` layout from Herdr Settings → Layouts (or `ctrl-shift-l` / `cmd-shift-l`).
3. Click the sparkles icon in the bottom-left footer to open **Glass & Wallpaper** and adjust presets, custom wallpapers, or terminal dark scrim.

## Permissions & side effects

- `neonglass-sidebar` runs `git` and `hc machine ls --json` to display branch names and machines.
- `neonglass-studio` reads/writes the active layout JSON file and copies user-selected local wallpapers into `~/.config/herdr-app/backgrounds/`.
- Zero network requests.
