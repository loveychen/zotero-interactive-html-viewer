/* global Zotero, Services, Components */

(function () {
  const PLUGIN_ID = "interactive-html-viewer@loveychen.github.io";
  const FTL_FILE = "interactive-html-viewer.ftl";
  const ICON_URI = "chrome://interactive-html-viewer/content/icons/icon.svg";
  const READER_HTML_URI = "resource://zotero/reader/reader.html";

  const PREF_JS_DEFAULT = "extensions.interactiveHtmlViewer.defaultForHtml";
  const PREF_JS_OVERRIDES = "extensions.interactiveHtmlViewer.jsOverrides";
  const PREF_COMPARE_RATIO = "extensions.interactiveHtmlViewer.compareSplitRatio";
  const PREF_COMPARE_SYNC_SCROLL = "extensions.interactiveHtmlViewer.compareSyncScroll";
  const PREF_COMPARE_SYNC_OVERRIDES = "extensions.interactiveHtmlViewer.compareSyncOverrides";
  const MIN_SPLIT_PCT = 15;
  const MAX_SPLIT_PCT = 85;

  const registeredMenus = [];
  const registeredWindows = new Set();
  const compareSessions = new Map(); // tabID -> session object
  const windowLoadListeners = new Map(); // win -> listener fn
  let originalFileHandlersOpen = null;
  let readerToolbarHandler = null;
  let notifierID = null;
  let prefPaneID = null;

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

  function clampSplitRatio(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return 50;
    return Math.max(MIN_SPLIT_PCT, Math.min(MAX_SPLIT_PCT, Math.round(num * 10) / 10));
  }

  function getSavedCompareRatio() {
    try {
      const raw = Zotero.Prefs.get(PREF_COMPARE_RATIO, true);
      if (raw !== undefined && raw !== null && raw !== "") {
        return clampSplitRatio(raw);
      }
    } catch (e) {
      // ignore
    }
    return 50;
  }

  function saveCompareRatio(ratio) {
    try {
      Zotero.Prefs.set(PREF_COMPARE_RATIO, String(clampSplitRatio(ratio)), true);
    } catch (e) {
      Zotero.logError(e);
    }
  }

  function setDefaultJsEnabled(enabled) {
    try {
      Zotero.Prefs.set(PREF_JS_DEFAULT, Boolean(enabled), true);
    } catch (e) {
      Zotero.logError(e);
    }
  }

  function clearAllJsOverrides() {
    try {
      Zotero.Prefs.set(PREF_JS_OVERRIDES, "{}", true);
    } catch (e) {
      Zotero.logError(e);
    }
  }

  function getDefaultCompareSyncScroll() {
    try {
      const val = Zotero.Prefs.get(PREF_COMPARE_SYNC_SCROLL, true);
      return val === undefined ? false : Boolean(val);
    } catch (e) {
      return false;
    }
  }

  function setDefaultCompareSyncScroll(enabled) {
    try {
      Zotero.Prefs.set(PREF_COMPARE_SYNC_SCROLL, Boolean(enabled), true);
    } catch (e) {
      Zotero.logError(e);
    }
    // Live-update any open Compare sessions that inherit the global default (no per-item override)
    for (const session of compareSessions.values()) {
      if (!hasCompareSyncOverride(session.itemScopeKey)) {
        session.syncScroll = Boolean(enabled);
        updateCompareSyncScrollButton(session);
        if (session.syncScroll) {
          session.scrollSyncRetries = 0;
          attachCompareScrollSync(session);
        }
      } else {
        updateCompareSyncScrollButton(session);
      }
    }
  }

  function getCompareSyncOverrides() {
    try {
      const raw = Zotero.Prefs.get(PREF_COMPARE_SYNC_OVERRIDES, true);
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

  function hasCompareSyncOverride(scopeKey) {
    if (!scopeKey) return false;
    const overrides = getCompareSyncOverrides();
    return Object.prototype.hasOwnProperty.call(overrides, scopeKey);
  }

  function isCompareSyncEnabledForItem(scopeKey) {
    const overrides = getCompareSyncOverrides();
    if (scopeKey && Object.prototype.hasOwnProperty.call(overrides, scopeKey)) {
      return Boolean(overrides[scopeKey]);
    }
    return getDefaultCompareSyncScroll();
  }

  function setCompareSyncOverrideForItem(scopeKey, enabled) {
    if (!scopeKey) return;
    try {
      const overrides = getCompareSyncOverrides();
      const def = getDefaultCompareSyncScroll();
      if (Boolean(enabled) === def) {
        delete overrides[scopeKey];
      } else {
        overrides[scopeKey] = Boolean(enabled);
      }
      Zotero.Prefs.set(PREF_COMPARE_SYNC_OVERRIDES, JSON.stringify(overrides), true);
    } catch (e) {
      Zotero.logError(e);
    }
  }

  function clearAllCompareSyncOverrides() {
    try {
      Zotero.Prefs.set(PREF_COMPARE_SYNC_OVERRIDES, "{}", true);
    } catch (e) {
      Zotero.logError(e);
    }
    const def = getDefaultCompareSyncScroll();
    for (const session of compareSessions.values()) {
      session.syncScroll = def;
      updateCompareSyncScrollButton(session);
      if (def) {
        session.scrollSyncRetries = 0;
        attachCompareScrollSync(session);
      }
    }
  }

  function getCompareScopeKey(primaryAtt) {
    if (!primaryAtt) return null;
    if (primaryAtt.parentItem && primaryAtt.parentItem.key) {
      return primaryAtt.parentItem.key;
    }
    return primaryAtt.key || null;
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

  function setupDynamicAnnotationSyncForDoc(iframe, doc, win) {
    try {
      if (!iframe || !doc || !win) return;
      if (doc.__ihvObserversAttached) return;

      function attachNow() {
        try {
          if (!doc.body || doc.__ihvObserversAttached) return;
          doc.__ihvObserversAttached = true;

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
      }

      if (doc.readyState === "complete" || (doc.readyState === "interactive" && doc.body)) {
        attachNow();
      } else {
        doc.addEventListener("DOMContentLoaded", attachNow, { once: true });
        doc.addEventListener("readystatechange", function onRS() {
          if (doc.readyState === "complete") {
            doc.removeEventListener("readystatechange", onRS);
            attachNow();
          }
        });
      }
    } catch (e) {
      // ignore
    }
  }

  function patchChildDocumentWrite(iframe) {
    try {
      if (!iframe || !isSnapshotViewIframe(iframe)) return;
      var childWin = iframe.contentWindow;
      if (!childWin || childWin.__ihvDocWritePatched) return;
      var docProto = childWin.Document && childWin.Document.prototype;
      if (!docProto || typeof docProto.write !== "function") return;
      childWin.__ihvDocWritePatched = true;

      function rewriteWriteArgs(argsLike) {
        var out = new Array(argsLike.length);
        for (var i = 0; i < argsLike.length; i++) {
          var part = argsLike[i];
          out[i] =
            typeof part === "string" && /Content-Security-Policy/i.test(part)
              ? rewriteSrcdocForJs(part)
              : part;
        }
        return out;
      }

      var origWrite = docProto.write;
      docProto.write = function () {
        if (window.__ihvJsEnabled && isSnapshotViewIframe(iframe)) {
          return origWrite.apply(this, rewriteWriteArgs(arguments));
        }
        return origWrite.apply(this, arguments);
      };

      if (typeof docProto.writeln === "function") {
        var origWriteln = docProto.writeln;
        docProto.writeln = function () {
          if (window.__ihvJsEnabled && isSnapshotViewIframe(iframe)) {
            return origWriteln.apply(this, rewriteWriteArgs(arguments));
          }
          return origWriteln.apply(this, arguments);
        };
      }

      if (typeof docProto.close === "function") {
        var origClose = docProto.close;
        docProto.close = function () {
          var ret = origClose.apply(this, arguments);
          if (window.__ihvJsEnabled && isSnapshotViewIframe(iframe)) {
            setupDynamicAnnotationSyncForDoc(iframe, this, childWin);
          }
          return ret;
        };
      }
    } catch (e) {
      // ignore
    }
  }

  function attachDynamicAnnotationSync(iframe) {
    if (!iframe || iframe.__ihvSyncAttached) return;
    iframe.__ihvSyncAttached = true;

    iframe.addEventListener("load", function () {
      try {
        patchChildDocumentWrite(iframe);
        var doc = iframe.contentDocument;
        var win = iframe.contentWindow;
        if (doc && doc.body && doc.body.childNodes.length > 0 && win) {
          setupDynamicAnnotationSyncForDoc(iframe, doc, win);
        }
      } catch (e) {
        // ignore
      }
    });
  }

  // Wrap HTMLIFrameElement.prototype.setAttribute for 'csp'
  var origSetAttr = HTMLIFrameElement.prototype.setAttribute;
  HTMLIFrameElement.prototype.setAttribute = function (name, value) {
    if (String(name).toLowerCase() === "csp" && isSnapshotViewIframe(this)) {
      if (window.__ihvJsEnabled) {
        try {
          this.sandbox.add("allow-scripts");
        } catch (e) {}
        attachDynamicAnnotationSync(this);
        return origSetAttr.call(this, name, rewriteCspForJs(value));
      } else {
        try {
          this.sandbox.remove("allow-scripts");
        } catch (e) {}
      }
    }
    return origSetAttr.call(this, name, value);
  };

  // Zotero 11+ loads HTML snapshots via about:blank + iframe.contentDocument.open()/write()/close()
  // instead of iframe.srcdoc. Intercept contentDocument access to patch child Document.prototype.write
  // before loadIFrameHTML writes the <meta http-equiv="Content-Security-Policy"> tag.
  var contentDocDesc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentDocument");
  if (contentDocDesc && typeof contentDocDesc.get === "function") {
    Object.defineProperty(HTMLIFrameElement.prototype, "contentDocument", {
      configurable: true,
      enumerable: contentDocDesc.enumerable,
      get: function () {
        var doc = contentDocDesc.get.call(this);
        if (doc && window.__ihvJsEnabled && isSnapshotViewIframe(this)) {
          try {
            if (!this.sandbox.contains("allow-scripts")) {
              this.sandbox.add("allow-scripts");
            }
          } catch (e) {}
          patchChildDocumentWrite(this);
        }
        return doc;
      },
    });
  }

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

  function createSvgIcon(doc, shapes, size = 14) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = doc.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.7");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.style.cssText = "display:block;flex:0 0 auto;";
    for (const [tag, attrs] of shapes) {
      const el = doc.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) {
        el.setAttribute(k, String(v));
      }
      svg.appendChild(el);
    }
    return svg;
  }

  const SVG_BOLT = [["polygon", { points: "13 2 3 14 12 14 11 22 21 10 12 10 13 2" }]];
  const SVG_SPLIT_H = [
    ["rect", { x: 3, y: 4, width: 18, height: 16, rx: 2 }],
    ["line", { x1: 12, y1: 4, x2: 12, y2: 20 }],
  ];
  const SVG_SPLIT_V = [
    ["rect", { x: 3, y: 4, width: 18, height: 16, rx: 2 }],
    ["line", { x1: 3, y1: 12, x2: 21, y2: 12 }],
  ];
  const SVG_SWAP = [
    ["polyline", { points: "17 1 21 5 17 9" }],
    ["path", { d: "M3 11V9a4 4 0 0 1 4-4h14" }],
    ["polyline", { points: "7 23 3 19 7 15" }],
    ["path", { d: "M21 13v2a4 4 0 0 1-4 4H3" }],
  ];
  const SVG_CLOSE = [
    ["line", { x1: 18, y1: 6, x2: 6, y2: 18 }],
    ["line", { x1: 6, y1: 6, x2: 18, y2: 18 }],
  ];
  const SVG_SYNC_SCROLL = [
    ["path", { d: "M7 4v16" }],
    ["polyline", { points: "4 7 7 4 10 7" }],
    ["polyline", { points: "4 17 7 20 10 17" }],
    ["path", { d: "M17 4v16" }],
    ["polyline", { points: "14 7 17 4 20 7" }],
    ["polyline", { points: "14 17 17 20 20 17" }],
  ];

  function updateJsToggleButtonVisual(btn, enabled) {
    if (!btn) return;
    const isZh = isZhLocale();
    const doc = btn.ownerDocument;
    btn.setAttribute("aria-pressed", enabled ? "true" : "false");
    btn.textContent = "";
    btn.appendChild(createSvgIcon(doc, SVG_BOLT, 13));
    const lbl = doc.createElement("span");
    lbl.textContent = enabled ? "JS" : isZh ? "JS 关" : "JS Off";
    btn.appendChild(lbl);
    btn.title = enabled
      ? isZh
        ? "当前已在原生阅读器中启用 JavaScript（保留全部原生高亮与批注，外联网络已隔离）。点击切换为静态快照模式。"
        : "JavaScript is enabled inside Zotero's native reader (full annotations preserved, external network blocked). Click to switch to static snapshot mode."
      : isZh
        ? "当前为原生静态快照模式（脚本已禁用）。点击在原生阅读器中启用 JavaScript 交互。"
        : "Static snapshot mode (scripts disabled). Click to enable interactive JavaScript inside Zotero's native reader.";
    btn.style.background = enabled
      ? "color-mix(in srgb, var(--accent-blue, #4072e5) 14%, transparent)"
      : "transparent";
    btn.style.color = enabled ? "var(--accent-blue, #4072e5)" : "var(--fill-secondary, inherit)";
    btn.style.borderColor = enabled
      ? "color-mix(in srgb, var(--accent-blue, #4072e5) 32%, transparent)"
      : "var(--color-border, rgba(128,128,128,0.28))";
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
              applyEmbeddedCompareBodyClass(this._iframeWindow.document);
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
            applyEmbeddedCompareBodyClass(this._iframeWindow.document);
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

  function ensureReaderToolbarStyle(doc) {
    if (!doc || doc.querySelector("style.ihv-toolbar-style")) return;
    const styleEl = doc.createElement("style");
    styleEl.className = "ihv-toolbar-style";
    styleEl.textContent = `
      /* Compare embedded reader: hide duplicate native toolbar so content starts flush below shared toolbar */
      body.ihv-compare-embedded .toolbar {
        display: none !important;
      }
      body.ihv-compare-embedded #split-view,
      body.ihv-compare-embedded .split-view,
      body.ihv-compare-embedded #sidebarContainer {
        top: 0 !important;
      }

      /* Primary reader in shared-toolbar Compare mode: constrain only content viewport below toolbar */
      body.ihv-compare-host.ihv-split-h.ihv-primary-left #split-view,
      body.ihv-compare-host.ihv-split-h.ihv-primary-left .split-view {
        inset-inline-end: calc(var(--ihv-right-pct, 50%) + 4px) !important;
      }
      body.ihv-compare-host.ihv-split-h.ihv-primary-right #sidebarContainer {
        inset-inline-start: calc(var(--ihv-split-pct, 50%) + 4px) !important;
      }
      body.ihv-compare-host.ihv-split-h.ihv-primary-right #split-view,
      body.ihv-compare-host.ihv-split-h.ihv-primary-right .split-view {
        inset-inline-start: calc(var(--ihv-split-pct, 50%) + 4px) !important;
        inset-inline-end: 0 !important;
      }
      body.ihv-compare-host.ihv-split-h.ihv-primary-right.sidebar-open #split-view,
      body.ihv-compare-host.ihv-split-h.ihv-primary-right.sidebar-open .split-view {
        inset-inline-start: calc(var(--ihv-split-pct, 50%) + 4px + var(--sidebar-width, 220px)) !important;
      }
      body.ihv-compare-host.ihv-split-v.ihv-primary-top #split-view,
      body.ihv-compare-host.ihv-split-v.ihv-primary-top .split-view,
      body.ihv-compare-host.ihv-split-v.ihv-primary-top #sidebarContainer {
        bottom: calc((100% - var(--ihv-toolbar-h, 41px)) * var(--ihv-right-frac, 0.5) + 4px) !important;
      }
      body.ihv-compare-host.ihv-split-v.ihv-primary-bottom #split-view,
      body.ihv-compare-host.ihv-split-v.ihv-primary-bottom .split-view,
      body.ihv-compare-host.ihv-split-v.ihv-primary-bottom #sidebarContainer {
        top: calc(var(--ihv-toolbar-h, 41px) + (100% - var(--ihv-toolbar-h, 41px)) * var(--ihv-left-frac, 0.5) + 4px) !important;
      }

      /* Shared toolbar Compare pill cluster */
      .ihv-native-toolbar-group.ihv-compare-active .ihv-btn-compare,
      .ihv-native-toolbar-group.ihv-compare-active .ihv-att-switcher {
        display: none !important;
      }
      .ihv-compare-controls {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        height: 26px;
        padding: 0 4px;
        border-radius: 6px;
        background: color-mix(in srgb, var(--fill-primary, #111827) 5%, transparent);
        border: 1px solid var(--color-border, rgba(128, 128, 128, 0.24));
      }
      .ihv-compare-controls .ihv-cmp-btn {
        width: auto;
        min-width: 22px;
        height: 20px;
        padding: 0 5px;
        border-radius: 4px;
        border: 1px solid transparent;
        background: transparent;
        color: var(--fill-primary, inherit);
        font-size: 11px;
        font-weight: 600;
        line-height: 1;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 3px;
        white-space: nowrap;
        font-variant-numeric: tabular-nums;
      }
      .ihv-compare-controls .ihv-cmp-btn:hover {
        background: color-mix(in srgb, var(--fill-primary, #111827) 9%, transparent);
      }
      .ihv-compare-controls .ihv-cmp-btn.ihv-cmp-close:hover {
        background: color-mix(in srgb, var(--accent-red, #db2c3a) 14%, transparent);
        color: var(--accent-red, #db2c3a);
      }
      .ihv-compare-controls .ihv-cmp-select {
        max-width: 175px;
        min-width: 80px;
        height: 20px;
        font-size: 11px;
        border-radius: 4px;
        border: 1px solid var(--color-border, rgba(128, 128, 128, 0.26));
        background: var(--material-background, transparent);
        color: inherit;
        padding: 0 4px;
        cursor: pointer;
      }
      @media (max-width: 960px) {
        .ihv-compare-controls .ihv-cmp-select {
          max-width: 120px;
        }
        .ihv-compare-controls .ihv-sync-label {
          display: none;
        }
      }
      @media (max-width: 680px) {
        .ihv-native-toolbar-group {
          gap: 2px !important;
          margin-inline: 2px !important;
        }
        .ihv-native-toolbar-group .ihv-compare-label {
          display: none;
        }
      }
    `;
    (doc.head || doc.documentElement).appendChild(styleEl);
  }

  function applyEmbeddedCompareBodyClass(doc) {
    if (!doc) return;
    ensureReaderToolbarStyle(doc);
    if (doc.body) {
      doc.body.classList.add("ihv-compare-embedded");
    }
  }

  function measurePrimaryToolbarHeight(primaryReader) {
    try {
      const rDoc =
        primaryReader &&
        primaryReader._iframeWindow &&
        primaryReader._iframeWindow.document;
      const tb = rDoc && rDoc.querySelector(".toolbar");
      if (tb) {
        const h = Math.round(tb.getBoundingClientRect().height);
        if (h >= 24 && h <= 80) return h;
      }
    } catch (e) {
      // fallback to Zotero 10 default 41px
    }
    return 41;
  }

  function clearPrimaryCompareViewportStyles(primaryReader) {
    try {
      const rDoc =
        primaryReader &&
        primaryReader._iframeWindow &&
        primaryReader._iframeWindow.document;
      if (!rDoc) return;
      if (rDoc.body) {
        rDoc.body.classList.remove(
          "ihv-compare-host",
          "ihv-split-h",
          "ihv-split-v",
          "ihv-primary-left",
          "ihv-primary-right",
          "ihv-primary-top",
          "ihv-primary-bottom"
        );
      }
      const root = rDoc.documentElement;
      if (root) {
        root.style.removeProperty("--ihv-toolbar-h");
        root.style.removeProperty("--ihv-split-pct");
        root.style.removeProperty("--ihv-right-pct");
        root.style.removeProperty("--ihv-left-frac");
        root.style.removeProperty("--ihv-right-frac");
      }
      rDoc.querySelectorAll(".ihv-compare-controls").forEach((el) => el.remove());
    } catch (e) {
      // ignore
    }
  }

  function updateCompareButtonState(primaryReader, isOpen) {
    try {
      const rDoc =
        primaryReader &&
        primaryReader._iframeWindow &&
        primaryReader._iframeWindow.document;
      if (!rDoc) return;
      ensureReaderToolbarStyle(rDoc);
      const btn = rDoc.querySelector(".ihv-btn-compare");
      if (btn) {
        btn.setAttribute("aria-pressed", isOpen ? "true" : "false");
        btn.style.background = isOpen
          ? "color-mix(in srgb, var(--accent-blue, #4072e5) 14%, transparent)"
          : "transparent";
        btn.style.color = isOpen ? "var(--accent-blue, #4072e5)" : "inherit";
        btn.style.borderColor = isOpen
          ? "color-mix(in srgb, var(--accent-blue, #4072e5) 32%, transparent)"
          : "transparent";
      }
      const group = rDoc.querySelector(".ihv-native-toolbar-group");
      if (group) {
        group.classList.toggle("ihv-compare-active", Boolean(isOpen));
      }
      const switcher = rDoc.querySelector(".ihv-att-switcher");
      if (switcher) {
        switcher.style.display = isOpen ? "none" : "";
      }
    } catch (e) {
      // ignore
    }
  }

  function updateCompareJsMiniButton(session) {
    if (!session || !session.btnCompareJs) return;
    const btn = session.btnCompareJs;
    const cr = session.compareReader;
    const att = session.compareAttachment;
    const isHtml = Boolean(att && isHtmlAttachment(att));
    if (!isHtml) {
      btn.style.display = "none";
      return;
    }
    btn.style.display = "inline-flex";
    const rWin = cr && cr._iframeWindow;
    const unwrapped = rWin && (rWin.wrappedJSObject || rWin);
    const enabled =
      unwrapped && typeof unwrapped.__ihvJsEnabled === "boolean"
        ? unwrapped.__ihvJsEnabled
        : isJsEnabledForKey(att.key);
    const isZh = isZhLocale();
    btn.setAttribute("aria-pressed", enabled ? "true" : "false");
    btn.title = isZh
      ? enabled
        ? "对照窗格 JS 已启用（点击切换为静态快照）"
        : "对照窗格 JS 已关闭（点击启用交互脚本）"
      : enabled
        ? "Compare pane JS enabled (click for static snapshot)"
        : "Compare pane JS disabled (click to enable)";
    btn.style.background = enabled
      ? "color-mix(in srgb, var(--accent-blue, #4072e5) 14%, transparent)"
      : "transparent";
    btn.style.color = enabled ? "var(--accent-blue, #4072e5)" : "var(--fill-secondary, inherit)";
    btn.style.borderColor = enabled
      ? "color-mix(in srgb, var(--accent-blue, #4072e5) 30%, transparent)"
      : "var(--color-border, rgba(128,128,128,0.25))";
  }

  function updateCompareSyncScrollButton(session) {
    if (!session || !session.btnSyncScroll) return;
    const btn = session.btnSyncScroll;
    const enabled = Boolean(session.syncScroll);
    const isOverridden = hasCompareSyncOverride(session.itemScopeKey);
    const globalDef = getDefaultCompareSyncScroll();
    const isZh = isZhLocale();
    btn.setAttribute("aria-pressed", enabled ? "true" : "false");
    if (isZh) {
      const defText = globalDef ? "开启" : "关闭";
      const scopeText = isOverridden
        ? `当前文献独立覆盖，全局默认：${defText}`
        : `遵循全局默认：${defText}；点击仅修改当前文献`;
      btn.title = enabled
        ? `跟随滚动已开启（${scopeText}）`
        : `跟随滚动已关闭（${scopeText}）`;
    } else {
      const defText = globalDef ? "ON" : "OFF";
      const scopeText = isOverridden
        ? `per-item override; global default: ${defText}`
        : `following global default: ${defText}; click to override for this item only`;
      btn.title = enabled
        ? `Sync scroll ON (${scopeText})`
        : `Sync scroll OFF (${scopeText})`;
    }
    btn.style.background = enabled
      ? "color-mix(in srgb, var(--accent-blue, #4072e5) 14%, transparent)"
      : "transparent";
    btn.style.color = enabled ? "var(--accent-blue, #4072e5)" : "var(--fill-primary, inherit)";
    btn.style.borderColor = enabled
      ? "color-mix(in srgb, var(--accent-blue, #4072e5) 32%, transparent)"
      : "transparent";
  }

  /**
   * Resolve the active scrollable viewport of a Zotero ReaderInstance
   * (supports PDF #viewerContainer, Snapshot DOMView iframe document, and EPUB/fallback).
   */
  function resolveReaderScrollAdapter(reader) {
    try {
      const rWin = reader && reader._iframeWindow;
      if (!rWin) return null;
      const unwrappedWin = rWin.wrappedJSObject || rWin;
      const internal =
        (reader && reader._internalReader) || unwrappedWin.__ihvInternalReader;
      const view = internal && internal._primaryView;
      const innerWin = view && view._iframeWindow;
      const innerDoc = (view && view._iframeDocument) || (innerWin && innerWin.document);
      if (!innerWin || !innerDoc) return null;

      // 1. PDFView scrolls #viewerContainer
      const pdfContainer = innerDoc.getElementById("viewerContainer");
      if (pdfContainer) {
        return {
          target: pdfContainer,
          eventTarget: pdfContainer,
          getTop: () => pdfContainer.scrollTop || 0,
          getMax: () => Math.max(0, pdfContainer.scrollHeight - pdfContainer.clientHeight),
          setTop: (y) => {
            pdfContainer.scrollTop = y;
          },
        };
      }

      // 2. DOMView (HTML Snapshot / EPUB) scrolls iframe document scrollingElement
      const docEl = innerDoc.scrollingElement || innerDoc.documentElement || innerDoc.body;
      if (docEl) {
        const docMax = () =>
          Math.max(0, (docEl.scrollHeight || 0) - (innerWin.innerHeight || docEl.clientHeight || 0));
        if (docMax() > 16) {
          return {
            target: docEl,
            eventTarget: innerDoc,
            getTop: () => innerWin.scrollY || docEl.scrollTop || 0,
            getMax: docMax,
            setTop: (y) => {
              innerWin.scrollTo(innerWin.scrollX || 0, y);
            },
          };
        }
        // 3. Fallback for app-shell HTML pages with an internal scrollable main container
        const candidates = innerDoc.querySelectorAll("main, [role='main'], .main, .content, #app, #content, div");
        let bestEl = null;
        let bestOverflow = 16;
        for (let i = 0; i < candidates.length && i < 120; i++) {
          const el = candidates[i];
          const overflow = el.scrollHeight - el.clientHeight;
          if (overflow > bestOverflow && el.clientHeight >= (innerWin.innerHeight || 300) * 0.45) {
            const style = innerWin.getComputedStyle(el);
            if (style && /(auto|scroll)/.test(style.overflowY || "")) {
              bestOverflow = overflow;
              bestEl = el;
            }
          }
        }
        if (bestEl) {
          return {
            target: bestEl,
            eventTarget: bestEl,
            getTop: () => bestEl.scrollTop || 0,
            getMax: () => Math.max(0, bestEl.scrollHeight - bestEl.clientHeight),
            setTop: (y) => {
              bestEl.scrollTop = y;
            },
          };
        }
        return {
          target: docEl,
          eventTarget: innerDoc,
          getTop: () => innerWin.scrollY || docEl.scrollTop || 0,
          getMax: docMax,
          setTop: (y) => {
            innerWin.scrollTo(innerWin.scrollX || 0, y);
          },
        };
      }
    } catch (e) {
      // ignore transient cross-reload states
    }
    return null;
  }

  function detachCompareScrollSync(session) {
    if (!session || !session.scrollSyncCleanups) return;
    while (session.scrollSyncCleanups.length > 0) {
      const fn = session.scrollSyncCleanups.pop();
      try {
        fn();
      } catch (e) {
        // ignore
      }
    }
    if (session.scrollSyncRafId !== null && session.scrollSyncRafId !== undefined) {
      try {
        session.mainWin.cancelAnimationFrame(session.scrollSyncRafId);
      } catch (e) {}
      session.scrollSyncRafId = null;
    }
  }

  function attachCompareScrollSync(session) {
    if (!session) return;
    detachCompareScrollSync(session);
    if (!compareSessions.has(session.tabID)) return;

    session.scrollSyncCleanups = [];
    const lastTopBySide = { primary: null, compare: null };
    const suppressUntilBySide = { primary: 0, compare: 0 };
    let pendingSync = null;

    const getReaderForSide = (side) =>
      side === "primary" ? session.primaryReader : session.compareReader;

    const bindSide = (side) => {
      const reader = getReaderForSide(side);
      const adapter = resolveReaderScrollAdapter(reader);
      if (!adapter || !adapter.eventTarget) return false;

      lastTopBySide[side] = adapter.getTop();
      const otherSide = side === "primary" ? "compare" : "primary";

      const onScroll = () => {
        const now = Date.now();
        const curAdapter = resolveReaderScrollAdapter(getReaderForSide(side)) || adapter;
        const curTop = curAdapter.getTop();
        const prevTop = lastTopBySide[side];
        lastTopBySide[side] = curTop;

        if (!session.syncScroll) return;
        if (now < suppressUntilBySide[side]) return;
        if (prevTop === null || Math.abs(curTop - prevTop) < 0.5) return;

        const srcMax = curAdapter.getMax();
        if (srcMax <= 0) return;
        const deltaY = curTop - prevTop;

        if (pendingSync && pendingSync.fromSide === side) {
          pendingSync.deltaY += deltaY;
          pendingSync.srcMax = srcMax;
          pendingSync.srcTop = curTop;
        } else {
          pendingSync = {
            fromSide: side,
            toSide: otherSide,
            deltaY,
            srcMax,
            srcTop: curTop,
          };
        }

        if (session.scrollSyncRafId === null || session.scrollSyncRafId === undefined) {
          session.scrollSyncRafId = session.mainWin.requestAnimationFrame(() => {
            session.scrollSyncRafId = null;
            const job = pendingSync;
            pendingSync = null;
            if (!job || !session.syncScroll || !compareSessions.has(session.tabID)) return;

            const dstAdapter = resolveReaderScrollAdapter(getReaderForSide(job.toSide));
            if (!dstAdapter) return;
            const dstMax = dstAdapter.getMax();
            if (dstMax <= 0) return;

            const dstCur = dstAdapter.getTop();
            // Relative proportional delta: preserves any manual paragraph alignment while
            // scaling smoothly across documents of different heights (e.g. PDF vs long HTML)
            let nextTop;
            if (job.srcTop <= 1 && job.deltaY < 0) {
              nextTop = 0;
            } else if (job.srcTop >= job.srcMax - 1 && job.deltaY > 0) {
              nextTop = dstMax;
            } else {
              const deltaRatio = job.deltaY / job.srcMax;
              nextTop = Math.max(0, Math.min(dstMax, dstCur + deltaRatio * dstMax));
            }

            if (Math.abs(nextTop - dstCur) >= 0.5) {
              suppressUntilBySide[job.toSide] = Date.now() + 90;
              lastTopBySide[job.toSide] = nextTop;
              dstAdapter.setTop(nextTop);
            }
          });
        }
      };

      adapter.eventTarget.addEventListener("scroll", onScroll, { passive: true });
      session.scrollSyncCleanups.push(() => {
        try {
          adapter.eventTarget.removeEventListener("scroll", onScroll);
        } catch (e) {}
      });

      // Re-bind automatically if inner snapshot iframe reloads (e.g. toggling JS On/Off)
      try {
        const rWin = reader && reader._iframeWindow;
        const unwrappedWin = rWin && (rWin.wrappedJSObject || rWin);
        const internal = (reader && reader._internalReader) || (unwrappedWin && unwrappedWin.__ihvInternalReader);
        const iframe = internal && internal._primaryView && internal._primaryView._iframe;
        if (iframe) {
          const onReload = () => {
            if (compareSessions.get(session.tabID) === session) {
              session.mainWin.setTimeout(() => attachCompareScrollSync(session), 120);
            }
          };
          iframe.addEventListener("load", onReload);
          session.scrollSyncCleanups.push(() => {
            try {
              iframe.removeEventListener("load", onReload);
            } catch (e) {}
          });
        }
      } catch (e) {}

      return true;
    };

    const pBound = bindSide("primary");
    const cBound = bindSide("compare");

    // Retry briefly if either pane's inner PDF/Snapshot iframe is still initializing
    if ((!pBound || !cBound) && (session.scrollSyncRetries || 0) < 8) {
      session.scrollSyncRetries = (session.scrollSyncRetries || 0) + 1;
      const timerId = session.mainWin.setTimeout(() => {
        if (compareSessions.get(session.tabID) === session) {
          attachCompareScrollSync(session);
        }
      }, 350);
      session.scrollSyncCleanups.push(() => session.mainWin.clearTimeout(timerId));
    }
  }

  function updateCompareRatioIndicators(session) {
    if (!session) return;
    const leftPct = Math.round(clampSplitRatio(session.ratio));
    const rightPct = 100 - leftPct;
    if (session.btnRatio) {
      session.btnRatio.textContent = `${leftPct}:${rightPct}`;
    }
    if (session.ratioBadge) {
      session.ratioBadge.textContent = `${leftPct}% : ${rightPct}%`;
    }
    if (session.resizer) {
      session.resizer.setAttribute("aria-valuenow", String(leftPct));
      session.resizer.setAttribute(
        "aria-orientation",
        session.orientation === "vertical" ? "horizontal" : "vertical"
      );
    }
    if (session.btnOrient) {
      const doc = session.btnOrient.ownerDocument;
      session.btnOrient.textContent = "";
      session.btnOrient.appendChild(
        createSvgIcon(doc, session.orientation === "vertical" ? SVG_SPLIT_H : SVG_SPLIT_V, 13)
      );
    }
  }

  function applyCompareLayout(session) {
    if (!session) return;
    const {
      tabContainer,
      primaryReader,
      primaryBrowser,
      resizer,
      resizerGrip,
      comparePane,
      orientation,
      swapped,
      ratio,
    } = session;
    const isVert = orientation === "vertical";
    const toolbarH = measurePrimaryToolbarHeight(primaryReader);
    session.toolbarHeight = toolbarH;

    const leftPct = clampSplitRatio(ratio);
    const rightPct = Math.round((100 - leftPct) * 10) / 10;
    const leftFrac = (leftPct / 100).toFixed(4);
    const rightFrac = (rightPct / 100).toFixed(4);

    // Keep primaryBrowser 100% full-width & full-height so its ONE native toolbar spans the whole tab!
    tabContainer.style.position = "relative";
    tabContainer.style.overflow = "hidden";
    primaryBrowser.style.position = "relative";
    primaryBrowser.style.zIndex = "2";
    primaryBrowser.style.width = "100%";
    primaryBrowser.style.height = "100%";

    // Constrain ONLY primaryReader's content area (#split-view) below the shared toolbar
    try {
      const rDoc =
        primaryReader &&
        primaryReader._iframeWindow &&
        primaryReader._iframeWindow.document;
      if (rDoc && rDoc.body && rDoc.documentElement) {
        ensureReaderToolbarStyle(rDoc);
        const root = rDoc.documentElement;
        root.style.setProperty("--ihv-toolbar-h", `${toolbarH}px`);
        root.style.setProperty("--ihv-split-pct", `${leftPct}%`);
        root.style.setProperty("--ihv-right-pct", `${rightPct}%`);
        root.style.setProperty("--ihv-left-frac", leftFrac);
        root.style.setProperty("--ihv-right-frac", rightFrac);

        rDoc.body.classList.add("ihv-compare-host");
        rDoc.body.classList.toggle("ihv-split-h", !isVert);
        rDoc.body.classList.toggle("ihv-split-v", isVert);
        rDoc.body.classList.toggle("ihv-primary-left", !isVert && !swapped);
        rDoc.body.classList.toggle("ihv-primary-right", !isVert && swapped);
        rDoc.body.classList.toggle("ihv-primary-top", isVert && !swapped);
        rDoc.body.classList.toggle("ihv-primary-bottom", isVert && swapped);
      }
    } catch (e) {
      Zotero.logError(e);
    }

    // Position the draggable resizer & embedded compare pane flush below the single shared toolbar
    resizer.style.position = "absolute";
    resizer.style.zIndex = "20";
    resizer.style.display = "flex";
    resizer.style.alignItems = "center";
    resizer.style.justifyContent = "center";
    resizer.style.cursor = isVert ? "row-resize" : "col-resize";
    resizer.style.userSelect = "none";
    resizer.style.touchAction = "none";
    resizer.style.boxSizing = "border-box";
    resizer.style.background = session.isDragging
      ? "color-mix(in srgb, var(--accent-blue, #4072e5) 16%, var(--material-toolbar, #f1f3f5))"
      : "var(--material-toolbar, rgba(128,128,128,0.10))";
    resizer.style.borderLeft = isVert ? "none" : "var(--material-panedivider, 1px solid rgba(128,128,128,0.28))";
    resizer.style.borderRight = isVert ? "none" : "var(--material-panedivider, 1px solid rgba(128,128,128,0.28))";
    resizer.style.borderTop = isVert ? "var(--material-panedivider, 1px solid rgba(128,128,128,0.28))" : "none";
    resizer.style.borderBottom = isVert ? "var(--material-panedivider, 1px solid rgba(128,128,128,0.28))" : "none";

    comparePane.style.position = "absolute";
    comparePane.style.zIndex = "15";

    if (isVert) {
      resizer.style.left = "0";
      resizer.style.right = "0";
      resizer.style.width = "100%";
      resizer.style.height = "8px";
      resizer.style.bottom = "";
      resizer.style.top = `calc(${toolbarH}px + (100% - ${toolbarH}px) * ${leftFrac} - 4px)`;

      comparePane.style.left = "0";
      comparePane.style.right = "0";
      comparePane.style.width = "100%";
      if (swapped) {
        comparePane.style.top = `${toolbarH}px`;
        comparePane.style.bottom = "";
        comparePane.style.height = `calc((100% - ${toolbarH}px) * ${leftFrac} - 4px)`;
      } else {
        comparePane.style.top = `calc(${toolbarH}px + (100% - ${toolbarH}px) * ${leftFrac} + 4px)`;
        comparePane.style.bottom = "0";
        comparePane.style.height = "";
      }
    } else {
      resizer.style.top = `${toolbarH}px`;
      resizer.style.bottom = "0";
      resizer.style.width = "8px";
      resizer.style.height = "";
      resizer.style.right = "";
      resizer.style.left = `calc(${leftPct}% - 4px)`;

      comparePane.style.top = `${toolbarH}px`;
      comparePane.style.bottom = "0";
      comparePane.style.height = "";
      if (swapped) {
        comparePane.style.left = "0";
        comparePane.style.right = "";
        comparePane.style.width = `calc(${leftPct}% - 4px)`;
      } else {
        comparePane.style.left = `calc(${leftPct}% + 4px)`;
        comparePane.style.right = "0";
        comparePane.style.width = "";
      }
    }

    if (resizerGrip) {
      resizerGrip.style.width = isVert ? "36px" : "3px";
      resizerGrip.style.height = isVert ? "3px" : "36px";
      resizerGrip.style.borderRadius = "999px";
      resizerGrip.style.pointerEvents = "none";
      resizerGrip.style.transition = "background-color 120ms ease";
      resizerGrip.style.background = session.isDragging
        ? "var(--accent-blue, #4072e5)"
        : "var(--fill-tertiary, rgba(128,128,128,0.45))";
    }

    updateCompareRatioIndicators(session);
    updateCompareJsMiniButton(session);
  }

  function mountCompareControlsIntoSharedToolbar(session, primaryAtt, chosenCompare) {
    const rDoc =
      session.primaryReader &&
      session.primaryReader._iframeWindow &&
      session.primaryReader._iframeWindow.document;
    if (!rDoc) return;

    ensureReaderToolbarStyle(rDoc);
    rDoc.querySelectorAll(".ihv-compare-controls").forEach((el) => el.remove());

    let hostGroup = rDoc.querySelector(".ihv-native-toolbar-group");
    if (!hostGroup) {
      const customSec =
        rDoc.querySelector(".toolbar .custom-sections") ||
        rDoc.querySelector(".custom-sections");
      if (!customSec) return;
      hostGroup = rDoc.createElement("div");
      hostGroup.className = "ihv-native-toolbar-group ihv-compare-active";
      hostGroup.style.cssText =
        "display:inline-flex;align-items:center;gap:4px;margin-inline:4px;";
      const sec = rDoc.createElement("div");
      sec.className = "section";
      sec.appendChild(hostGroup);
      customSec.appendChild(sec);
    }

    const isZh = isZhLocale();
    const wrap = rDoc.createElement("div");
    wrap.className = "ihv-compare-controls";

    // 1. Compare attachment selector
    const selectEl = rDoc.createElement("select");
    selectEl.className = "ihv-cmp-select";
    selectEl.title = isZh ? "切换对照窗格附件" : "Switch compare pane attachment";
    const comparableSiblings = getComparableSiblingAttachments(primaryAtt);
    for (const s of comparableSiblings) {
      const opt = rDoc.createElement("option");
      opt.value = String(s.id);
      opt.textContent = `[${s.kind}] ${s.title}`;
      if (s.id === chosenCompare.id) opt.selected = true;
      selectEl.appendChild(opt);
    }
    selectEl.addEventListener(
      "change",
      async () => {
        const targetId = Number(selectEl.value);
        if (!targetId) return;
        const att = await Zotero.Items.getAsync(targetId);
        if (att && !att.deleted) {
          mountCompareAttachmentInSession(session, att);
        }
      },
      false,
      true
    );
    wrap.appendChild(selectEl);
    session.selectEl = selectEl;

    const makeCmpBtn = (contentNode, titleText, onClick, extraClass = "") => {
      const btn = rDoc.createElement("button");
      btn.type = "button";
      btn.className = `toolbar-button ihv-cmp-btn${extraClass ? ` ${extraClass}` : ""}`;
      btn.title = titleText;
      btn.setAttribute("aria-label", titleText);
      if (typeof contentNode === "string") {
        btn.textContent = contentNode;
      } else if (contentNode) {
        btn.appendChild(contentNode);
      }
      btn.addEventListener(
        "click",
        (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          onClick();
        },
        false,
        true
      );
      return btn;
    };

    // 2. Compare-pane JS toggle (visible only when compare attachment is HTML)
    const btnCompareJs = makeCmpBtn(
      null,
      isZh ? "切换对照窗格 HTML 脚本" : "Toggle compare pane HTML JavaScript",
      () => {
        if (session.compareReader) {
          toggleReaderJsMode(session.compareReader, null)
            .then(() => updateCompareJsMiniButton(session))
            .catch((err) => Zotero.logError(err));
        }
      }
    );
    btnCompareJs.appendChild(createSvgIcon(rDoc, SVG_BOLT, 12));
    const jsLbl = rDoc.createElement("span");
    jsLbl.textContent = "JS";
    btnCompareJs.appendChild(jsLbl);
    session.btnCompareJs = btnCompareJs;
    wrap.appendChild(btnCompareJs);

    // 3. Per-item Sync Scroll toggle button (overrides current item without mutating global default)
    const btnSyncScroll = makeCmpBtn(
      null,
      isZh ? "仅对当前文献切换跟随滚动" : "Toggle synchronized scrolling for this item",
      () => {
        session.syncScroll = !session.syncScroll;
        setCompareSyncOverrideForItem(session.itemScopeKey, session.syncScroll);
        updateCompareSyncScrollButton(session);
        if (session.syncScroll) {
          session.scrollSyncRetries = 0;
          attachCompareScrollSync(session);
        }
      }
    );
    btnSyncScroll.appendChild(createSvgIcon(rDoc, SVG_SYNC_SCROLL, 13));
    const syncLbl = rDoc.createElement("span");
    syncLbl.className = "ihv-sync-label";
    syncLbl.textContent = isZh ? "跟随滚动" : "Sync";
    btnSyncScroll.appendChild(syncLbl);
    session.btnSyncScroll = btnSyncScroll;
    wrap.appendChild(btnSyncScroll);

    // 4. Split ratio preset button (cycles 50:50 -> 35:65 -> 65:35)
    const btnRatio = makeCmpBtn(
      "50:50",
      isZh
        ? "当前分屏比例（点击在 50:50 / 35:65 / 65:35 间快捷切换）"
        : "Split ratio (click to cycle 50:50 / 35:65 / 65:35)",
      () => {
        const cur = Math.round(session.ratio);
        const next = Math.abs(cur - 50) <= 2 ? 35 : Math.abs(cur - 35) <= 2 ? 65 : 50;
        session.ratio = next;
        applyCompareLayout(session);
        saveCompareRatio(next);
      }
    );
    btnRatio.style.minWidth = "38px";
    session.btnRatio = btnRatio;
    wrap.appendChild(btnRatio);

    // 4. Swap panes (zero reload)
    const btnSwap = makeCmpBtn(
      createSvgIcon(rDoc, SVG_SWAP, 13),
      isZh ? "左右/上下位置互换（不重载）" : "Swap panes (zero reload)",
      () => {
        session.swapped = !session.swapped;
        applyCompareLayout(session);
      }
    );
    wrap.appendChild(btnSwap);

    // 5. Toggle horizontal / vertical split
    const btnOrient = makeCmpBtn(
      createSvgIcon(rDoc, SVG_SPLIT_V, 13),
      isZh ? "切换左右 / 上下分屏" : "Toggle horizontal / vertical split",
      () => {
        session.orientation =
          session.orientation === "horizontal" ? "vertical" : "horizontal";
        applyCompareLayout(session);
      }
    );
    session.btnOrient = btnOrient;
    wrap.appendChild(btnOrient);

    // 6. Close compare split
    const btnClose = makeCmpBtn(
      createSvgIcon(rDoc, SVG_CLOSE, 13),
      isZh ? "关闭对比分屏" : "Close compare split",
      () => closeCompareSession(session.tabID),
      "ihv-cmp-close"
    );
    wrap.appendChild(btnClose);

    hostGroup.appendChild(wrap);
    session.controlsWrap = wrap;
    updateCompareRatioIndicators(session);
    updateCompareJsMiniButton(session);
    updateCompareSyncScrollButton(session);
  }

  function attachPrimaryPopupPassthrough(session) {
    try {
      const rWin = session.primaryReader && session.primaryReader._iframeWindow;
      const rDoc = rWin && rWin.document;
      if (!rWin || !rDoc || !rDoc.body || typeof rWin.MutationObserver !== "function") {
        return;
      }
      const syncOverlayVisibility = () => {
        if (!compareSessions.has(session.tabID)) return;
        const hasToolbarPopup = Boolean(
          rDoc.querySelector(".toolbar-popup-overlay, .dialog-popup-overlay")
        );
        const vis = hasToolbarPopup ? "hidden" : "";
        const pe = hasToolbarPopup ? "none" : "";
        session.comparePane.style.visibility = vis;
        session.comparePane.style.pointerEvents = pe;
        session.resizer.style.visibility = vis;
        session.resizer.style.pointerEvents = pe;
      };
      const mo = new rWin.MutationObserver(syncOverlayVisibility);
      mo.observe(rDoc.body, { childList: true, subtree: true });
      session.popupObserver = mo;
      syncOverlayVisibility();
    } catch (e) {
      Zotero.logError(e);
    }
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
    updateCompareJsMiniButton(session);

    if (compareReader._initPromise) {
      compareReader._initPromise
        .then(() => {
          if (compareSessions.get(tabID) === session) {
            if (compareReader._iframeWindow && compareReader._iframeWindow.document) {
              applyEmbeddedCompareBodyClass(compareReader._iframeWindow.document);
            }
            updateCompareJsMiniButton(session);
            session.scrollSyncRetries = 0;
            attachCompareScrollSync(session);
          }
        })
        .catch(() => {});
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
      containerPosition: tabContainer.style.position,
      containerOverflow: tabContainer.style.overflow,
      primaryPosition: primaryBrowser.style.position,
      primaryZIndex: primaryBrowser.style.zIndex,
      primaryWidth: primaryBrowser.style.width,
      primaryHeight: primaryBrowser.style.height,
      primaryPointerEvents: primaryBrowser.style.pointerEvents,
    };

    const resizer = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
    resizer.className = "ihv-compare-resizer";
    resizer.setAttribute("role", "separator");
    resizer.setAttribute("tabindex", "0");
    resizer.setAttribute("aria-valuemin", String(MIN_SPLIT_PCT));
    resizer.setAttribute("aria-valuemax", String(MAX_SPLIT_PCT));
    resizer.title = isZh
      ? "左右/上下拖动调整分屏宽度（双击恢复 50:50，按住 Shift 禁用中线吸附）"
      : "Drag to resize split panes (double-click to reset 50:50, hold Shift for free drag)";

    const resizerGrip = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
    resizerGrip.className = "ihv-compare-resizer-grip";
    resizer.appendChild(resizerGrip);

    const ratioBadge = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
    ratioBadge.className = "ihv-compare-ratio-badge";
    ratioBadge.style.cssText =
      "display:none;position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);padding:3px 8px;border-radius:999px;font-size:11px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;pointer-events:none;z-index:30;background:var(--accent-blue, #4072e5);color:#ffffff;box-shadow:0 2px 8px rgba(0,0,0,0.22);";
    resizer.appendChild(ratioBadge);

    const comparePane = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
    comparePane.className = "ihv-compare-pane";
    comparePane.style.cssText =
      "display:flex;flex-direction:column;overflow:hidden;min-width:0;min-height:0;background:var(--material-background, #ffffff);";

    const compareBody = doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
    compareBody.className = "ihv-compare-body";
    compareBody.style.cssText =
      "display:flex;flex:1 1 0%;min-width:0;min-height:0;overflow:hidden;position:relative;";
    comparePane.appendChild(compareBody);

    const itemScopeKey = getCompareScopeKey(primaryAtt);

    const session = {
      tabID,
      itemScopeKey,
      mainWin,
      primaryReader,
      tabContainer,
      primaryBrowser,
      resizer,
      resizerGrip,
      ratioBadge,
      controlsWrap: null,
      selectEl: null,
      btnCompareJs: null,
      btnSyncScroll: null,
      btnRatio: null,
      btnOrient: null,
      popupObserver: null,
      scrollSyncCleanups: [],
      scrollSyncRafId: null,
      scrollSyncRetries: 0,
      comparePane,
      compareBody,
      compareAttachment: null,
      compareReader: null,
      orientation: "horizontal",
      swapped: Boolean(opts && opts.swapped),
      ratio: getSavedCompareRatio(),
      syncScroll: isCompareSyncEnabledForItem(itemScopeKey),
      toolbarHeight: measurePrimaryToolbarHeight(primaryReader),
      isDragging: false,
      savedStyles,
    };

    // Hover feedback on splitter so it is unmistakably interactive
    resizer.addEventListener("pointerenter", () => {
      if (session.isDragging) return;
      resizer.style.background =
        "color-mix(in srgb, var(--accent-blue, #4072e5) 12%, var(--material-toolbar, #f1f3f5))";
      resizerGrip.style.background = "var(--accent-blue, #4072e5)";
    });
    resizer.addEventListener("pointerleave", () => {
      if (session.isDragging) return;
      resizer.style.background = "var(--material-toolbar, rgba(128,128,128,0.10))";
      resizerGrip.style.background = "var(--fill-tertiary, rgba(128,128,128,0.45))";
    });

    // Double-click splitter to reset cleanly to 50:50
    resizer.addEventListener("dblclick", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      session.ratio = 50;
      applyCompareLayout(session);
      saveCompareRatio(50);
    });

    // Keyboard resize support on splitter (Left/Right/Up/Down ±5%, 0/Enter resets 50:50)
    resizer.addEventListener("keydown", (ev) => {
      const isVert = session.orientation === "vertical";
      const decKey = isVert ? "ArrowUp" : "ArrowLeft";
      const incKey = isVert ? "ArrowDown" : "ArrowRight";
      if (ev.key === decKey) {
        ev.preventDefault();
        session.ratio = clampSplitRatio(session.ratio - 5);
        applyCompareLayout(session);
        saveCompareRatio(session.ratio);
      } else if (ev.key === incKey) {
        ev.preventDefault();
        session.ratio = clampSplitRatio(session.ratio + 5);
        applyCompareLayout(session);
        saveCompareRatio(session.ratio);
      } else if (ev.key === "0" || ev.key === "Enter") {
        ev.preventDefault();
        session.ratio = 50;
        applyCompareLayout(session);
        saveCompareRatio(50);
      }
    });

    // Bulletproof drag-to-resize using Pointer Capture + dual-browser pointer-events shield
    let dragRafId = null;
    let pendingRatio = null;

    const endDrag = (ev) => {
      if (!session.isDragging) return;
      session.isDragging = false;
      if (dragRafId !== null) {
        mainWin.cancelAnimationFrame(dragRafId);
        dragRafId = null;
      }
      if (pendingRatio !== null) {
        session.ratio = pendingRatio;
        pendingRatio = null;
      }
      primaryBrowser.style.pointerEvents = "";
      compareBody.style.pointerEvents = "";
      tabContainer.style.cursor = "";
      ratioBadge.style.display = "none";
      if (ev && typeof ev.pointerId === "number") {
        try {
          resizer.releasePointerCapture(ev.pointerId);
        } catch (e) {
          // ignore if capture already released
        }
      }
      applyCompareLayout(session);
      saveCompareRatio(session.ratio);
    };

    resizer.addEventListener("pointerdown", (downEv) => {
      if (downEv.button !== 0) return;
      downEv.preventDefault();
      downEv.stopPropagation();

      const isVert = session.orientation === "vertical";
      const rect = tabContainer.getBoundingClientRect();
      const total = isVert ? rect.height - session.toolbarHeight : rect.width;
      if (!total || total < 100) return;

      session.isDragging = true;
      primaryBrowser.style.pointerEvents = "none";
      compareBody.style.pointerEvents = "none";
      tabContainer.style.cursor = isVert ? "row-resize" : "col-resize";
      ratioBadge.style.display = "block";
      applyCompareLayout(session);

      try {
        resizer.setPointerCapture(downEv.pointerId);
      } catch (e) {
        // Fallback window listeners handle movement cleanly
      }

      const onMove = (moveEv) => {
        if (!session.isDragging) return;
        const liveRect = tabContainer.getBoundingClientRect();
        const topOffset = isVert ? session.toolbarHeight || 41 : 0;
        const liveTotal = isVert ? liveRect.height - topOffset : liveRect.width;
        if (!liveTotal || liveTotal < 80) return;
        const pos = isVert
          ? moveEv.clientY - (liveRect.top + topOffset)
          : moveEv.clientX - liveRect.left;
        let nextPct = clampSplitRatio((pos / liveTotal) * 100);
        if (!moveEv.shiftKey && Math.abs(nextPct - 50) <= 1.5) {
          nextPct = 50;
        }
        pendingRatio = nextPct;
        if (dragRafId === null) {
          dragRafId = mainWin.requestAnimationFrame(() => {
            dragRafId = null;
            if (pendingRatio !== null) {
              session.ratio = pendingRatio;
              pendingRatio = null;
              applyCompareLayout(session);
            }
          });
        }
      };

      const onUp = (upEv) => {
        resizer.removeEventListener("pointermove", onMove);
        resizer.removeEventListener("pointerup", onUp);
        resizer.removeEventListener("pointercancel", onUp);
        resizer.removeEventListener("lostpointercapture", onUp);
        mainWin.removeEventListener("pointermove", onMove, true);
        mainWin.removeEventListener("pointerup", onUp, true);
        endDrag(upEv);
      };

      resizer.addEventListener("pointermove", onMove);
      resizer.addEventListener("pointerup", onUp);
      resizer.addEventListener("pointercancel", onUp);
      resizer.addEventListener("lostpointercapture", onUp);
      mainWin.addEventListener("pointermove", onMove, true);
      mainWin.addEventListener("pointerup", onUp, true);
    });

    tabContainer.appendChild(resizer);
    tabContainer.appendChild(comparePane);
    compareSessions.set(tabID, session);

    mountCompareControlsIntoSharedToolbar(session, primaryAtt, chosenCompare);
    attachPrimaryPopupPassthrough(session);
    applyCompareLayout(session);
    updateCompareButtonState(primaryReader, true);
    mountCompareAttachmentInSession(session, chosenCompare);
  }

  function closeCompareSession(tabID) {
    const session = compareSessions.get(tabID);
    if (!session) return;
    compareSessions.delete(tabID);

    if (session.popupObserver) {
      try {
        session.popupObserver.disconnect();
      } catch (e) {}
      session.popupObserver = null;
    }

    detachCompareScrollSync(session);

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
      session.tabContainer.style.position = s.containerPosition;
      session.tabContainer.style.overflow = s.containerOverflow;
      session.tabContainer.style.cursor = "";
      session.primaryBrowser.style.position = s.primaryPosition;
      session.primaryBrowser.style.zIndex = s.primaryZIndex;
      session.primaryBrowser.style.width = s.primaryWidth;
      session.primaryBrowser.style.height = s.primaryHeight;
      session.primaryBrowser.style.pointerEvents = s.primaryPointerEvents;
    } catch (e) {}

    clearPrimaryCompareViewportStyles(session.primaryReader);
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
    if (isComparePane) {
      applyEmbeddedCompareBodyClass(doc);
      return null;
    }
    const siblings = getSiblingAttachments(curAtt);
    const comparableSiblings = getComparableSiblingAttachments(curAtt);

    // Nothing to render if PDF-only single attachment
    if (!isSnapshot && siblings.length < 2 && comparableSiblings.length === 0) {
      return null;
    }

    const isZh = isZhLocale();
    ensureReaderToolbarStyle(doc);

    const group = doc.createElement("div");
    group.className =
      reader.tabID && compareSessions.has(reader.tabID)
        ? "ihv-native-toolbar-group ihv-compare-active"
        : "ihv-native-toolbar-group";
    group.style.cssText =
      "display:inline-flex;align-items:center;gap:4px;margin-inline:4px;";

    // 1. JS Interactive toggle button on every Snapshot reader (both primary & compare pane!)
    if (isSnapshot) {
      const btnJs = doc.createElement("button");
      btnJs.type = "button";
      btnJs.className = "toolbar-button ihv-btn-js";
      btnJs.style.cssText =
        "width:auto;min-width:0;height:24px;padding:0 7px;font-size:11.5px;font-weight:600;line-height:1;white-space:nowrap;border-radius:5px;border:1px solid transparent;display:inline-flex;align-items:center;gap:4px;";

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
        "max-width:140px;height:24px;font-size:11.5px;border-radius:4px;border:1px solid var(--color-border, rgba(128,128,128,0.32));background:var(--material-background, transparent);color:inherit;padding:0 6px;cursor:pointer;";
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
      btnCompare.appendChild(createSvgIcon(doc, SVG_SPLIT_H, 14));
      const cmpLabel = doc.createElement("span");
      cmpLabel.className = "ihv-compare-label";
      cmpLabel.textContent = isZh ? "对比" : "Compare";
      btnCompare.appendChild(cmpLabel);
      btnCompare.title = isZh
        ? "在当前标签页开启双原生阅读器分屏对比（支持 HTML/PDF 双侧同时高亮批注）"
        : "Open dual-native-reader split view with a sibling attachment (both panes support full native annotations)";
      btnCompare.style.cssText =
        "width:auto;min-width:0;height:24px;padding:0 7px;font-size:11.5px;font-weight:500;line-height:1;white-space:nowrap;border-radius:5px;border:1px solid transparent;display:inline-flex;align-items:center;gap:4px;";
      const isOpen = compareSessions.has(reader.tabID);
      if (isOpen) {
        btnCompare.setAttribute("aria-pressed", "true");
        btnCompare.style.background =
          "color-mix(in srgb, var(--accent-blue, #4072e5) 14%, transparent)";
        btnCompare.style.color = "var(--accent-blue, #4072e5)";
        btnCompare.style.borderColor =
          "color-mix(in srgb, var(--accent-blue, #4072e5) 32%, transparent)";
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
        clearPrimaryCompareViewportStyles(reader);
        rDoc
          .querySelectorAll(".ihv-native-toolbar-group, style.ihv-toolbar-style")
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

  function registerPreferencePane() {
    if (
      prefPaneID ||
      !Zotero.PreferencePanes ||
      typeof Zotero.PreferencePanes.register !== "function"
    ) {
      return;
    }
    try {
      prefPaneID = Zotero.PreferencePanes.register({
        pluginID: PLUGIN_ID,
        id: "interactive-html-viewer-prefs",
        src: "chrome://interactive-html-viewer/content/preferences.xhtml",
        label: "Interactive HTML Viewer",
        image: ICON_URI,
      });
    } catch (e) {
      Zotero.logError(e);
    }
  }

  function unregisterPreferencePane() {
    if (
      prefPaneID &&
      Zotero.PreferencePanes &&
      typeof Zotero.PreferencePanes.unregister === "function"
    ) {
      try {
        Zotero.PreferencePanes.unregister(prefPaneID);
      } catch (e) {
        Zotero.logError(e);
      }
    }
    prefPaneID = null;
  }

  function onPrefsLoad(win) {
    if (!win || !win.document) return;
    const doc = win.document;
    const isZh = isZhLocale();

    const setText = (id, zh, en) => {
      const el = doc.getElementById(id);
      if (el) el.textContent = isZh ? zh : en;
    };

    setText(
      "ihv-pref-subtitle",
      "全局默认设置对所有文献生效；在阅读器工具栏点击对应按钮可针对单条文献单独覆盖，不影响全局默认。",
      "Global defaults apply to all items. Clicking the toggle in a reader toolbar overrides only that item without changing these defaults."
    );
    setText("ihv-pref-legend-html", "原生 HTML 交互阅读（全局默认）", "Native Interactive HTML Reader (Global Default)");
    setText("ihv-pref-js-label", "默认对本地 HTML 附件启用交互式 JavaScript", "Enable interactive JavaScript for local HTML attachments by default");
    setText(
      "ihv-pref-js-desc",
      "保留全部 Zotero 原生高亮与批注，外联网络仍受原生 BlockingObserver 隔离。单篇附件可在工具栏「JS」按钮单独覆盖。",
      "Preserves full native Zotero annotations while BlockingObserver keeps external network requests blocked. Individual attachments can still be overridden via the toolbar JS button."
    );
    setText("ihv-pref-js-overrides-reset", "重置单篇覆盖", "Reset Per-Attachment Overrides");

    setText("ihv-pref-legend-compare", "双栏对比阅读（全局默认）", "Split-Screen Compare (Global Default)");
    setText("ihv-pref-sync-label", "双栏对比时默认开启「跟随滚动」", "Enable Sync Scroll by default in Compare mode");
    setText(
      "ihv-pref-sync-desc",
      "默认关闭。开启后滚动任一侧窗格时另一侧按阅读进度等比同步滚动；单条文献仍可在共享工具栏「跟随滚动」按钮单独切换，不改变此全局默认。",
      "OFF by default. When enabled, scrolling either pane proportionally scrolls the other. You can still toggle Sync Scroll per item in the shared Compare toolbar without changing this global default."
    );
    setText("ihv-pref-sync-overrides-reset", "重置单条文献覆盖", "Reset Per-Item Overrides");
    setText("ihv-pref-ratio-reset", "恢复 50:50", "Reset 50:50");

    const jsCheck = doc.getElementById("ihv-pref-js-default");
    const syncCheck = doc.getElementById("ihv-pref-sync-default");
    const jsInfo = doc.getElementById("ihv-pref-js-overrides-info");
    const jsResetBtn = doc.getElementById("ihv-pref-js-overrides-reset");
    const syncInfo = doc.getElementById("ihv-pref-sync-overrides-info");
    const syncResetBtn = doc.getElementById("ihv-pref-sync-overrides-reset");
    const ratioInfo = doc.getElementById("ihv-pref-ratio-info");
    const ratioResetBtn = doc.getElementById("ihv-pref-ratio-reset");

    const refreshCounters = () => {
      const jsCount = Object.keys(getJsOverrides()).length;
      if (jsInfo) {
        jsInfo.textContent = isZh
          ? `当前已有 ${jsCount} 篇 HTML 附件单独覆盖了全局 JS 设置`
          : `${jsCount} HTML attachment(s) currently have per-attachment JS overrides`;
      }
      if (jsResetBtn) jsResetBtn.disabled = jsCount === 0;

      const syncCount = Object.keys(getCompareSyncOverrides()).length;
      if (syncInfo) {
        syncInfo.textContent = isZh
          ? `当前已有 ${syncCount} 条文献单独覆盖了全局「跟随滚动」设置`
          : `${syncCount} item(s) currently have per-item Sync Scroll overrides`;
      }
      if (syncResetBtn) syncResetBtn.disabled = syncCount === 0;

      const leftPct = Math.round(getSavedCompareRatio());
      if (ratioInfo) {
        ratioInfo.textContent = isZh
          ? `当前记忆的分屏宽度比例：${leftPct}:${100 - leftPct}`
          : `Remembered split ratio: ${leftPct}:${100 - leftPct}`;
      }
      if (ratioResetBtn) ratioResetBtn.disabled = leftPct === 50;
    };

    if (jsCheck) {
      jsCheck.checked = getDefaultJsEnabled();
      jsCheck.addEventListener("change", () => {
        setDefaultJsEnabled(jsCheck.checked);
        refreshCounters();
      });
    }

    if (syncCheck) {
      syncCheck.checked = getDefaultCompareSyncScroll();
      syncCheck.addEventListener("change", () => {
        setDefaultCompareSyncScroll(syncCheck.checked);
        refreshCounters();
      });
    }

    if (jsResetBtn) {
      jsResetBtn.addEventListener("click", () => {
        clearAllJsOverrides();
        refreshCounters();
      });
    }

    if (syncResetBtn) {
      syncResetBtn.addEventListener("click", () => {
        clearAllCompareSyncOverrides();
        refreshCounters();
      });
    }

    if (ratioResetBtn) {
      ratioResetBtn.addEventListener("click", () => {
        saveCompareRatio(50);
        for (const session of compareSessions.values()) {
          session.ratio = 50;
          applyCompareLayout(session);
        }
        refreshCounters();
      });
    }

    refreshCounters();
  }

  Zotero.InteractiveHTMLViewer = {
    async startup() {
      for (const win of Zotero.getMainWindows()) {
        injectLocalization(win);
        attachWindowListeners(win);
      }
      registerNotifier();
      registerMenus();
      registerPreferencePane();
      upgradeExistingSnapshotReaders();
      registerNativeReaderToolbar();
      installSiblingSingleTabHook();
      Zotero.debug("[InteractiveHTMLViewer] Started v2.1.0 (Native Reader Enhancement)");
    },

    onMainWindowLoad(win) {
      injectLocalization(win);
      attachWindowListeners(win);
    },

    onMainWindowUnload(win) {
      detachWindowListeners(win);
    },

    onPrefsLoad,
    toggleReaderJsMode,
    openCompareSession,
    closeCompareSession,
    toggleCompareSession,
    compareSessions,

    shutdown() {
      uninstallSiblingSingleTabHook();
      unregisterNativeReaderToolbar();
      unregisterPreferencePane();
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
