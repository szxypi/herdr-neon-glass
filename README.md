# Herdr Neon Glass

A liquid-glass layout, dark `neon-glass` theme, unified Spaces + Agents sidebar, and live Glass & Wallpaper Studio for [Herdr](https://herdr.dev).

![Neon Glass Preview](preview.png)

## Features

- **Unified Chrome-Style Tabs & Toolbar**: Bottom-anchored concave-foot active tab merges seamlessly with the pane header inside a single rounded glass frame (`neonglass-tabs` + `neonglass-pane`).
- **Frosted Liquid Glass**: 6 built-in presets including **macOS 27 Liquid Glass**, with shadowless flat surfaces, rim highlights, and 5-level backdrop frost caching.
- **Glass & Wallpaper Studio**: Switch presets, adjust terminal dark scrim (`78%–97%`), or import local wallpapers with automatic normalization and live preview (`neonglass-studio`).
- **Unified Space + Agent Sidebar**: Groups live agents inside Space cards with `All / Active` filtering, `Space / Agents` toggle, persistent helper folding, and rail/hide modes.
- **Low-CPU Retained Rendering**: Shared per-frame snapshot bus (`herdr.neonglass.bus.v4`), retained slot views, row-level hover isolation, and zero 30fps spinner repaints.
- **Zero Third-Party Dependencies**: Uses only shipped Herdr icons and built-in overlays across Windows, macOS, and Linux.

## Install

- **herdr-customize**: Press `Ctrl+Shift+Y` / `Cmd+Shift+Y` → **Layouts → Community gallery** → `szxypi/herdr-neon-glass` → **Install**.
- **macOS / Linux**:
  ```bash
  git clone --depth 1 https://github.com/szxypi/herdr-neon-glass.git && cd herdr-neon-glass && ./install.sh
  ```
  Uninstall with `./install.sh --uninstall`.
- **Windows (PowerShell)**:
  ```powershell
  git clone --depth 1 https://github.com/szxypi/herdr-neon-glass.git; cd herdr-neon-glass; .\install.ps1
  ```
  Uninstall with `.\install.ps1 -Uninstall`.

## Usage

- Switch layout via **Settings → Layouts → `neon-glass`** (or `Ctrl+Shift+L` / `Cmd+Shift+L`).
- Click the sparkles icon (`✨`) in the bottom-left sidebar footer to open **Glass & Wallpaper Studio**.
- Custom wallpapers are stored in `~/.config/herdr-app/backgrounds/custom-wallpaper-*` and preserved across updates.

## License

[MIT](LICENSE)
