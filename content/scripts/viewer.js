/* global Zotero, Services, Components */

(function () {
  const PLUGIN_ID = "interactive-html-viewer@loveychen.github.io";
  const FTL_FILE = "interactive-html-viewer.ftl";
  const ICON_URI = "chrome://interactive-html-viewer/content/icons/icon.svg";
  const READER_HTML_URI = "resource://zotero/reader/reader.html";

  const PREF_JS_DEFAULT = "extensions.interactiveHtmlViewer.defaultForHtml";
  const PREF_JS_OVERRIDES = "extensions.interactiveHtmlViewer.jsOverrides";

  const registeredMenus = [];
  const registeredWindows = new Set();
  const compareSessions = new Map(); // tabID -> session object
  const windowLoadListeners = new Map(); // win -> listener fn
  let originalFileHandlersOpen = null;
  let readerToolbarHandler = null;
  let notifierID = null;

  function isZhLocale() {
    return /^zh/i.test(Zotero.locale || "");
  }

  function getDefaultJsEnabled() {
    try {
      const val = Zotero.Prefs.get(PREF_JS_DEFAULT, true);
      return val === undefined ? true : Boolean(val);
    } catch (e) {
      return true;
    }
  }

  function getJsOverrides() {
    try {
      const raw = Zotero.Prefs.get(PREF_JS_OVERRIDES, true);
      if (typeof raw === "string" && raw.trim()) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          return parsed;
        }
      }
    } catch (e) {
      // ignore corrupt pref
    }
    return {};
  }

  function setJsOverrideForKey(itemKey, enabled) {
    if (!itemKey) return;
    try {
      const overrides = getJsOverrides();
      const def = getDefaultJsEnabled();
      if (Boolean(enabled) === def) {
        delete overrides[itemKey];
      } else {
        overrides[itemKey] = Boolean(enabled);
      }
      Zotero.Prefs.set(PREF_JS_OVERRIDES, JSON.stringify(overrides), true);
    } catch (e) {
      Zotero.logError(e);
    }
  }

  function isJsEnabledForKey(itemKey) {
    const overrides = getJsOverrides();
    if (itemKey && Object.prototype.hasOwnProperty.call(overrides, itemKey)) {
      return Boolean(overrides[itemKey]);
    }
    return getDefaultJsEnabled();
  }

  function isHtmlAttachment(item) {
    if (!item || typeof item.isAttachment !== "function" || !item.isAttachment()) {
      return false;
    }
    if (item.attachmentLinkMode === Zotero.Attachments.LINK_MODE_LINKED_URL) {
      return false;
    }
    const mime = (item.attachmentContentType || "").toLowerCase();
    if (mime === "text/html" || mime === "application/xhtml+xml") {
      return true;
    }
    const name = (item.attachmentFilename || "").toLowerCase();
    return name.endsWith(".html") || name.endsWith(".htm");
  }

  function isPdfAttachment(item) {
    if (!item || typeof item.isAttachment !== "function" || !item.isAttachment()) {
      return false;
    }
    if (item.attachmentLinkMode === Zotero.Attachments.LINK_MODE_LINKED_URL) {
      return false;
    }
    const mime = (item.attachmentContentType || "").toLowerCase();
    if (mime === "application/pdf") {
      return true;
    }
    const name = (item.attachmentFilename || "").toLowerCase();
    return name.endsWith(".pdf");
  }

  function isEpubAttachment(item) {
    if (!item || typeof item.isAttachment !== "function" || !item.isAttachment()) {
      return false;
    }
    if (item.attachmentLinkMode === Zotero.Attachments.LINK_MODE_LINKED_URL) {
      return false;
    }
    const mime = (item.attachmentContentType || "").toLowerCase();
    const name = (item.attachmentFilename || "").toLowerCase();
    return mime === "application/epub+zip" || name.endsWith(".epub");
  }

  function getAttachmentKind(item) {
    if (!item) return "FILE";
    if (item.attachmentLinkMode === Zotero.Attachments.LINK_MODE_LINKED_URL) return "URL";
    if (isPdfAttachment(item)) return "PDF";
    if (isHtmlAttachment(item)) return "HTML";
    if (isEpubAttachment(item)) return "EPUB";
    return "FILE";
  }

  function isReaderSupportedAttachment(item) {
    return Boolean(
      item &&
        !item.deleted &&
        typeof item.isAttachment === "function" &&
        item.isAttachment() &&
        item.attachmentLinkMode !== Zotero.Attachments.LINK_MODE_LINKED_URL &&
        Boolean(item.attachmentReaderType)
    );
  }

  function getSiblingAttachments(attachment) {
    if (!attachment || !attachment.parentItem) {
      return [];
    }
    const attIDs = attachment.parentItem.getAttachments() || [];
    if (attIDs.length < 2) {
      return [];
    }
    return Zotero.Items.get(attIDs)
      .filter((a) => a && !a.deleted)
      .map((a) => ({
        item: a,
        id: a.id,
        key: a.key,
        kind: getAttachmentKind(a),
        title: a.getField("title") || a.attachmentFilename || `#${a.id}`,
        current: a.id === attachment.id,
        comparable: isReaderSupportedAttachment(a),
      }));
  }

  function getComparableSiblingAttachments(attachment) {
    return getSiblingAttachments(attachment).filter(
      (s) => !s.current && s.comparable
    );
  }

  function pickDefaultCompareSibling(currentAtt) {
    const siblings = getComparableSiblingAttachments(currentAtt);
    if (siblings.length === 0) return null;
    const curIsHtml = isHtmlAttachment(currentAtt);
    siblings.sort((a, b) => {
      // Cross-format pairing preferred first (PDF <-> HTML), then newest
      const aScore = curIsHtml
        ? a.kind === "PDF"
          ? 0
          : a.kind === "HTML"
            ? 1
            : 2
        : a.kind === "HTML"
          ? 0
          : a.kind === "PDF"
            ? 1
            : 2;
      const bScore = curIsHtml
        ? b.kind === "PDF"
          ? 0
          : b.kind === "HTML"
            ? 1
            : 2
        : b.kind === "HTML"
          ? 0
          : b.kind === "PDF"
            ? 1
            : 2;
      if (aScore !== bScore) return aScore - bScore;
      return (b.item.dateAdded || "").localeCompare(a.item.dateAdded || "");
    });
    return siblings[0].item;
  }

  function findComparePairFromSelection(items) {
    if (!Array.isArray(items) || items.length !== 1 || !items[0]) return null;
    const single = items[0];
    if (typeof single.isAttachment === "function" && single.isAttachment()) {
      if (!isReaderSupportedAttachment(single)) return null;
      const sibling = pickDefaultCompareSibling(single);
      if (!sibling) return null;
      return { primaryAtt: single, compareAtt: sibling };
    }
    if (typeof single.isRegularItem === "function" && single.isRegularItem()) {
      const atts = Zotero.Items.get(single.getAttachments() || []).filter(
        isReaderSupportedAttachment
      );
      if (atts.length < 2) return null;
      // Prefer PDF + HTML pair if present, otherwise first two supported attachments
      const pdf = atts.find(isPdfAttachment);
      const html = atts.find(isHtmlAttachment);
      if (pdf && html) {
        return { primaryAtt: pdf, compareAtt: html };
      }
      return { primaryAtt: atts[0], compareAtt: atts[1] };
    }
    return null;
  }

  function findHtmlAttachment(items) {
    if (!Array.isArray(items) || items.length === 0) return null;
    const valid = items.filter(Boolean);
    for (const item of valid) {
      if (isHtmlAttachment(item)) return item;
    }
    if (valid.length === 1) {
      const single = valid[0];
      if (typeof single.isRegularItem === "function" && single.isRegularItem()) {
        const atts = Zotero.Items.get(single.getAttachments() || []).filter(isHtmlAttachment);
        return atts[0] || null;
      }
      if (
        typeof single.isAttachment === "function" &&
        single.isAttachment() &&
        single.parentItem &&
        typeof single.parentItem.isRegularItem === "function" &&
        single.parentItem.isRegularItem()
      ) {
        const atts = Zotero.Items.get(single.parentItem.getAttachments() || []).filter(
          isHtmlAttachment
        );
        return atts[0] || null;
      }
    }
    return null;
  }

  // =========================================================================
  // 1. Content-Realm Patch for Zotero Native Snapshot Reader (reader.html)
  //    - Unlocks sandbox="allow-scripts" + local-only script-src CSP
  //    - Keeps Zotero's native Shadow DOM annotations, toolbar, sidebars, &
  //      BlockingObserver (which blocks all external http/https requests)
  //    - Syncs dynamic DOM mutations (tabs, accordions, details) back to
  //      DOMView._renderAnnotations() so highlights stay pixel-aligned
  // =========================================================================

  function buildReaderPatchScript(defaultEnabled, overridesMap) {
    const cfgJson = JSON.stringify({
      defaultEnabled: Boolean(defaultEnabled),
      overrides: overridesMap || {},
    });
    return `(function () {
  if (window.__ihvPatched) return;
  window.__ihvPatched = true;

  var cfg = ${cfgJson};
  window.__ihvDefaultEnabled = Boolean(cfg.defaultEnabled);
  window.__ihvOverrides = cfg.overrides || {};
  window.__ihvJsEnabled = window.__ihvDefaultEnabled;
  window.__ihvCurrentKey = null;
  window.__ihvInternalReader = null;

  function resolveJsEnabled(itemKey) {
    if (itemKey && Object.prototype.hasOwnProperty.call(window.__ihvOverrides, itemKey)) {
      return Boolean(window.__ihvOverrides[itemKey]);
    }
    return Boolean(window.__ihvDefaultEnabled);
  }

  window.__ihvUpdateConfig = function (defaultEnabled, overrides) {
    window.__ihvDefaultEnabled = Boolean(defaultEnabled);
    if (overrides && typeof overrides === "object") {
      window.__ihvOverrides = overrides;
    }
    if (window.__ihvCurrentKey) {
      window.__ihvJsEnabled = resolveJsEnabled(window.__ihvCurrentKey);
    }
  };

  window.__ihvSetJsEnabled = function (enabled, itemKey) {
    if (itemKey) {
      window.__ihvCurrentKey = itemKey;
      window.__ihvOverrides[itemKey] = Boolean(enabled);
    }
    window.__ihvJsEnabled = Boolean(enabled);
  };

  window.__ihvBindInternalReader = function (internalReader, itemKey, enabled) {
    if (internalReader) {
      window.__ihvInternalReader = internalReader;
    }
    if (itemKey) {
      window.__ihvCurrentKey = itemKey;
    }
    if (typeof enabled === "boolean") {
      window.__ihvJsEnabled = enabled;
    }
  };

  function rewriteCspForJs(csp) {
    var s = String(csp || "");
    var allowed = "script-src 'unsafe-inline' 'unsafe-eval' zotero: blob: data:";
    if (/script-src\\s+[^;]*/i.test(s)) {
      return s.replace(/script-src\\s+[^;]*/i, allowed);
    }
    return s ? s + "; " + allowed : allowed;
  }

  function rewriteSrcdocForJs(html) {
    var str = String(html || "");
    return str.replace(
      /<meta\\b[^>]*http-equiv\\s*=\\s*["']?Content-Security-Policy["']?[^>]*>/i,
      function (tag) {
        return tag.replace(/content\\s*=\\s*(["'])([\\s\\S]*?)\\1/i, function (m, q, val) {
          return "content=" + q + rewriteCspForJs(val) + q;
        });
      }
    );
  }

  function isSnapshotViewIframe(el) {
    try {
      if (!el || el.tagName !== "IFRAME") return false;
      var sb = el.sandbox;
      if (!sb) return false;
      // DOMView sets both allow-same-origin and allow-modals (FootnotePopup only sets allow-same-origin)
      return sb.contains("allow-same-origin") && sb.contains("allow-modals");
    } catch (e) {
      return false;
    }
  }

  function findViewsForIframe(iframe) {
    var out = [];
    var r = window.__ihvInternalReader;
    if (!r) return out;
    if (r._primaryView && r._primaryView._iframe === iframe) {
      out.push(r._primaryView);
    }
    if (r._secondaryView && r._secondaryView._iframe === iframe) {
      out.push(r._secondaryView);
    }
    return out;
  }

  function attachDynamicAnnotationSync(iframe) {
    if (!iframe || iframe.__ihvSyncAttached) return;
    iframe.__ihvSyncAttached = true;

    iframe.addEventListener("load", function () {
      try {
        var doc = iframe.contentDocument;
        var win = iframe.contentWindow;
        if (!doc || !doc.body || !win) return;

        var timer = null;
        var scheduled = false;

        function refreshAnnotations() {
          timer = null;
          scheduled = false;
          try {
            var views = findViewsForIframe(iframe);
            for (var i = 0; i < views.length; i++) {
              var v = views[i];
              if (!v || typeof v._renderAnnotations !== "function") continue;
              if (v._displayedAnnotationCache && typeof v._displayedAnnotationCache === "object") {
                v._displayedAnnotationCache = new WeakMap();
              }
              if (v._boundingPageRectCache && typeof v._boundingPageRectCache === "object") {
                v._boundingPageRectCache = new WeakMap();
              }
              v._renderAnnotations();
            }
          } catch (e) {
            // ignore transient layout errors
          }
        }

        function scheduleRefresh() {
          if (scheduled) return;
          scheduled = true;
          if (timer) clearTimeout(timer);
          timer = setTimeout(function () {
            if (typeof win.requestAnimationFrame === "function") {
              win.requestAnimationFrame(refreshAnnotations);
            } else {
              refreshAnnotations();
            }
          }, 55);
        }

        function isInsideAnnotationOverlay(node) {
          var cur = node;
          while (cur) {
            if (cur.id === "annotation-overlay") return true;
            cur = cur.parentNode || cur.host;
          }
          return false;
        }

        var mo = new win.MutationObserver(function (mutations) {
          for (var i = 0; i < mutations.length; i++) {
            var m = mutations[i];
            if (!isInsideAnnotationOverlay(m.target)) {
              scheduleRefresh();
              return;
            }
          }
        });

        mo.observe(doc.body, {
          attributes: true,
          attributeFilter: [
            "class",
            "style",
            "hidden",
            "open",
            "aria-hidden",
            "aria-expanded",
            "aria-selected",
          ],
          childList: true,
          subtree: true,
        });

        if (typeof win.ResizeObserver === "function") {
          var ro = new win.ResizeObserver(function () {
            scheduleRefresh();
          });
          ro.observe(doc.body);
        }

        // Prevent DOMView._handleClick from overriding JS-handled '#' / 'javascript:' links
        // when page JS already called event.preventDefault()
        doc.addEventListener("click", function (ev) {
          var a = ev.target && ev.target.closest ? ev.target.closest("a") : null;
          if (!a) return;
          var href = (a.getAttribute("href") || "").trim();
          if (ev.defaultPrevented && (!href || href === "#" || /^javascript:/i.test(href))) {
            ev.stopPropagation();
          }
        }, false);
      } catch (e) {
        // ignore
      }
    });
  }

  // Wrap HTMLIFrameElement.prototype.setAttribute for 'csp'
  var origSetAttr = HTMLIFrameElement.prototype.setAttribute;
  HTMLIFrameElement.prototype.setAttribute = function (name, value) {
    if (
      window.__ihvJsEnabled &&
      String(name).toLowerCase() === "csp" &&
      isSnapshotViewIframe(this)
    ) {
      try {
        this.sandbox.add("allow-scripts");
      } catch (e) {}
      return origSetAttr.call(this, name, rewriteCspForJs(value));
    }
    return origSetAttr.call(this, name, value);
  };

  // Wrap HTMLIFrameElement.prototype.srcdoc setter
  var srcdocDesc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "srcdoc");
  if (srcdocDesc && typeof srcdocDesc.set === "function") {
    Object.defineProperty(HTMLIFrameElement.prototype, "srcdoc", {
      configurable: true,
      enumerable: srcdocDesc.enumerable,
      get: srcdocDesc.get,
      set: function (val) {
        if (window.__ihvJsEnabled && isSnapshotViewIframe(this)) {
          try {
            this.sandbox.add("allow-scripts");
          } catch (e) {}
          try {
            var curCsp = this.getAttribute("csp");
            if (curCsp) {
              origSetAttr.call(this, "csp", rewriteCspForJs(curCsp));
            }
          } catch (e) {}
          attachDynamicAnnotationSync(this);
          return srcdocDesc.set.call(this, rewriteSrcdocForJs(val));
        }
        return srcdocDesc.set.call(this, val);
      },
    });
  }

  // Wrap window.createReader to capture _internalReader and resolve per-item JS toggle
  if (typeof window.createReader === "function") {
    var origCreateReader = window.createReader;
    window.createReader = function (options) {
      try {
        if (options && options.type === "snapshot") {
          var url = options.data && options.data.url ? String(options.data.url) : "";
          var m = url.match(/\\/items\\/([A-Z0-9]+)\\/?/i);
          var key = m ? m[1] : null;
          window.__ihvCurrentKey = key;
          window.__ihvJsEnabled = resolveJsEnabled(key);
        } else {
          window.__ihvJsEnabled = false;
        }
      } catch (e) {}
      var reader = origCreateReader.apply(this, arguments);
      window.__ihvInternalReader = reader;
      return reader;
    };
  }
})();`;
  }

  function injectReaderPatchIntoDocument(doc) {
    if (!doc || !doc.defaultView) return false;
    const win = doc.defaultView;
    const unwrapped = win.wrappedJSObject || win;
    if (unwrapped.__ihvPatched) {
      try {
        if (typeof unwrapped.__ihvUpdateConfig === "function") {
          unwrapped.__ihvUpdateConfig(
            getDefaultJsEnabled(),
            Components.utils.cloneInto(getJsOverrides(), win)
          );
        }
      } catch (e) {
        // ignore
      }
      return false;
    }
    const script = doc.createElement("script");
    script.textContent = buildReaderPatchScript(
      getDefaultJsEnabled(),
      getJsOverrides()
    );
    (doc.head || doc.documentElement).appendChild(script);
    script.remove();
    return true;
  }

  function upgradeExistingSnapshotReaders() {
    const readers = (Zotero.Reader && Zotero.Reader._readers) || [];
    for (const reader of readers) {
      try {
        if (!reader || reader._type !== "snapshot") continue;
        const rWin = reader._iframeWindow;
        const rDoc = rWin && rWin.document;
        if (!rDoc) continue;
        const item = reader.itemID ? Zotero.Items.get(reader.itemID) : null;
        const itemKey = item ? item.key : null;
        const shouldEnable = isJsEnabledForKey(itemKey);
        const freshlyInjected = injectReaderPatchIntoDocument(rDoc);
        const unwrapped = rWin.wrappedJSObject || rWin;
        if (typeof unwrapped.__ihvBindInternalReader === "function") {
          unwrapped.__ihvBindInternalReader(
            reader._internalReader,
            itemKey,
            shouldEnable
          );
        }
        if (freshlyInjected && shouldEnable && typeof reader.reload === "function") {
          reader.reload().catch((e) => Zotero.logError(e));
        }
      } catch (e) {
        Zotero.logError(e);
      }
    }
  }

  async function toggleReaderJsMode(reader, btnEl) {
    if (!reader || reader._type !== "snapshot") return;
    const item = reader.itemID ? Zotero.Items.get(reader.itemID) : null;
    const itemKey = item ? item.key : null;
    const rWin = reader._iframeWindow;
    const rDoc = rWin && rWin.document;
    if (!rWin || !rDoc) return;

    injectReaderPatchIntoDocument(rDoc);
    const unwrapped = rWin.wrappedJSObject || rWin;
    const currentlyEnabled = Boolean(unwrapped.__ihvJsEnabled);
    const nextEnabled = !currentlyEnabled;

    if (itemKey) {
      setJsOverrideForKey(itemKey, nextEnabled);
    }
    if (typeof unwrapped.__ihvBindInternalReader === "function") {
      unwrapped.__ihvBindInternalReader(reader._internalReader, itemKey, nextEnabled);
    } else if (typeof unwrapped.__ihvSetJsEnabled === "function") {
      unwrapped.__ihvSetJsEnabled(nextEnabled, itemKey);
    }

    if (btnEl) {
      updateJsToggleButtonVisual(btnEl, nextEnabled);
    }

    if (typeof reader.reload === "function") {
      await reader.reload();
    }
  }

  function updateJsToggleButtonVisual(btn, enabled) {
    if (!btn) return;
    const isZh = isZhLocale();
    btn.setAttribute("aria-pressed", enabled ? "true" : "false");
    btn.textContent = enabled
      ? isZh
        ? "⚡ JS 已开"
        : "⚡ JS On"
      : isZh
        ? "JS 已关"
        : "JS Off";
    btn.title = enabled
      ? isZh
        ? "当前已在原生阅读器中启用 JavaScript（保留全部原生高亮与批注，外联网络已隔离）。点击切换为静态快照模式。"
        : "JavaScript is enabled inside Zotero's native reader (full annotations preserved, external network blocked). Click to switch to static snapshot mode."
      : isZh
        ? "当前为原生静态快照模式（脚本已禁用）。点击在原生阅读器中启用 JavaScript 交互。"
        : "Static snapshot mode (scripts disabled). Click to enable interactive JavaScript inside Zotero's native reader.";
    btn.style.background = enabled ? "var(--accent-blue, #2563eb)" : "";
    btn.style.color = enabled ? "#ffffff" : "";
    btn.style.borderColor = enabled ? "transparent" : "";
  }

  // =========================================================================
  // 2. Single-Tab Sibling Attachment Switching (Zero Extra Tabs)
  // =========================================================================

  async function switchReaderToSiblingInPlace(reader, targetAttId) {
    if (!reader || !targetAttId || reader.itemID === targetAttId) return;
    const mainWin =
      reader._window && reader._window.Zotero_Tabs
        ? reader._window
        : Zotero.getMainWindow();
    const targetItem = await Zotero.Items.getAsync(targetAttId);
    if (!targetItem || targetItem.deleted) return;

    if (!mainWin || !mainWin.Zotero_Tabs) {
      await Zotero.FileHandlers.open(targetItem);
      return;
    }

    const tabs = mainWin.Zotero_Tabs;
    const oldTabID = reader.tabID;

    // Close any open compare pane on oldTabID first
    if (oldTabID && compareSessions.has(oldTabID)) {
      closeCompareSession(oldTabID);
    }

    // If target already has an open tab, just select it and close the old sibling tab
    const existingTab = (tabs._tabs || []).find(
      (t) => t.data && t.data.itemID === targetItem.id && t.id !== oldTabID
    );
    if (existingTab) {
      tabs.select(existingTab.id);
      if (oldTabID) {
        try {
          tabs.close(oldTabID);
        } catch (e) {
          Zotero.logError(e);
        }
      }
      return;
    }

    // Open target right next to current tab, then close the old tab seamlessly
    const oldIdx = (tabs._tabs || []).findIndex((t) => t.id === oldTabID);
    if (targetItem.attachmentReaderType) {
      await Zotero.Reader.open(targetItem.id, undefined, {
        tabIndex: oldIdx >= 0 ? oldIdx + 1 : undefined,
      });
    } else {
      await Zotero.FileHandlers.open(targetItem, { window: mainWin });
    }

    if (oldTabID) {
      try {
        tabs.close(oldTabID);
      } catch (e) {
        Zotero.logError(e);
      }
    }
  }

  // =========================================================================
  // 3. Dual-Native-Reader Split-Screen Compare (Same-Item Siblings Only)
  //    - Left pane: untouched primary native ReaderTab (zero reload!)
  //    - Right pane: full EmbeddedCompareReader extends ReaderInstance
  //      (supports native highlights, underlines, notes, left sidebar, & JS!)
  //    - Symmetric: works equally starting from PDF or HTML; ⇄ swaps visually
  // =========================================================================

  let CachedEmbeddedCompareReaderClass = null;

  function getEmbeddedCompareReaderClass(primaryReader) {
    if (CachedEmbeddedCompareReaderClass) {
      return CachedEmbeddedCompareReaderClass;
    }
    const readerTabProto = Object.getPrototypeOf(primaryReader);
    const readerInstanceProto = Object.getPrototypeOf(readerTabProto);
    const ReaderInstanceCtor = readerInstanceProto && readerInstanceProto.constructor;
    if (typeof ReaderInstanceCtor !== "function") {
      throw new Error("Could not resolve Zotero ReaderInstance base class");
    }

    class EmbeddedCompareReader extends ReaderInstanceCtor {
      constructor(options) {
        super(options);
        this._ihvIsComparePane = true;
        this._primaryTabID = options.primaryTabID;
        this._window = options.window;
        this._iframe = options.iframe;
        this._popupset = options.popupset;
        this._sidebarWidth = options.sidebarWidth || 220;
        this._sidebarOpen = false;
        this._contextPaneOpen = false;
        this._bottomPlaceholderHeight = 0;
        this._showContextPaneToggle = false;
        this._onToggleSidebarCallback = () => {};
        this._onChangeSidebarWidthCallback = () => {};
        this._primaryReaderRef = options.primaryReader || null;

        this._handleCompareLoad = (event) => {
          try {
            if (
              this._iframe &&
              this._iframe.contentWindow &&
              this._iframe.contentWindow.document === event.target
            ) {
              this._window.removeEventListener(
                "DOMContentLoaded",
                this._handleCompareLoad
              );
              this._iframeWindow = this._iframe.contentWindow;
              this._iframeWindow.addEventListener("error", (ev) =>
                Zotero.logError(ev.error)
              );
              if (typeof this._wrapConsole === "function") {
                this._wrapConsole();
              }
              if (typeof this._handleReaderTextboxContextMenuOpen === "function") {
                this._iframe.addEventListener(
                  "contextmenu",
                  this._handleReaderTextboxContextMenuOpen
                );
              }
            }
          } catch (e) {
            Zotero.logError(e);
          }
        };

        this._window.addEventListener("DOMContentLoaded", this._handleCompareLoad);

        // If browser already finished loading before listener was attached
        try {
          if (
            this._iframe.contentWindow &&
            this._iframe.contentDocument &&
            this._iframe.contentDocument.readyState !== "loading" &&
            String(this._iframe.contentDocument.URL || "").startsWith(READER_HTML_URI)
          ) {
            this._window.removeEventListener(
              "DOMContentLoaded",
              this._handleCompareLoad
            );
            this._iframeWindow = this._iframe.contentWindow;
          }
        } catch (e) {
          // wait for DOMContentLoaded
        }

        this._open({ preview: false }).catch((e) => Zotero.logError(e));
      }

      updateTitle() {}
      _setTitleValue() {}

      _addToNote(annotations) {
        try {
          if (
            this._primaryReaderRef &&
            typeof this._primaryReaderRef._addToNote === "function"
          ) {
            const mapped = annotations.map((x) => ({
              ...x,
              attachmentItemID: this._item.id,
            }));
            if (!this._window.ZoteroContextPane) return;
            const noteEditor = this._window.ZoteroContextPane.activeEditor;
            if (!noteEditor) return;
            const editorInstance = noteEditor.getCurrentInstance();
            if (!editorInstance) return;
            editorInstance.insertAnnotations(mapped);
          }
        } catch (e) {
          Zotero.logError(e);
        }
      }

      uninit() {
        this._isTabClosed = true;
        try {
          if (this._window && this._handleCompareLoad) {
            this._window.removeEventListener(
              "DOMContentLoaded",
              this._handleCompareLoad
            );
          }
        } catch (e) {
          // ignore
        }
        try {
          if (this._blockingObserver) {
            this._blockingObserver.dispose();
            this._blockingObserver = null;
          }
        } catch (e) {
          // ignore
        }
        super.uninit();
      }
    }

    CachedEmbeddedCompareReaderClass = EmbeddedCompareReader;
    return CachedEmbeddedCompareReaderClass;
  }

  function updateCompareButtonState(primaryReader, isOpen) {
    try {
      const rDoc =
        primaryReader &&
        primaryReader._iframeWindow &&
        primaryReader._iframeWindow.document;
      if (!rDoc) return;
      const btn = rDoc.querySelector(".ihv-btn-compare");
      if (btn) {
        btn.setAttribute("aria-pressed", isOpen ? "true" : "false");
        btn.style.background = isOpen ? "var(--accent-blue, #2563eb)" : "";
        btn.style.color = isOpen ? "#ffffff" : "";
      }
      // Hide sibling dropdown on the narrowed left pane while compare header is visible
      const switcher = rDoc.querySelector(".ihv-att-switcher");
      if (switcher) {
        switcher.style.display = isOpen ? "none" : "";
      }
    } catch (e) {
      // ignore
    }
  }

  function applyCompareLayout(session) {
    if (!session) return;
    const {
      tabContainer,
      primaryBrowser,
      resizer,
      comparePane,
      orientation,
      swapped,
      ratio,
    } = session;
    const isVert = orientation === "vertical";

    tabContainer.style.display = "flex";
    tabContainer.style.flexDirection = isVert ? "column" : "row";
    tabContainer.style.alignItems = "stretch";
    tabContainer.style.overflow = "hidden";

    const pct = Math.max(20, Math.min(80, ratio || 50));
    primaryBrowser.style.minWidth = isVert ? "" : "240px";
    primaryBrowser.style.minHeight = isVert ? "180px" : "";
    primaryBrowser.style.order = swapped ? "3" : "1";
    primaryBrowser.style.flex = swapped
      ? "1 1 0%"
      : `0 0 calc(${pct}% - 3px)`;

    resizer.style.order = "2";
    resizer.style.flex = "0 0 6px";
    resizer.style.cursor = isVert ? "row-resize" : "col-resize";
    resizer.style.background = "var(--fill-quinary, rgba(128,128,128,0.18))";
    resizer.style.borderLeft = isVert ? "none" : "1px solid var(--material-panedivider, rgba(128,128,128,0.28))";
    resizer.style.borderRight = isVert ? "none" : "1px solid var(--material-panedivider, rgba(128,128,128,0.28))";
    resizer.style.borderTop = isVert ? "1px solid var(--material-panedivider, rgba(128,128,128,0.28))" : "none";
    resizer.style.borderBottom = isVert ? "1px solid var(--material-panedivider, rgba(128,128,128,0.28))" : "none";

    comparePane.style.order = swapped ? "1" : "3";
    comparePane.style.flex = swapped
      ? `0 0 calc(${pct}% - 3px)`
      : "1 1 0%";
    comparePane.style.minWidth = isVert ? "" : "240px";
    comparePane.style.minHeight = isVert ? "180px" : "";
  }

  function mountCompareAttachmentInSession(session, compareAtt) {
    if (!session || !compareAtt) return;
    const { primaryReader, mainWin, compareBody, tabID } = session;

    // Tear down any previous embedded compare reader cleanly
    if (session.compareReader) {
      try {
        session.compareReader.uninit();
      } catch (e) {
        Zotero.logError(e);
      }
      session.compareReader = null;
    }
    while (compareBody.firstChild) {
      compareBody.firstChild.remove();
    }

    const doc = mainWin.document;
    const browser = doc.createXULElement("browser");
    browser.setAttribute("class", "reader ihv-compare-browser");
    browser.setAttribute("flex", "1");
    browser.setAttribute("type", "content");
    browser.setAttribute("transparent", "true");
    browser.style.cssText = "flex:1 1 0%;width:100%;height:100%;min-width:0;min-height:0;border:0;";
    browser.setAttribute("src", READER_HTML_URI);
    compareBody.appendChild(browser);

    const popupset = doc.createXULElement("popupset");
    compareBody.appendChild(popupset);

    browser.setAttribute("tooltip", "html-tooltip");

    const EmbeddedCompareReader = getEmbeddedCompareReaderClass(primaryReader);
    const compareReader = new EmbeddedCompareReader({
      item: compareAtt,
      iframe: browser,
      window: mainWin,
      popupset,
      primaryTabID: tabID,
      primaryReader,
      sidebarWidth: 220,
    });

    session.compareAttachment = compareAtt;
    session.compareReader = compareReader;

    if (session.selectEl) {
      session.selectEl.value = String(compareAtt.id);
    }
  }

  function openCompareSession(primaryReader, compareAtt, opts) {
    if (!primaryReader || !primaryReader.tabID || !primaryReader._tabContainer) {
      return;
    }
    const tabID = primaryReader.tabID;
    const mainWin = primaryReader._window || Zotero.getMainWindow();
    const primaryAtt = Zotero.Items.get(primaryReader.itemID);
    if (!primaryAtt || !mainWin) return;

    const chosenCompare = compareAtt || pickDefaultCompareSibling(primaryAtt);
    if (!chosenCompare) return;

    // If session already open on this tab, just switch compare attachment or swap
    if (compareSessions.has(tabID)) {
      const existing = compareSessions.get(tabID);
      if (existing.compareAttachment && existing.compareAttachment.id !== chosenCompare.id) {
        mountCompareAttachmentInSession(existing, chosenCompare);
      }
      if (opts && typeof opts.swapped === "boolean") {
        existing.swapped = opts.swapped;
        applyCompareLayout(existing);
      }
      return;
    }

    const tabContainer = primaryReader._tabContainer;
    const primaryBrowser = primaryReader._iframe;
    if (!tabContainer || !primaryBrowser) return;

    const doc = mainWin.document;
    const isZh = isZhLocale();

    // Save original inline styles to restore cleanly on close
    const savedStyles = {
      containerDisplay: tabContainer.style.display,
      containerFlexDirection: tabContainer.style.flexDirection,
      containerAlignItems: tabContainer.style.alignItems,
      containerOverflow: tabContainer.style.overflow,
      primaryOrder: primaryBrowser.style.order,
      primaryFlex: primaryBrowser.style.flex,
      primaryMinWidth: primaryBrowser.style.minWidth,
      primaryMinHeight: primaryBrowser.style.minHeight,
    };

    const resizer = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
    resizer.className = "ihv-compare-resizer";
    resizer.title = isZh
      ? "拖动调整分屏比例（双击恢复 50/50）"
      : "Drag to resize split (double-click to reset 50/50)";

    const comparePane = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
    comparePane.className = "ihv-compare-pane";
    comparePane.style.cssText =
      "display:flex;flex-direction:column;overflow:hidden;min-width:0;min-height:0;background:var(--material-background, #ffffff);";

    // Slim native-styled compare header strip
    const header = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
    header.className = "ihv-compare-header";
    header.style.cssText =
      "display:flex;align-items:center;gap:6px;height:30px;padding:0 8px;flex:0 0 auto;border-bottom:1px solid var(--material-panedivider, rgba(128,128,128,0.28));background:var(--material-toolbar, #f5f5f7);color:var(--fill-primary, #1f2328);font-size:12px;";

    const badge = doc.createElementNS("http://www.w3.org/1999/xhtml", "span");
    badge.textContent = isZh ? "◫ 对比阅读" : "◫ Compare";
    badge.style.cssText =
      "font-weight:600;font-size:11.5px;white-space:nowrap;opacity:0.85;";
    header.appendChild(badge);

    const selectEl = doc.createElementNS("http://www.w3.org/1999/xhtml", "select");
    selectEl.className = "ihv-compare-select";
    selectEl.style.cssText =
      "flex:1 1 auto;min-width:100px;max-width:340px;height:22px;font-size:11.5px;border-radius:4px;border:1px solid var(--material-panedivider, rgba(128,128,128,0.35));background:var(--material-background, #ffffff);color:inherit;padding:0 6px;";
    const comparableSiblings = getComparableSiblingAttachments(primaryAtt);
    for (const s of comparableSiblings) {
      const opt = doc.createElementNS("http://www.w3.org/1999/xhtml", "option");
      opt.value = String(s.id);
      opt.textContent = `[${s.kind}] ${s.title}`;
      if (s.id === chosenCompare.id) opt.selected = true;
      selectEl.appendChild(opt);
    }
    header.appendChild(selectEl);

    const spacer = doc.createElementNS("http://www.w3.org/1999/xhtml", "span");
    spacer.style.cssText = "flex:1 1 auto;";
    header.appendChild(spacer);

    const makeHdrBtn = (label, titleText, onClick) => {
      const btn = doc.createElementNS("http://www.w3.org/1999/xhtml", "button");
      btn.type = "button";
      btn.textContent = label;
      btn.title = titleText;
      btn.style.cssText =
        "min-width:24px;height:22px;padding:0 6px;font-size:13px;line-height:1;border-radius:4px;border:1px solid var(--material-panedivider, rgba(128,128,128,0.32));background:var(--material-background, #ffffff);color:inherit;cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;justify-content:center;";
      btn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        onClick();
      });
      return btn;
    };

    const session = {
      tabID,
      mainWin,
      primaryReader,
      tabContainer,
      primaryBrowser,
      resizer,
      comparePane,
      compareBody: null,
      selectEl,
      compareAttachment: null,
      compareReader: null,
      orientation: "horizontal",
      swapped: Boolean(opts && opts.swapped),
      ratio: 50,
      savedStyles,
    };

    const btnSwap = makeHdrBtn(
      "⇄",
      isZh ? "左右/上下位置互换（不重载）" : "Swap panes (zero reload)",
      () => {
        session.swapped = !session.swapped;
        applyCompareLayout(session);
      }
    );
    header.appendChild(btnSwap);

    const btnOrient = makeHdrBtn(
      "⬓",
      isZh ? "切换左右 / 上下分屏" : "Toggle horizontal / vertical split",
      () => {
        session.orientation =
          session.orientation === "horizontal" ? "vertical" : "horizontal";
        applyCompareLayout(session);
      }
    );
    header.appendChild(btnOrient);

    const btnClose = makeHdrBtn(
      "✕",
      isZh ? "关闭对比分屏" : "Close compare split",
      () => closeCompareSession(tabID)
    );
    header.appendChild(btnClose);

    comparePane.appendChild(header);

    const compareBody = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
    compareBody.className = "ihv-compare-body";
    compareBody.style.cssText =
      "display:flex;flex:1 1 0%;min-width:0;min-height:0;overflow:hidden;position:relative;";
    comparePane.appendChild(compareBody);
    session.compareBody = compareBody;

    selectEl.addEventListener("change", async () => {
      const targetId = Number(selectEl.value);
      if (!targetId) return;
      const att = await Zotero.Items.getAsync(targetId);
      if (att && !att.deleted) {
        mountCompareAttachmentInSession(session, att);
      }
    });

    // Drag-to-resize splitter (with pointer overlay so iframes don't swallow mousemove)
    resizer.addEventListener("dblclick", () => {
      session.ratio = 50;
      applyCompareLayout(session);
    });

    resizer.addEventListener("mousedown", (downEv) => {
      if (downEv.button !== 0) return;
      downEv.preventDefault();
      const isVert = session.orientation === "vertical";
      const rect = tabContainer.getBoundingClientRect();
      const total = isVert ? rect.height : rect.width;
      if (!total) return;

      // Temporary drag shield above both browsers so pointer moves stay smooth
      const shield = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
      shield.style.cssText = `position:fixed;inset:0;z-index:99999;cursor:${
        isVert ? "row-resize" : "col-resize"
      };`;
      doc.documentElement.appendChild(shield);

      const onMove = (moveEv) => {
        const pos = isVert
          ? moveEv.clientY - rect.top
          : moveEv.clientX - rect.left;
        session.ratio = Math.max(20, Math.min(80, (pos / total) * 100));
        applyCompareLayout(session);
      };
      const onUp = () => {
        mainWin.removeEventListener("mousemove", onMove, true);
        mainWin.removeEventListener("mouseup", onUp, true);
        shield.remove();
      };
      mainWin.addEventListener("mousemove", onMove, true);
      mainWin.addEventListener("mouseup", onUp, true);
    });

    tabContainer.appendChild(resizer);
    tabContainer.appendChild(comparePane);
    compareSessions.set(tabID, session);

    applyCompareLayout(session);
    updateCompareButtonState(primaryReader, true);
    mountCompareAttachmentInSession(session, chosenCompare);
  }

  function closeCompareSession(tabID) {
    const session = compareSessions.get(tabID);
    if (!session) return;
    compareSessions.delete(tabID);

    if (session.compareReader) {
      try {
        session.compareReader.uninit();
      } catch (e) {
        Zotero.logError(e);
      }
      session.compareReader = null;
    }

    try {
      session.resizer.remove();
    } catch (e) {}
    try {
      session.comparePane.remove();
    } catch (e) {}

    try {
      const s = session.savedStyles;
      session.tabContainer.style.display = s.containerDisplay;
      session.tabContainer.style.flexDirection = s.containerFlexDirection;
      session.tabContainer.style.alignItems = s.containerAlignItems;
      session.tabContainer.style.overflow = s.containerOverflow;
      session.primaryBrowser.style.order = s.primaryOrder;
      session.primaryBrowser.style.flex = s.primaryFlex;
      session.primaryBrowser.style.minWidth = s.primaryMinWidth;
      session.primaryBrowser.style.minHeight = s.primaryMinHeight;
    } catch (e) {}

    updateCompareButtonState(session.primaryReader, false);
  }

  function toggleCompareSession(primaryReader) {
    if (!primaryReader || !primaryReader.tabID) return;
    if (compareSessions.has(primaryReader.tabID)) {
      closeCompareSession(primaryReader.tabID);
    } else {
      openCompareSession(primaryReader);
    }
  }

  async function openCompareForPair(primaryAtt, compareAtt, mainWin) {
    if (!primaryAtt || !compareAtt) return;
    const reader = await Zotero.Reader.open(primaryAtt.id);
    let activeReader = reader;
    if (!activeReader) {
      activeReader = (Zotero.Reader._readers || []).find(
        (r) => r.itemID === primaryAtt.id && !r._isTabClosed
      );
    }
    if (activeReader) {
      if (activeReader._initPromise) {
        await activeReader._initPromise;
      }
      openCompareSession(activeReader, compareAtt);
    }
  }

  // =========================================================================
  // 4. Native Reader Toolbar Injection (Snapshot JS toggle + Sibling Switcher
  //    + Compare Button)
  // =========================================================================

  function buildNativeToolbarGroup(reader, doc) {
    if (!reader || !doc || !reader.itemID) return null;
    if (doc.querySelector(".ihv-native-toolbar-group")) return null;
    const curAtt = Zotero.Items.get(reader.itemID);
    if (!curAtt || !curAtt.isAttachment()) return null;

    const isSnapshot = reader._type === "snapshot";
    const isComparePane = Boolean(reader._ihvIsComparePane);
    const siblings = isComparePane ? [] : getSiblingAttachments(curAtt);
    const comparableSiblings = isComparePane
      ? []
      : getComparableSiblingAttachments(curAtt);

    // Nothing to render if PDF-only single attachment (or PDF inside compare pane)
    if (!isSnapshot && siblings.length < 2 && comparableSiblings.length === 0) {
      return null;
    }

    const isZh = isZhLocale();
    const group = doc.createElement("div");
    group.className = "ihv-native-toolbar-group";
    group.style.cssText =
      "display:inline-flex;align-items:center;gap:4px;margin-inline:4px;";

    // 1. JS Interactive toggle button on every Snapshot reader (both primary & compare pane!)
    if (isSnapshot) {
      const btnJs = doc.createElement("button");
      btnJs.type = "button";
      btnJs.className = "toolbar-button ihv-btn-js";
      btnJs.style.cssText =
        "width:auto;min-width:0;height:24px;padding:0 8px;font-size:11.5px;font-weight:600;line-height:1;white-space:nowrap;border-radius:4px;border:1px solid transparent;";

      const rWin = reader._iframeWindow;
      const unwrapped = rWin && (rWin.wrappedJSObject || rWin);
      const isJsOn =
        unwrapped && typeof unwrapped.__ihvJsEnabled === "boolean"
          ? unwrapped.__ihvJsEnabled
          : isJsEnabledForKey(curAtt.key);
      updateJsToggleButtonVisual(btnJs, isJsOn);

      btnJs.addEventListener(
        "click",
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          toggleReaderJsMode(reader, btnJs).catch((err) => Zotero.logError(err));
        },
        false,
        true
      );
      group.appendChild(btnJs);
    }

    // 2. Same-item sibling attachment dropdown (reuses current tab, zero extra tabs)
    if (!isComparePane && siblings.length >= 2) {
      const select = doc.createElement("select");
      select.className = "ihv-att-switcher";
      select.title = isZh
        ? "在当前标签页内切换同一文献的其他附件（不新增标签页）"
        : "Switch to another attachment of this same item in-place (no new tab)";
      select.style.cssText =
        "max-width:140px;height:24px;font-size:11.5px;border-radius:4px;border:1px solid var(--material-panedivider, rgba(128,128,128,0.32));background:var(--material-background, transparent);color:inherit;padding:0 6px;cursor:pointer;";
      if (reader.tabID && compareSessions.has(reader.tabID)) {
        select.style.display = "none";
      }

      for (const s of siblings) {
        const opt = doc.createElement("option");
        opt.value = String(s.id);
        opt.textContent = `[${s.kind}] ${s.title}`;
        if (s.current) opt.selected = true;
        select.appendChild(opt);
      }

      select.addEventListener(
        "change",
        () => {
          const targetId = Number(select.value);
          if (targetId && targetId !== curAtt.id) {
            switchReaderToSiblingInPlace(reader, targetId).catch((err) =>
              Zotero.logError(err)
            );
          }
        },
        false,
        true
      );
      group.appendChild(select);
    }

    // 3. Dual-native-reader Split Compare button (same-item siblings only)
    if (!isComparePane && comparableSiblings.length > 0 && reader.tabID) {
      const btnCompare = doc.createElement("button");
      btnCompare.type = "button";
      btnCompare.className = "toolbar-button ihv-btn-compare";
      btnCompare.textContent = isZh ? "◫ 对比" : "◫ Compare";
      btnCompare.title = isZh
        ? "在当前标签页开启双原生阅读器分屏对比（支持 HTML/PDF 双侧同时高亮批注）"
        : "Open dual-native-reader split view with a sibling attachment (both panes support full native annotations)";
      btnCompare.style.cssText =
        "width:auto;min-width:0;height:24px;padding:0 8px;font-size:11.5px;font-weight:500;line-height:1;white-space:nowrap;border-radius:4px;";
      const isOpen = compareSessions.has(reader.tabID);
      if (isOpen) {
        btnCompare.setAttribute("aria-pressed", "true");
        btnCompare.style.background = "var(--accent-blue, #2563eb)";
        btnCompare.style.color = "#ffffff";
      }
      btnCompare.addEventListener(
        "click",
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          toggleCompareSession(reader);
        },
        false,
        true
      );
      group.appendChild(btnCompare);
    }

    return group;
  }

  function injectButtonsIntoExistingReaders() {
    try {
      const readers = (Zotero.Reader && Zotero.Reader._readers) || [];
      for (const reader of readers) {
        try {
          const rDoc =
            reader && reader._iframeWindow && reader._iframeWindow.document;
          if (!rDoc) continue;
          const customSec =
            rDoc.querySelector(".toolbar .custom-sections") ||
            rDoc.querySelector(".custom-sections");
          if (!customSec) continue;
          const group = buildNativeToolbarGroup(reader, rDoc);
          if (!group) continue;
          const section = rDoc.createElement("div");
          section.className = "section";
          section.appendChild(group);
          customSec.appendChild(section);
        } catch (e) {
          Zotero.logError(e);
        }
      }
    } catch (e) {
      Zotero.logError(e);
    }
  }

  function registerNativeReaderToolbar() {
    if (
      readerToolbarHandler ||
      !Zotero.Reader ||
      typeof Zotero.Reader.registerEventListener !== "function"
    ) {
      return;
    }

    readerToolbarHandler = (event) => {
      try {
        const { reader, doc, append } = event || {};
        if (!reader || !doc || typeof append !== "function") return;
        const group = buildNativeToolbarGroup(reader, doc);
        if (group) {
          append(group);
        }
      } catch (e) {
        Zotero.logError(e);
      }
    };

    Zotero.Reader.registerEventListener("renderToolbar", readerToolbarHandler, PLUGIN_ID);
    injectButtonsIntoExistingReaders();
  }

  function unregisterNativeReaderToolbar() {
    if (
      readerToolbarHandler &&
      Zotero.Reader &&
      typeof Zotero.Reader.unregisterEventListener === "function"
    ) {
      Zotero.Reader.unregisterEventListener("renderToolbar", readerToolbarHandler);
    }
    readerToolbarHandler = null;
    try {
      const readers = (Zotero.Reader && Zotero.Reader._readers) || [];
      for (const reader of readers) {
        const rDoc =
          reader && reader._iframeWindow && reader._iframeWindow.document;
        if (!rDoc) continue;
        rDoc
          .querySelectorAll(".ihv-native-toolbar-group")
          .forEach((el) => el.remove());
      }
    } catch (e) {
      // ignore
    }
  }

  // =========================================================================
  // 5. Same-Item Single-Tab Double-Click Hook (No Duplicate Tabs for Siblings)
  // =========================================================================

  function installSiblingSingleTabHook() {
    if (
      originalFileHandlersOpen ||
      !Zotero.FileHandlers ||
      typeof Zotero.FileHandlers.open !== "function"
    ) {
      return;
    }
    originalFileHandlersOpen = Zotero.FileHandlers.open;
    Zotero.FileHandlers.open = async function (item, params) {
      try {
        const mainWin = (params && params.window) || Zotero.getMainWindow();
        if (
          item &&
          item.parentItemID &&
          isReaderSupportedAttachment(item) &&
          !(params && params.openInWindow) &&
          mainWin &&
          mainWin.Zotero_Tabs
        ) {
          const existingSame = (mainWin.Zotero_Tabs._tabs || []).find(
            (t) => t.data && t.data.itemID === item.id
          );
          if (!existingSame) {
            const curId = mainWin.Zotero_Tabs.selectedID;
            let siblingReader = curId ? Zotero.Reader.getByTabID(curId) : null;
            if (siblingReader) {
              const curAtt = Zotero.Items.get(siblingReader.itemID);
              if (!curAtt || curAtt.parentItemID !== item.parentItemID) {
                siblingReader = null;
              }
            }
            // Also reuse an already-open tab of a sibling attachment from the same parent item
            if (!siblingReader) {
              siblingReader = (Zotero.Reader._readers || []).find((r) => {
                if (!r || !r.tabID || r._isTabClosed || r.itemID === item.id) {
                  return false;
                }
                if (compareSessions.has(r.tabID)) return false;
                const a = Zotero.Items.get(r.itemID);
                return Boolean(a && a.parentItemID === item.parentItemID);
              });
            }
            if (
              siblingReader &&
              siblingReader.itemID !== item.id &&
              !compareSessions.has(siblingReader.tabID)
            ) {
              await switchReaderToSiblingInPlace(siblingReader, item.id);
              return true;
            }
          }
        }
      } catch (e) {
        Zotero.logError(e);
      }
      return originalFileHandlersOpen.apply(this, arguments);
    };
  }

  function uninstallSiblingSingleTabHook() {
    if (originalFileHandlersOpen && Zotero.FileHandlers) {
      Zotero.FileHandlers.open = originalFileHandlersOpen;
      originalFileHandlersOpen = null;
    }
  }

  // =========================================================================
  // 6. Window Listeners, Notifier Sync, Localization & Context Menus
  // =========================================================================

  function injectLocalization(win) {
    try {
      if (
        win &&
        win.MozXULElement &&
        typeof win.MozXULElement.insertFTLIfNeeded === "function"
      ) {
        win.MozXULElement.insertFTLIfNeeded(FTL_FILE);
      }
    } catch (e) {
      Zotero.logError(e);
    }
  }

  function attachWindowListeners(win) {
    if (!win || registeredWindows.has(win)) return;
    const onReaderDocLoaded = (event) => {
      try {
        const doc = event.target;
        if (!doc || typeof doc.URL !== "string") return;
        if (!doc.URL.startsWith(READER_HTML_URI)) return;
        injectReaderPatchIntoDocument(doc);
      } catch (e) {
        Zotero.logError(e);
      }
    };
    // Capture phase ensures our patch runs BEFORE ReaderTab._handleLoad & createReader()
    win.addEventListener("DOMContentLoaded", onReaderDocLoaded, true);
    windowLoadListeners.set(win, onReaderDocLoaded);
    registeredWindows.add(win);
  }

  function detachWindowListeners(win) {
    if (!win) return;
    const fn = windowLoadListeners.get(win);
    if (fn) {
      try {
        win.removeEventListener("DOMContentLoaded", fn, true);
      } catch (e) {}
      windowLoadListeners.delete(win);
    }
    registeredWindows.delete(win);
  }

  function registerNotifier() {
    if (notifierID) return;
    notifierID = Zotero.Notifier.registerObserver(
      {
        notify(event, type, ids, extraData) {
          if (type === "tab" && event === "close") {
            for (const id of ids) {
              if (compareSessions.has(id)) {
                closeCompareSession(id);
              }
            }
            return;
          }
          if (type === "item" && compareSessions.size > 0) {
            for (const [tabID, session] of Array.from(compareSessions.entries())) {
              const cr = session.compareReader;
              if (!cr || cr._isTabClosed) continue;
              if (event === "delete" && ids.includes(cr.itemID)) {
                closeCompareSession(tabID);
                continue;
              }
              const item = Zotero.Items.get(cr.itemID);
              if (!item) continue;
              if (
                event === "trash" &&
                (ids.includes(item.id) || ids.includes(item.parentItemID))
              ) {
                closeCompareSession(tabID);
                continue;
              }
              if (event === "delete") {
                const gone = (cr.annotationItemIDs || []).filter((x) =>
                  ids.includes(x)
                );
                if (gone.length) {
                  const keys = gone
                    .map((id) => extraData && extraData[id] && extraData[id].key)
                    .filter(Boolean);
                  if (keys.length) cr.unsetAnnotations(keys);
                }
              } else if (event === "add" || event === "modify") {
                const annItems = item.getAnnotations();
                cr.annotationItemIDs = annItems.map((x) => x.id);
                const affected = annItems.filter(
                  ({ id }) =>
                    ids.includes(id) &&
                    !(
                      extraData &&
                      extraData[id] &&
                      extraData[id].instanceID === cr._instanceID
                    )
                );
                if (affected.length) {
                  cr.setAnnotations(affected);
                }
              }
            }
          }
        },
      },
      ["tab", "item"],
      "interactive-html-viewer"
    );
  }

  function unregisterNotifier() {
    if (notifierID) {
      try {
        Zotero.Notifier.unregisterObserver(notifierID);
      } catch (e) {
        Zotero.logError(e);
      }
      notifierID = null;
    }
  }

  function registerMenus() {
    if (!Zotero.MenuManager || typeof Zotero.MenuManager.registerMenu !== "function") {
      return;
    }

    const itemMenuID = Zotero.MenuManager.registerMenu({
      menuID: "ihv-item-open-menu",
      pluginID: PLUGIN_ID,
      target: "main/library/item",
      menus: [
        {
          menuType: "menuitem",
          l10nID: "ihv-menu-open-interactive",
          icon: ICON_URI,
          onShowing: (event, context) => {
            const att = findHtmlAttachment(context && context.items);
            if (context && typeof context.setVisible === "function") {
              context.setVisible(Boolean(att));
            }
          },
          onCommand: async (event, context) => {
            const att = findHtmlAttachment(context && context.items);
            if (att) {
              setJsOverrideForKey(att.key, true);
              await Zotero.Reader.open(att.id);
            }
          },
        },
        {
          menuType: "menuitem",
          l10nID: "ihv-menu-compare-sibling",
          icon: ICON_URI,
          onShowing: (event, context) => {
            const pair = findComparePairFromSelection(context && context.items);
            if (context && typeof context.setVisible === "function") {
              context.setVisible(Boolean(pair));
            }
          },
          onCommand: (event, context) => {
            const pair = findComparePairFromSelection(context && context.items);
            if (pair) {
              openCompareForPair(
                pair.primaryAtt,
                pair.compareAtt,
                (event && event.view) || Zotero.getMainWindow()
              ).catch((e) => Zotero.logError(e));
            }
          },
        },
      ],
    });
    if (itemMenuID) registeredMenus.push(itemMenuID);

    const tabMenuID = Zotero.MenuManager.registerMenu({
      menuID: "ihv-tab-compare-menu",
      pluginID: PLUGIN_ID,
      target: "main/tab",
      menus: [
        {
          menuType: "menuitem",
          l10nID: "ihv-menu-compare-sibling",
          icon: ICON_URI,
          onShowing: (event, context) => {
            const pair = findComparePairFromSelection(context && context.items);
            if (context && typeof context.setVisible === "function") {
              context.setVisible(Boolean(pair));
            }
          },
          onCommand: (event, context) => {
            const pair = findComparePairFromSelection(context && context.items);
            if (pair) {
              openCompareForPair(
                pair.primaryAtt,
                pair.compareAtt,
                (event && event.view) || Zotero.getMainWindow()
              ).catch((e) => Zotero.logError(e));
            }
          },
        },
      ],
    });
    if (tabMenuID) registeredMenus.push(tabMenuID);
  }

  Zotero.InteractiveHTMLViewer = {
    async startup() {
      for (const win of Zotero.getMainWindows()) {
        injectLocalization(win);
        attachWindowListeners(win);
      }
      registerNotifier();
      registerMenus();
      upgradeExistingSnapshotReaders();
      registerNativeReaderToolbar();
      installSiblingSingleTabHook();
      Zotero.debug("[InteractiveHTMLViewer] Started v2.0.0 (Native Reader Enhancement)");
    },

    onMainWindowLoad(win) {
      injectLocalization(win);
      attachWindowListeners(win);
    },

    onMainWindowUnload(win) {
      detachWindowListeners(win);
    },

    toggleReaderJsMode,
    openCompareSession,
    closeCompareSession,
    toggleCompareSession,
    compareSessions,

    shutdown() {
      uninstallSiblingSingleTabHook();
      unregisterNativeReaderToolbar();
      unregisterNotifier();
      for (const tabID of Array.from(compareSessions.keys())) {
        closeCompareSession(tabID);
      }
      for (const menuID of registeredMenus.splice(0)) {
        try {
          Zotero.MenuManager.unregisterMenu(menuID);
        } catch (e) {
          Zotero.logError(e);
        }
      }
      for (const win of Array.from(registeredWindows)) {
        detachWindowListeners(win);
      }
    },
  };
})();
