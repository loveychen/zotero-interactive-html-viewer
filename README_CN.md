# Zotero Interactive HTML Viewer（交互式 HTML 阅读器）

[English](./README.md) | 简体中文

[![Latest Release](https://img.shields.io/github/v/release/loveychen/zotero-interactive-html-viewer?color=bf4520)](https://github.com/loveychen/zotero-interactive-html-viewer/releases/latest)
[![Zotero Compatibility](https://img.shields.io/badge/Zotero-8%20%E2%80%93%2011-2d3142)](https://www.zotero.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-5a6580.svg)](./LICENSE)

专为 **Zotero 8 / 9 / 10 / 11** 打造的轻量级阅读增强插件：在 Zotero 标签页内**完整启用 JavaScript** 阅读本地 HTML 附件，同时深度融入 Zotero 原生体验——支持**右侧条目/笔记边栏实时同步**、**同文献多附件原地单标签切换**，以及**无预设对称的同文献 HTML / PDF 分屏对比阅读**。

> **为什么需要这个插件？**
> Zotero 内置的快照阅读器为保证划线批注坐标稳定，默认禁用全部 JavaScript；这在阅读静态网页时很稳妥，但会导致交互式深度研报、Distill 交互论文、SVG 交互图谱、多标签页卡片、`<dialog>` 放大灯箱与动态公式完全失效。本插件让你在 Zotero 内畅享完整 JS 交互，同时与原生 PDF 阅读器和右侧条目/笔记栏无缝衔接。

---

## 系统截图

### 1. 完整 JS 交互阅读 + Zotero 右侧边栏实时同步
原生支持多标签切换、SVG 交互、缩放、页内搜索、同文献附件下拉切换；右侧条目与笔记边栏（`ZoteroContextPane`）随当前文献实时同步，顶部最右侧内置与原生风格一致的**边栏开关按钮**。

![交互式 HTML 阅读器与右侧条目边栏同步](./docs/screenshots/01-interactive-html-sidebar.png)

### 2. 同文献 HTML ↔ HTML 左右分屏对比
在同一标签页内一键分屏对照同一篇文献的两份 HTML 附件（例如左侧阅读原文交互论文、右侧对照深度精读 / 双语典藏版），支持拖拽调比例、左右/上下分屏切换与一键左右互换（`⇄`）。

![同文献 HTML 左右分屏对比阅读](./docs/screenshots/02-compare-html-html.png)

### 3. 原生 PDF 阅读器顶栏无缝集成（纯 PDF 零打扰）
当你正在看一篇 PDF 论文，且该条目下同时挂有 HTML 附件时，原生 PDF 工具栏右侧会自动出现 **`HTML [JS]`** 与 **`◫ Compare HTML`** 两个原生风格按钮；不含 HTML 附件的普通 PDF 论文完全无干扰。

![原生 PDF 阅读器顶栏注入 HTML 与对比按钮](./docs/screenshots/03-native-pdf-toolbar.png)

### 4. 对称的 PDF ↔ HTML 分屏对比阅读（不新增标签页）
在原生 PDF 标签页直接点 **`◫ Compare HTML`**，即可在当前标签原地进入左右分屏：**正在看的 PDF 默认居左**（调用 Zotero 内置 PDF.js 完整渲染），**同文献 HTML 居右**；点 **`⇄`** 可零重载互换左右位置，全程不堆积多余 Tab。

![同文献 PDF 与 HTML 左右分屏对比阅读](./docs/screenshots/04-compare-pdf-html.png)

---

## 核心特性

- **Zotero 标签页内原生运行完整 JS**：采用与 Zotero 官方阅读器一致的 `chrome://` 宿主页 + 全权 `<iframe>` 架构，完整支持 ES6+ JS、交互标签页、`<dialog>` 放大灯箱、交互 SVG 图谱与动态脚本。
- **原生标签栏与右侧边栏深度集成**：
  - 遵循 Zotero「标签页显示方式」偏好并自动兼容云同步重命名，标签标题永不空白；
  - 完整接入 Zotero 右侧条目与笔记边栏（`Info / Abstract / Attachments / Notes / Tags`），工具栏最右侧内置一键**展开/收起边栏按钮（`◫`）**。
- **同文献多附件复用同一标签页（不增 Tab）**：
  - 通过顶部附件下拉框、右侧栏 `Attachments` 列表或文献库双击切换同一文献下的不同附件（HTML ↔ HTML 或 HTML ↔ PDF）时，**原地复用当前标签页**，保持标签栏整洁。
- **同文献附件对称分屏对比（HTML ↔ HTML & PDF ↔ HTML）**：
  - **不做主次预设**：无论你当前正在读的是 **PDF** 还是 **HTML**，发起对比时当前文件自动居左、同文献另一附件居右；
  - **一键直达**：在 HTML 顶栏点 **`Compare`（对比附件）**，或在原生 PDF 顶栏点 **`◫ Compare HTML`**（亦支持标签页与文献库右键菜单）；
  - **完整分屏控制**：中间分隔条可自由拖拽（双击重置 50/50）、支持左右/上下分屏切换（`⬓`）、支持 HTML 与 PDF **零重载左右互换（`⇄`）**、右侧直接调用 Zotero 内置 PDF.js 完整渲染 PDF。
- **轻量阅读工具栏与快捷键**：
  - **↻ 刷新（`⌘R` / `Ctrl+R`）**：修改本地 HTML 后一键从磁盘热重载；
  - **页内搜索（`⌘F` / `Ctrl+F`、`Enter` / `Shift+Enter`）** 与 **缩放（`⌘+` / `⌘−` / `⌘0`）**；
  - **双击 HTML 默认用 JS 模式**（可随时在工具栏开关，不影响 PDF / EPUB 或已配置的外部快照阅读器）；
  - **一键切回原生阅读器（划线批注）** 与 **一键外部浏览器打开**；
  - **外链保护**：点击文档中的 `http(s)://` 外部链接会自动交由系统浏览器打开，不打断当前阅读页。
- **中英文自适应 + 亮/暗色主题自动适配**。

---

## 兼容版本

- **Zotero `8.0` – `11.*`**（已在 **Zotero `10.0.11` / Gecko ESR 140** 完成全链路实测）

---

## 安装方式

### 方式一：通过 GitHub Releases（或 Zotero 插件市场）安装
1. 前往 [Releases](https://github.com/loveychen/zotero-interactive-html-viewer/releases/latest) 下载最新的 `zotero-interactive-html-viewer.xpi`。
2. 在 Zotero 菜单栏打开：**工具（Tools）→ 插件（Plugins）**。
3. 点击右上角 **齿轮图标 ⚙ → Install Plugin From File...** 选择下载好的 `.xpi` 即可立即生效。

### 方式二：本地源码打包
依赖 Python 3 与 Node.js（用于 JS 语法校验）：

```bash
python3 build_xpi.py
# 产物位于 dist/zotero-interactive-html-viewer.xpi 与 dist/update.json
```

---

## 开源协议

[MIT](./LICENSE) © 2026 [loveychen](https://github.com/loveychen)
