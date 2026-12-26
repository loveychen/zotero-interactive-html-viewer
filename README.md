# Zotero Interactive HTML Viewer

[![Zotero 中文社区 · 已收录](https://zotero-chinese.com/badges/listed.svg)](https://zotero-chinese.com/plugins/)
[![Zotero Add-on Market](https://img.shields.io/badge/Zotero-Add--on%20Market-4072E5?logo=zotero&logoColor=white)](https://github.com/syt2/zotero-addons)
[![Release](https://img.shields.io/github/v/release/loveychen/zotero-interactive-html-viewer?logo=github)](https://github.com/loveychen/zotero-interactive-html-viewer/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/loveychen/zotero-interactive-html-viewer/total?logo=github)](https://github.com/loveychen/zotero-interactive-html-viewer/releases)
[![Zotero 8–11](https://img.shields.io/badge/Zotero-8%E2%80%9311-CC2936?logo=zotero&logoColor=white)](https://www.zotero.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)

**Enhance Zotero's native reader in-place** — run full JavaScript inside HTML snapshots without losing native highlights, underlines, notes, sidebars, or session restore, and compare sibling HTML/PDF attachments side-by-side in **dual native readers**.

> Built for Zotero 8, 9, 10, and 11 (`strict_min_version: 8.0`, `strict_max_version: 11.*`).

---

## Why v2.0?

Zotero's built-in HTML snapshot reader already provides a rich annotation engine (highlights, underlines, notes, outline, reading mode, dark themes, synced right sidebar) rendered via a non-destructive Shadow DOM overlay, plus a network-level `BlockingObserver` that blocks all external `http://` and `https://` requests. However, it disables JavaScript via `iframe[sandbox]` and a strict `script-src` CSP, breaking interactive HTML reports, tabs, charts, diagrams, and toggles.

Instead of replacing Zotero's reader with a separate custom tab, **Interactive HTML Viewer v2.0 enhances Zotero's native reader directly in-place**:

### Key Features

1. **In-Place JavaScript inside Zotero's Native Snapshot Reader (`⚡ JS On / Off`)**
   - Unlocks `allow-scripts` and local-only `script-src` inside Zotero's own `SnapshotView` iframe while keeping Zotero's `BlockingObserver` blocking all external `http/https` network traffic.
   - **100% Native Annotations Preserved**: Highlight, underline, add notes, browse the left Annotations/Outline sidebar, and use the native right Context Pane (`Info`, `Notes`, `Tags`, `Related`, `Attachments`).
   - **Dynamic DOM ↔ Annotation Overlay Sync**: A lightweight `MutationObserver` + `ResizeObserver` re-aligns Zotero's Shadow DOM annotation overlay whenever page JavaScript switches tabs, expands accordions, or toggles `<details>`.
   - **Per-Document Toggle**: Click `⚡ JS On / Off` right in Zotero's native toolbar to switch between interactive mode and strict static snapshot mode at any time (remembered per attachment).

2. **Single-Tab Sibling Attachment Switching (Zero Extra Tabs)**
   - Items with multiple attachments get a compact attachment selector directly inside Zotero's native reader toolbar (works on both PDF and HTML tabs).
   - Switching attachments via the dropdown—or double-clicking a sibling attachment of the same parent item—reuses the existing tab in-place instead of cluttering the tab bar.

3. **Dual-Native-Reader Split-Screen Compare (`◫ Compare`)**
   - Click `◫ Compare` on any native PDF or HTML tab (when the same item has a sibling attachment) to mount a **second full native Zotero Reader** side-by-side inside the same tab.
   - **Both panes are full native Zotero Readers**: annotate both your PDF and your interactive HTML report simultaneously.
   - **Shared Single Toolbar, Resizable Split (`15%–85%`) & Two-Tier Sync Scroll**: Compare controls (sibling selector, compare-pane JS toggle, per-item **Sync Scroll** toggle, `50:50 / 35:65 / 65:35` ratio presets, `⇄` zero-reload swap, `⬓` horizontal/vertical split, and `✕` close) sit cleanly inside the single full-width native toolbar—keeping Zotero's right-sidebar toggle at the far top-right edge. Configure global defaults in **Settings → Interactive HTML Viewer** (Sync Scroll is OFF by default), while toolbar buttons override only the current item without changing global defaults. Drag the center divider smoothly to resize (live ratio badge, center snap, double-click/arrow keys to reset/adjust, persisted across sessions).

---

## Screenshots

### 1. Native HTML Reader with Full JS, Native Annotation Toolbar & Synced Right Sidebar
![Native Interactive HTML Reader with Toolbar and Synced Sidebar](docs/screenshots/01-interactive-html-sidebar.png)

### 2. Dual-Native-Reader Compare: Interactive HTML ↔ Annotated HTML Snapshot
![Dual Native Reader HTML to HTML Compare](docs/screenshots/02-compare-html-html.png)

### 3. Dual-Native-Reader Compare: Native PDF ↔ Interactive HTML (Both Panes Annotatable)
![Dual Native Reader PDF to HTML Compare](docs/screenshots/04-compare-pdf-html.png)

---

## Installation

1. Download the latest `zotero-interactive-html-viewer.xpi` from [Releases](https://github.com/loveychen/zotero-interactive-html-viewer/releases/latest).
2. In Zotero, open **Tools → Plugins** (`工具 → 插件`).
3. Click the gear icon (`⚙`) → **Install Plugin From File...** and choose the `.xpi`.

Auto-updates are configured via `releases/latest/download/update.json`.

---

## Security Model

- Zotero disables JavaScript in HTML snapshots by default for untrusted web captures.
- With `⚡ JS On`, local inline/bundled scripts execute inside the snapshot iframe while Zotero's native `BlockingObserver` continues blocking all `http://` and `https://` requests and `reader.html` remains an unprivileged `type="content"` page (no `Components`/`Zotero`/`IOUtils` chrome access).
- You can disable JavaScript for any untrusted snapshot in one click via the toolbar's `⚡ JS On / Off` button, or change the default via Zotero Config Editor (`extensions.interactiveHtmlViewer.defaultForHtml`).

---

## Development & Build

```bash
python3 build_xpi.py
```

Outputs `dist/zotero-interactive-html-viewer.xpi`, root `zotero-interactive-html-viewer.xpi`, and `dist/update.json` (with SHA-256 hash).

## License

MIT
