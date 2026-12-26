# Zotero Interactive HTML Viewer（交互式 HTML 原生增强阅读器）

[![Zotero 中文社区 · 已收录](https://zotero-chinese.com/badges/listed.svg)](https://zotero-chinese.com/plugins/)
[![Zotero Add-on Market](https://img.shields.io/badge/Zotero-Add--on%20Market-4072E5?logo=zotero&logoColor=white)](https://github.com/syt2/zotero-addons)
[![Release](https://img.shields.io/github/v/release/loveychen/zotero-interactive-html-viewer?logo=github)](https://github.com/loveychen/zotero-interactive-html-viewer/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/loveychen/zotero-interactive-html-viewer/total?logo=github)](https://github.com/loveychen/zotero-interactive-html-viewer/releases)
[![Zotero 8–11](https://img.shields.io/badge/Zotero-8%E2%80%9311-CC2936?logo=zotero&logoColor=white)](https://www.zotero.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)

**直接增强 Zotero 原生阅读器，不再另起炉灶**——在 Zotero 自带的 HTML 快照阅读器中原地启用完整 JavaScript 交互，**100% 保留原生高亮、下划线、批注、左侧标注栏、右侧信息栏与会话恢复**，并在同一标签页内支持 **双原生阅读器分屏对比**（PDF ↔ HTML / HTML ↔ HTML，双侧均可直接做原生标注）。

> 支持 Zotero 8 / 9 / 10 / 11（`strict_min_version: 8.0`，`strict_max_version: 11.*`）。

---

## 为什么升级到 v2.0？

Zotero 原生 HTML/Snapshot 阅读器本身已经非常强大：标注画在独立的 Shadow DOM 覆层上（不会破坏页面 DOM），外层也已通过 `BlockingObserver` 阻断全部 `http://` / `https://` 外联请求。它仅仅通过 `iframe[sandbox]` 和 `script-src` CSP 禁用了脚本执行，导致交互式研报、多 Tab 切换、图表缩放与折叠面板无法响应。

因此，**v2.0 放弃了 v1.x 的独立自定义标签页方案，改为直接原地增强 Zotero 原生阅读器**：

### 核心能力

1. **在 Zotero 原生 Snapshot 阅读器中原地启用 JS（`⚡ JS 已开 / 已关`）**
   - 自动为原生 `SnapshotView` 的 `iframe` 解锁 `allow-scripts` 与本地脚本 CSP，同时保留 Zotero 原生 `BlockingObserver` 离线网络隔离。
   - **完整继承全部原生阅读器能力**：高亮、下划线、便签批注、选区弹窗、左侧大纲/标注列表、右侧信息栏（Info / Notes / Tags / 附件）、深色与护眼主题、朗读、页内搜索与会话恢复。
   - **动态 DOM 标注重绘同步**：内置轻量 `MutationObserver` + `ResizeObserver`，当页面 JS 切换 Tab、展开折叠面板或变更布局时自动重算并重绘原生标注覆层（隐藏 Tab 的高亮自动收起，切回自动对齐恢复）。
   - **单文档一键切换**：点击原生工具栏上的 `⚡ JS 已开 / 已关` 即可原地切换交互模式与静态快照模式，并按附件自动记忆偏好。

2. **同文献多附件单标签页切换（不增加多余 Tab）**
   - 当当前文献拥有多个附件时，在原生 PDF 和 HTML 阅读器工具栏中自动出现同文献附件下拉框。
   - 通过下拉框切换，或在文献库中双击同一文献的其他附件时，均自动复用已有标签页原地切换，保持标签栏清爽。

3. **双原生阅读器分屏对比（`◫ 对比`，仅限同文献附件）**
   - 在任意 PDF 或 HTML 原生标签页点击 `◫ 对比`，在当前标签页内原地挂载**第二个完整的 Zotero 原生阅读器**。
   - **左右双侧皆为真·原生阅读器**：可以在左侧 PDF 与右侧交互式 HTML 之间**双侧同时做 Zotero 原生高亮与批注**。
   - **单条共享原生工具栏 · 自由调宽（`15%–85%`）· 两层跟随滚动控制**：所有 Compare 控件（对照附件切换、对照窗格 JS 开关、单条文献**跟随滚动**开关、`50:50 / 35:65 / 65:35` 比例切换、`⇄` 零重载互换、`⬓` 左右/上下分屏与 `✕` 关闭）全部融入顶部单条全宽原生工具栏，保留 Zotero 原生右侧边栏按钮稳居最右上角。可在 **Zotero 设置 → Interactive HTML Viewer** 中配置全局默认（跟随滚动默认关闭、JS 默认开启），阅读器工具栏按钮仅对当前文献独立覆盖，互不干扰；拖动中线抓手即可顺滑调宽（实时比例浮标、中线轻吸附、双击/方向键微调复位并记忆比例）。

---

## 实机截图

### 1. 原生 HTML 阅读器：完整 JS 交互 + 原生标注工具栏 + 同步右侧边栏
![原生 HTML 阅读器与右侧边栏](docs/screenshots/01-interactive-html-sidebar.png)

### 2. 双原生阅读器分屏：交互式深度精读报告 ↔ 原文标注快照（右侧同时可见绿色高亮与交互按钮）
![双原生阅读器 HTML 对照](docs/screenshots/02-compare-html-html.png)

### 3. 双原生阅读器分屏：原生 PDF ↔ 交互式 HTML（双侧均支持原生高亮与批注）
![双原生阅读器 PDF 与 HTML 对照](docs/screenshots/04-compare-pdf-html.png)

---

## 安装方式

1. 前往 [Releases 页面](https://github.com/loveychen/zotero-interactive-html-viewer/releases/latest) 下载最新的 `zotero-interactive-html-viewer.xpi`。
2. 在 Zotero 中打开 **工具 → 插件**（`Tools → Plugins`）。
3. 点击右上角齿轮图标（`⚙`）→ **Install Plugin From File...** 选择下载的 `.xpi` 完成安装。

插件已接入 GitHub `releases/latest/download/update.json` 自动更新检测。

---

## 安全说明

- 启用 `⚡ JS` 仅允许本地 HTML 附件内的脚本在原生阅读器内容层执行；Zotero 原生 `BlockingObserver` 仍会拦截全部 `http://` / `https://` 外联请求，且 `reader.html` 为非特权 `type="content"` 页面（无法访问 `Zotero` / `Components` / 文件系统）。
- 遇到不信任的外部网页快照时，可随时点击工具栏 `⚡ JS` 按钮一键切回纯静态模式；也可在 Zotero 高级设置（Config Editor）中修改 `extensions.interactiveHtmlViewer.defaultForHtml` 调整默认策略。

---

## 本地构建

```bash
python3 build_xpi.py
```

自动校验清单与 JS 语法，生成 `dist/zotero-interactive-html-viewer.xpi`、根目录 `zotero-interactive-html-viewer.xpi` 与带 SHA-256 的 `dist/update.json`。

## 开源协议

MIT
