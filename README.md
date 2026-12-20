# Zotero Interactive HTML Viewer

English | [简体中文](./README_CN.md)

[![Latest Release](https://img.shields.io/github/v/release/loveychen/zotero-interactive-html-viewer?color=bf4520)](https://github.com/loveychen/zotero-interactive-html-viewer/releases/latest)
[![Zotero Compatibility](https://img.shields.io/badge/Zotero-8%20%E2%80%93%2011-2d3142)](https://www.zotero.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-5a6580.svg)](./LICENSE)

A lightweight, native-feeling plugin for **Zotero 8 / 9 / 10 / 11** that turns local HTML attachments into first-class interactive reading tabs—with **full JavaScript execution**, **synced Zotero right sidebar**, **single-tab attachment switching**, and **symmetric HTML / PDF side-by-side compare reading** under the same item.

> **Why this plugin?**
> Zotero's built-in snapshot reader disables JavaScript to keep annotation coordinates stable. That works well for static pages, but breaks interactive single-file reports, Distill / Explorable Explanations, interactive SVG diagrams, tabbed dashboards, MathJax/KaTeX formulas, and collapsible views. **Interactive HTML Viewer** runs full ES6+ JavaScript right inside a Zotero tab while staying seamlessly integrated with your native PDF reader and Item/Notes sidebar.

---

## Screenshots

### 1. Full Interactive HTML Reading + Synced Zotero Right Sidebar
Interactive tabs, SVGs, zoom, in-page find, sibling attachment dropdown, and live-synced Zotero Item/Notes sidebar (`ZoteroContextPane`) with a native top-right sidebar toggle button.

![Interactive HTML Viewer with synced Zotero right sidebar](./docs/screenshots/01-interactive-html-sidebar.png)

### 2. Same-Item Side-by-Side Compare (HTML ↔ HTML)
Compare two HTML attachments of the same item in one tab—for example, the original interactive Distill article on the left and a deep-reading / bilingual study report on the right—with a draggable split divider, horizontal/vertical toggle, and instant left/right swap (`⇄`).

![Side-by-side HTML compare view inside Zotero](./docs/screenshots/02-compare-html-html.png)

### 3. Native PDF Reader Toolbar Integration (Zero Clutter on PDF-Only Items)
When viewing a PDF whose parent item also has an HTML attachment, two native-styled buttons (`HTML [JS]` and `◫ Compare HTML`) appear automatically in Zotero's PDF toolbar. Pure PDF-only items remain untouched.

![Native Zotero PDF toolbar with HTML and Compare HTML buttons](./docs/screenshots/03-native-pdf-toolbar.png)

### 4. Symmetric PDF ↔ HTML Side-by-Side Compare (Zero Extra Tabs)
Click `◫ Compare HTML` directly from a PDF tab to open a symmetric split view in-place—your PDF stays on the left (rendered by Zotero's built-in PDF.js) and the sibling HTML opens on the right, with instant `⇄` swap and no extra tabs created.

![Side-by-side PDF and HTML compare view inside Zotero](./docs/screenshots/04-compare-pdf-html.png)

---

## Key Features

- **Full JavaScript inside Zotero Tabs**: Uses Zotero's own `chrome://` host browser + full-capability `<iframe>` pattern, supporting ES6+ JS, interactive tabs, `<dialog>` lightboxes, interactive SVGs, charts, and dynamic layouts.
- **Native Zotero Tab & Right-Sidebar Integration**:
  - Displays proper Zotero tab titles (respecting Zotero's *Show tabs as* preference and surviving cloud sync/metadata edits).
  - Syncs Zotero's right-hand Item & Notes sidebar (`ZoteroContextPane`) in both directions, complete with a **Right Sidebar Toggle (`◫`)** button at the far right of the toolbar.
- **Single-Tab Sibling Attachment Switching**:
  - Switch among multiple attachments of the **same item** (HTML ↔ HTML or HTML ↔ PDF) via the toolbar dropdown, the right-hand *Attachments* pane, or library double-click—**reusing the same tab in-place** instead of piling up duplicate tabs.
- **Same-Item Side-by-Side Compare View (HTML ↔ HTML & PDF ↔ HTML)**:
  - **Assumption-free & symmetric**: Whether your primary file is **PDF** or **HTML**, whichever file you start from stays on the left, and the sibling attachment opens on the right.
  - **1-click entry**: Click `Compare` in the HTML toolbar, or click `◫ Compare HTML` right inside Zotero's native PDF reader toolbar (or via right-click context menus).
  - **Full split controls**: Draggable splitter (double-click to reset 50/50), Left/Right ↔ Top/Bottom toggle (`⬓`), instant zero-reload swap (`⇄`) for both HTML and PDF, and built-in Zotero PDF.js rendering.
- **Essential Reading Toolbar & Shortcuts**:
  - **Hot Reload (`⌘R` / `Ctrl+R`)** straight from disk after editing a local HTML file.
  - **Find in Page (`⌘F` / `Ctrl+F`, `Enter` / `Shift+Enter`)** and **Zoom (`⌘+` / `⌘−` / `⌘0`)**.
  - **Double-Click Default (Toggleable)** via the toolbar checkbox (**Default for HTML**); never interferes with PDF/EPUB or external snapshot handlers.
  - **One-Click Native Reader** (for highlights & annotations) and **One-Click External Browser**.
  - **External Link Protection**: Clicking `http(s)://` links opens your system browser instead of navigating away from the tab.
- **Bilingual UI (English / 简体中文)** & automatic light/dark mode styling.

---

## Compatibility

- **Zotero `8.0` – `11.*`** (end-to-end verified on **Zotero `10.0.11` / Gecko ESR 140**)

---

## Installation

### Option 1: From GitHub Releases (or Zotero Add-on Market)
1. Download `zotero-interactive-html-viewer.xpi` from the [latest release](https://github.com/loveychen/zotero-interactive-html-viewer/releases/latest).
2. In Zotero, open **Tools → Plugins**.
3. Click the gear icon (**⚙**) → **Install Plugin From File...** and select the downloaded `.xpi`.

### Option 2: Build from Source
Requires Python 3 and Node.js (used for JS syntax validation):

```bash
python3 build_xpi.py
# Output: dist/zotero-interactive-html-viewer.xpi and dist/update.json
```

---

## License

[MIT](./LICENSE) © 2026 [loveychen](https://github.com/loveychen)
