# Zotero Interactive HTML Viewer

English | [简体中文](./README_CN.md)

A lightweight plugin for **Zotero 8 / 9 / 10 / 11** that opens local HTML attachments directly inside a Zotero tab with **full JavaScript execution** enabled.

Zotero's built-in HTML/snapshot reader intentionally disables JavaScript for annotation stability. That works great for static web snapshots, but breaks interactive single-file HTML reports, Explorable Explanations, interactive SVG diagrams, tabbed dashboards, MathJax/KaTeX formulas, and collapsible views. **Interactive HTML Viewer** gives you a first-class interactive reading tab inside Zotero—while letting you switch back to Zotero's native reader for highlighting and annotations in one click.

## Features

- **Full JavaScript inside Zotero Tabs**: Renders local HTML attachments via a Zotero-native `chrome://` host page + embedded full-capability `<iframe>`, supporting ES6+ JS, interactive tabs, `<dialog>` lightboxes, interactive SVGs, and custom controls.
- **Double-Click Default (Toggleable)**: Optionally opens local HTML attachments in JS Interactive mode on double-click (toggleable right from the toolbar via **"Default for HTML"**; never interferes with PDF/EPUB or external snapshot handlers).
- **Context Menu & Tab Switcher**:
  - Right-click any HTML attachment (or parent item containing an HTML attachment) → **Open in Interactive Tab (JS Enabled)**.
  - Right-click an open native snapshot tab → **Switch to Interactive Tab (JS Enabled)**.
- **Built-in Lightweight Toolbar**:
  - **Reload (`⌘R` / `Ctrl+R`)**: Hot-reload local HTML files straight from disk after editing.
  - **Find in Page (`⌘F` / `Ctrl+F`, `Enter` / `Shift+Enter`)**.
  - **Zoom (`⌘+` / `⌘-` / `⌘0`)**.
  - **One-Click Native Reader**: Jump to Zotero's native snapshot reader whenever you want highlights & annotations.
  - **One-Click External Browser**: Open the local HTML file in your system browser.
- **External Link Protection**: Clicking external `http(s)://` links inside a local HTML report opens them in your system browser instead of navigating away from your reading tab.
- **Bilingual UI (EN / ZH)** & automatic light/dark toolbar styling.

## Compatibility

- Zotero `8.0` – `11.*` (tested end-to-end on Zotero `10.0.11` / Gecko ESR 140)

## Installation

### Option 1: From GitHub Releases (or Zotero Add-on Market)
1. Download `zotero-interactive-html-viewer.xpi` from the [latest release](https://github.com/loveychen/zotero-interactive-html-viewer/releases/latest).
2. In Zotero, open **Tools → Plugins**.
3. Click the gear icon (**⚙**) → **Install Plugin From File...** and select the downloaded `.xpi`.

### Option 2: Build from Source
Requires Python 3 and Node.js (for JS syntax check):
```bash
python3 build_xpi.py
# Output: dist/zotero-interactive-html-viewer.xpi and dist/update.json
```

## License

[MIT](./LICENSE) © 2026 [loveychen](https://github.com/loveychen)
