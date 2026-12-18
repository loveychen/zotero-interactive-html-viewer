# Zotero Interactive HTML Viewer（交互式 HTML 阅读器）

[English](./README.md) | 简体中文

专为 **Zotero 8 / 9 / 10 / 11** 打造的轻量级插件，可在 Zotero 内部标签页中直接打开本地 HTML 附件并**完整启用 JavaScript**。

Zotero 内置的快照阅读器为保证划线批注坐标稳定，默认禁用全部 JavaScript；这在阅读静态网页时很稳妥，但会导致交互式技术研报、多标签页文档、SVG 交互图谱、`<dialog>` 放大灯箱、动态公式等完全失效。本插件让你在 Zotero 内直接畅享完整 JS 交互，同时保留一键切回原生阅读器做高亮批注的能力。

## 核心特性

- **Zotero 标签页内原生运行完整 JS**：采用与 Zotero 官方阅读器同源的 `chrome://` 宿主页 + 内嵌全权 `<iframe>` + `CustomEvent` 跨沙箱通信，完整支持标签页切换、SVG 交互筛选、`<dialog>` 灯箱放大与动态脚本。
- **支持双击 HTML 附件默认以 JS 模式打开（可随时开关）**：工具栏内置「**双击 HTML 默认用 JS 模式**」复选框，随时勾选或取消；不影响 PDF / EPUB，也不干扰已配置的外部快照阅读器。
- **双右键入口**：
  - 右键 HTML 附件（或包含 HTML 附件的父文献条目）→ **在交互式标签页中打开（支持 JS）**；
  - 右键已打开的原生快照标签页 → **切换为交互式标签页（支持 JS）**。
- **内置轻量工具栏**：
  - **↻ 刷新（`⌘R` / `Ctrl+R`）**：修改本地 HTML 后一键从磁盘热重载；
  - **页内搜索（`⌘F` / `Ctrl+F`、`Enter` / `Shift+Enter`）**；
  - **缩放（`⌘+` / `⌘-` / `⌘0`）**；
  - **原生阅读器（划线批注）**：需要高亮或做批注时一键切回 Zotero 原生阅读器；
  - **外部浏览器**：一键用系统默认浏览器打开。
- **外链保护**：点击文档中的 `http(s)://` 外部文献链接会自动交由系统浏览器打开，不打断当前阅读页。
- **中英文自适应 + 亮/暗主题自动适配**。

## 兼容版本

- Zotero `8.0` – `11.*`（已在 `Zotero 10.0.11` / Gecko ESR 140 完成端到端实测）

## 安装方式

1. 在 [Releases](https://github.com/loveychen/zotero-interactive-html-viewer/releases/latest) 下载 `zotero-interactive-html-viewer.xpi`（或上架后直接在 Zotero Add-on Market 搜索安装）。
2. 在 Zotero 菜单栏打开：**工具（Tools）→ 插件（Plugins）**。
3. 点击右上角 **齿轮图标 ⚙ → Install Plugin From File...** 选择下载好的 `.xpi` 即可立即生效。

## 本地打包

```bash
python3 build_xpi.py
# 产物位于 dist/zotero-interactive-html-viewer.xpi 与 dist/update.json
```

## 开源协议

[MIT](./LICENSE) © 2026 [loveychen](https://github.com/loveychen)
