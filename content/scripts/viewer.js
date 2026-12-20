/* global Zotero, Services */

(function () {
  const PLUGIN_ID = "interactive-html-viewer@loveychen.github.io";
  const TAB_TYPE = "interactivehtml";
  const FTL_FILE = "interactive-html-viewer.ftl";
  const ICON_URI = "chrome://interactive-html-viewer/content/icons/icon.svg";
  const HOST_URI = "chrome://interactive-html-viewer/content/host.html";
  const PDFJS_VIEWER_URI = "resource://zotero/reader/pdf/web/viewer.html?file=";
  const PREF_DEFAULT_FOR_HTML = "extensions.interactiveHtmlViewer.defaultForHtml";

  const registeredMenus = [];
  const activeTabCleanups = new Map();
  const activeTabs = new Map();
  const registeredWindows = new Set();
  const originalGetStateMap = new WeakMap();
  let originalFileHandlersOpen = null;
  let bypassNextHookForItemID = null;
  let readerToolbarHandler = null;

  function isZhLocale() {
    return /^zh/i.test(Zotero.locale || "");
  }

  function getDefaultForHtml() {
    try {
      const val = Zotero.Prefs.get(PREF_DEFAULT_FOR_HTML, true);
      return val === undefined ? true : Boolean(val);
    } catch (e) {
      return true;
    }
  }

  function setDefaultForHtml(enabled) {
    try {
      Zotero.Prefs.set(PREF_DEFAULT_FOR_HTML, Boolean(enabled), true);
    } catch (e) {
      Zotero.logError(e);
    }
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

  function getAttachmentKind(item) {
    if (!item) return "FILE";
    if (item.attachmentLinkMode === Zotero.Attachments.LINK_MODE_LINKED_URL) return "URL";
    if (isPdfAttachment(item)) return "PDF";
    if (isHtmlAttachment(item)) return "HTML";
    const mime = (item.attachmentContentType || "").toLowerCase();
    const fname = (item.attachmentFilename || "").toLowerCase();
    if (mime === "application/epub+zip" || fname.endsWith(".epub")) return "EPUB";
    return "FILE";
  }

  function isCompareSupportedAttachment(item) {
    return Boolean(item && !item.deleted && (isHtmlAttachment(item) || isPdfAttachment(item)));
  }

  function pickBestHtmlAttachment(attIDs) {
    if (!attIDs || attIDs.length === 0) return null;
    const atts = Zotero.Items.get(attIDs).filter(isHtmlAttachment);
    if (atts.length === 0) return null;
    atts.sort((a, b) => {
      const aSnap =
        (a.getField("title") || "").trim().toLowerCase() === "snapshot" ? 1 : 0;
      const bSnap =
        (b.getField("title") || "").trim().toLowerCase() === "snapshot" ? 1 : 0;
      if (aSnap !== bSnap) return aSnap - bSnap;
      return (b.dateAdded || "").localeCompare(a.dateAdded || "");
    });
    return atts[0];
  }

  function findHtmlAttachment(items) {
    if (!Array.isArray(items) || items.length === 0) {
      return null;
    }
    const validItems = items.filter(Boolean);
    if (validItems.length === 0) {
      return null;
    }

    for (const item of validItems) {
      if (isHtmlAttachment(item)) {
        return item;
      }
    }

    if (validItems.length === 1) {
      const single = validItems[0];
      if (typeof single.isRegularItem === "function" && single.isRegularItem()) {
        return pickBestHtmlAttachment(single.getAttachments());
      }
      // If a non-HTML attachment (e.g. PDF tab or PDF row) is selected, look up sibling HTML on its parent item
      if (
        typeof single.isAttachment === "function" &&
        single.isAttachment() &&
        single.parentItem &&
        typeof single.parentItem.isRegularItem === "function" &&
        single.parentItem.isRegularItem()
      ) {
        return pickBestHtmlAttachment(single.parentItem.getAttachments());
      }
    }

    return null;
  }

  function findComparePair(items) {
    if (!Array.isArray(items) || items.length === 0) return null;
    const validItems = items.filter(Boolean);
    if (validItems.length !== 1) return null;
    const single = validItems[0];
    const htmlAtt = findHtmlAttachment([single]);
    if (!htmlAtt) return null;

    // If user invoked on a specific non-HTML attachment (e.g. PDF tab), pair that exact attachment with sibling HTML
    if (
      typeof single.isAttachment === "function" &&
      single.isAttachment() &&
      single.id !== htmlAtt.id &&
      isCompareSupportedAttachment(single)
    ) {
      return { primaryHtml: htmlAtt, compareAtt: single };
    }

    const candidates = getComparableSiblingAttachments(htmlAtt);
    if (candidates.length === 0) return null;
    // Prefer PDF first when comparing from a parent item, else first sibling HTML
    candidates.sort((a, b) => {
      const score = (x) => (x.kind === "PDF" ? 0 : 1);
      return score(a) - score(b);
    });
    return { primaryHtml: htmlAtt, compareAtt: candidates[0].item };
  }

  async function computeTabTitle(attachment, fallbackTitle) {
    if (!attachment) {
      return fallbackTitle || "HTML [JS]";
    }
    let baseTitle = "";
    try {
      if (typeof attachment.getTabTitle === "function") {
        baseTitle = await attachment.getTabTitle();
      }
    } catch (e) {
      Zotero.logError(e);
    }
    if (!baseTitle) {
      const parentTitle = attachment.parentItem
        ? attachment.parentItem.getDisplayTitle()
        : "";
      const attTitle =
        attachment.getField("title") || attachment.attachmentFilename || "HTML";
      baseTitle =
        parentTitle && parentTitle !== attTitle
          ? `${attTitle} - ${parentTitle}`
          : attTitle;
    }
    const clean = String(baseTitle).replace(/[\u0000-\u001F\u007F-\u009F]/g, "").trim();
    if (!clean) {
      return fallbackTitle || "HTML [JS]";
    }
    return clean.endsWith(" [JS]") ? clean : `${clean} [JS]`;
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
        kind: getAttachmentKind(a),
        title: a.getField("title") || a.attachmentFilename || `#${a.id}`,
        current: a.id === attachment.id,
        comparable: isCompareSupportedAttachment(a),
      }));
  }

  function getComparableSiblingAttachments(attachment) {
    return getSiblingAttachments(attachment).filter(
      (s) => !s.current && s.comparable
    );
  }

  function updateAttachmentControls(hostDoc, primaryAttachment, compareAttachment) {
    try {
      const siblings = getSiblingAttachments(primaryAttachment);

      // 1. Primary toolbar sibling attachment switcher
      const select = hostDoc && hostDoc.getElementById("att-switcher");
      if (select) {
        if (siblings.length < 2) {
          select.hidden = true;
        } else {
          select.dataset.currentId = String(primaryAttachment.id);
          while (select.firstChild) {
            select.firstChild.remove();
          }
          for (const s of siblings) {
            const opt = hostDoc.createElement("option");
            opt.value = String(s.id);
            opt.textContent = `[${s.kind}] ${s.title}`;
            if (s.current) {
              opt.selected = true;
            }
            select.appendChild(opt);
          }
          select.value = String(primaryAttachment.id);
          select.hidden = false;
        }
      }

      // 2. Compare button & Compare pane sibling attachment dropdown (same item ONLY!)
      const comparableSiblings = siblings.filter((s) => !s.current && s.comparable);
      const btnCompare = hostDoc && hostDoc.getElementById("btn-compare");
      if (btnCompare) {
        btnCompare.hidden = comparableSiblings.length === 0;
      }

      const compareSelect = hostDoc && hostDoc.getElementById("compare-switcher");
      if (compareSelect) {
        while (compareSelect.firstChild) {
          compareSelect.firstChild.remove();
        }
        const activeCompareId = compareAttachment ? compareAttachment.id : null;
        for (const s of comparableSiblings) {
          const opt = hostDoc.createElement("option");
          opt.value = String(s.id);
          opt.textContent = `[${s.kind}] ${s.title}`;
          if (s.id === activeCompareId) {
            opt.selected = true;
          }
          compareSelect.appendChild(opt);
        }
        if (activeCompareId && comparableSiblings.some((s) => s.id === activeCompareId)) {
          compareSelect.value = String(activeCompareId);
        }
      }
    } catch (e) {
      Zotero.logError(e);
    }
  }

  function syncSidebarButtonState(hostDoc, isOpen) {
    try {
      const btn = hostDoc && hostDoc.getElementById("btn-sidebar");
      if (btn) {
        btn.setAttribute("aria-pressed", isOpen ? "true" : "false");
      }
    } catch (e) {
      // ignore
    }
  }

  function waitForPdfViewerReady(frame, timeoutMs) {
    return new Promise((resolve, reject) => {
      const deadline = Date.now() + (timeoutMs || 10000);
      function check() {
        try {
          const cw = frame.contentWindow;
          const unwrapped = cw && (cw.wrappedJSObject || cw);
          if (
            unwrapped &&
            unwrapped.PDFViewerApplication &&
            unwrapped.PDFViewerApplication.initializedPromise
          ) {
            resolve({ pdfWin: cw, pdfApp: unwrapped.PDFViewerApplication });
            return;
          }
        } catch (e) {
          // keep polling
        }
        if (Date.now() > deadline) {
          reject(new Error("Timed out waiting for Zotero PDF.js viewer"));
          return;
        }
        setTimeout(check, 50);
      }
      check();
    });
  }

  function waitForHostReady(browser, timeoutMs) {
    return new Promise((resolve, reject) => {
      const deadline = Date.now() + (timeoutMs || 15000);
      function check() {
        try {
          const cw = browser.contentWindow;
          const cdoc = browser.contentDocument;
          const unwrapped = cw && (cw.wrappedJSObject || cw);
          if (
            cw &&
            cdoc &&
            cdoc.readyState === "complete" &&
            cdoc.getElementById("ihv-frame") &&
            unwrapped &&
            unwrapped.__ihvReady
          ) {
            resolve({ hostWin: cw, hostDoc: cdoc });
            return;
          }
        } catch (e) {
          // continue polling until ready
        }
        if (Date.now() > deadline) {
          reject(new Error("Timed out waiting for Interactive HTML Viewer host"));
          return;
        }
        setTimeout(check, 40);
      }
      check();
    });
  }

  async function openNativeReader(attachment, options = {}) {
    bypassNextHookForItemID = attachment.id;
    try {
      await Zotero.Reader.open(
        attachment.id,
        null,
        Object.assign({ openInWindow: false }, options)
      );
    } finally {
      setTimeout(() => {
        if (bypassNextHookForItemID === attachment.id) {
          bypassNextHookForItemID = null;
        }
      }, 500);
    }
  }

  async function mountInteractiveViewer({ mainWin, id, container, attachment, filePath }) {
    let cleanupFns = [];
    const runCleanup = () => {
      for (const fn of cleanupFns) {
        try {
          fn();
        } catch (e) {
          Zotero.logError(e);
        }
      }
      cleanupFns = [];
      activeTabCleanups.delete(id);
      activeTabs.delete(id);
    };
    activeTabCleanups.set(id, runCleanup);

    const tabEntry = mainWin.Zotero_Tabs._getTab(id).tab;
    if (tabEntry) {
      const prevOnClose = tabEntry.onClose;
      tabEntry.onClose = () => {
        runCleanup();
        if (typeof prevOnClose === "function" && prevOnClose !== runCleanup) {
          try {
            prevOnClose();
          } catch (e) {
            Zotero.logError(e);
          }
        }
      };
    }

    // Clear any stale children before mounting
    while (container.firstChild) {
      container.firstChild.remove();
    }

    const doc = mainWin.document;
    // Matches Zotero's own reader.js chrome/resource <browser> container pattern
    const browser = doc.createXULElement("browser");
    browser.setAttribute("class", "reader");
    browser.setAttribute("flex", "1");
    browser.setAttribute("type", "content");
    browser.setAttribute("transparent", "true");
    browser.setAttribute("tooltip", "html-tooltip");
    browser.setAttribute("src", HOST_URI);
    browser.style.cssText = "flex: 1 1 auto; width: 100%; height: 100%; border: none;";
    container.appendChild(browser);

    const state = {
      id,
      mainWin,
      container,
      browser,
      hostWin: null,
      hostDoc: null,
      primaryAttachment: attachment,
      primaryFilePath: filePath,
      compareAttachment: null,
      compareOpen: false,
      switchPrimary: null,
      loadCompareTarget: null,
    };
    activeTabs.set(id, state);

    const loadPrimaryFromDisk = async (hostDoc) => {
      const htmlStr = await Zotero.File.getContentsAsync(state.primaryFilePath);
      const frame = hostDoc.getElementById("ihv-frame");
      if (frame) {
        frame.setAttribute("srcdoc", htmlStr);
      }
      updateAttachmentControls(hostDoc, state.primaryAttachment, state.compareAttachment);
    };

    const setCompareStatus = (hostDoc, message) => {
      const el = hostDoc && hostDoc.getElementById("compare-status");
      if (!el) return;
      if (message) {
        el.textContent = message;
        el.hidden = false;
      } else {
        el.hidden = true;
      }
    };

    const loadCompareTarget = async (targetAttachment, opts = {}) => {
      const hostDoc = state.hostDoc;
      if (!hostDoc || !targetAttachment) return;

      // Enforce strictly same-parent sibling attachment comparison
      const primaryParentID = state.primaryAttachment && state.primaryAttachment.parentItemID;
      if (
        !primaryParentID ||
        targetAttachment.parentItemID !== primaryParentID ||
        targetAttachment.id === state.primaryAttachment.id
      ) {
        return;
      }

      const stage = hostDoc.getElementById("ihv-stage");
      const btnCompare = hostDoc.getElementById("btn-compare");
      const compareFrame = hostDoc.getElementById("ihv-compare-frame");
      const btnSwap = hostDoc.getElementById("btn-compare-swap");

      state.compareOpen = true;
      state.compareAttachment = targetAttachment;
      if (stage) {
        stage.classList.add("is-split");
        if (typeof opts.compareOnLeft === "boolean") {
          stage.classList.toggle("is-swapped", opts.compareOnLeft);
        }
      }
      if (btnCompare) btnCompare.setAttribute("aria-pressed", "true");
      if (btnSwap) btnSwap.disabled = false;
      updateAttachmentControls(hostDoc, state.primaryAttachment, state.compareAttachment);

      const isZh = isZhLocale();
      setCompareStatus(hostDoc, isZh ? "正在加载对比附件…" : "Loading sibling attachment…");

      try {
        const targetPath = await targetAttachment.getFilePathAsync();
        if (!targetPath || !Zotero.File.pathToFile(targetPath).exists()) {
          setCompareStatus(
            hostDoc,
            isZh
              ? "未找到该附件的本地文件（可能尚未从云端下载）。"
              : "Local attachment file not found (it may not be downloaded yet)."
          );
          return;
        }

        if (isHtmlAttachment(targetAttachment)) {
          const htmlStr = await Zotero.File.getContentsAsync(targetPath);
          compareFrame.removeAttribute("src");
          compareFrame.setAttribute("srcdoc", htmlStr);
          setCompareStatus(hostDoc, null);
        } else if (isPdfAttachment(targetAttachment)) {
          const bytes = await mainWin.IOUtils.read(targetPath);
          compareFrame.removeAttribute("srcdoc");
          compareFrame.setAttribute("src", PDFJS_VIEWER_URI);
          const { pdfWin, pdfApp } = await waitForPdfViewerReady(compareFrame, 12000);
          await pdfApp.initializedPromise;
          const openArgs = mainWin.Cu.cloneInto({ data: bytes }, pdfWin);
          await pdfApp.open(openArgs);
          setCompareStatus(hostDoc, null);
        } else {
          setCompareStatus(
            hostDoc,
            isZh
              ? "对比分屏仅支持同文献下的 HTML 或 PDF 附件。"
              : "Compare view supports HTML and PDF sibling attachments."
          );
        }
      } catch (e) {
        Zotero.logError(e);
        setCompareStatus(
          hostDoc,
          (isZh ? "加载对比附件失败：" : "Failed to load attachment: ") + String(e)
        );
      }
    };

    const switchPrimary = async (newAttachment) => {
      if (!newAttachment || !isHtmlAttachment(newAttachment)) return false;
      const newFilePath = await newAttachment.getFilePathAsync();
      if (!newFilePath || !Zotero.File.pathToFile(newFilePath).exists()) {
        mainWin.alert(
          isZhLocale()
            ? "未找到本地 HTML 附件文件（可能尚未从云端下载）。"
            : "Local HTML attachment file not found (it may not be downloaded yet)."
        );
        return false;
      }

      const oldPrimary = state.primaryAttachment;
      const shouldAutoSwapCompare =
        state.compareOpen &&
        state.compareAttachment &&
        state.compareAttachment.id === newAttachment.id &&
        oldPrimary &&
        oldPrimary.id !== newAttachment.id;

      state.primaryAttachment = newAttachment;
      state.primaryFilePath = newFilePath;

      const tabObj = mainWin.Zotero_Tabs._getTab(id).tab;
      if (tabObj) {
        tabObj.data = Object.assign({}, tabObj.data, {
          itemID: newAttachment.id,
          parentItemID: newAttachment.parentItemID || null,
          filePath: newFilePath,
        });
      }

      if (state.hostDoc) {
        await loadPrimaryFromDisk(state.hostDoc);
      }

      await mainWin.Zotero_Tabs.rename(id);

      if (shouldAutoSwapCompare) {
        await loadCompareTarget(oldPrimary);
      }
      return true;
    };

    state.switchPrimary = switchPrimary;
    state.loadCompareTarget = loadCompareTarget;

    try {
      const { hostWin, hostDoc } = await waitForHostReady(browser, 15000);
      state.hostWin = hostWin;
      state.hostDoc = hostDoc;

      const chk = hostDoc.getElementById("chk-default-html");
      if (chk) {
        chk.checked = getDefaultForHtml();
      }
      updateAttachmentControls(hostDoc, state.primaryAttachment, state.compareAttachment);
      syncSidebarButtonState(
        hostDoc,
        Boolean(mainWin.ZoteroContextPane && !mainWin.ZoteroContextPane.collapsed)
      );

      const onHostAction = (ev) => {
        try {
          let detail = ev && ev.detail;
          if (typeof detail === "string") {
            detail = JSON.parse(detail);
          } else if (detail && detail.wrappedJSObject) {
            detail = detail.wrappedJSObject;
          }
          if (!detail || !detail.action) return;
          switch (detail.action) {
            case "reload":
              loadPrimaryFromDisk(hostDoc).catch((e) => Zotero.logError(e));
              if (state.compareOpen && state.compareAttachment) {
                loadCompareTarget(state.compareAttachment).catch((e) => Zotero.logError(e));
              }
              break;
            case "setZoom":
              if (typeof detail.zoom === "number") {
                browser.fullZoom = detail.zoom;
              }
              break;
            case "openNative":
              openNativeReader(state.primaryAttachment).catch((e) => Zotero.logError(e));
              break;
            case "openExternalFile": {
              const curFile = Zotero.File.pathToFile(state.primaryFilePath);
              try {
                Zotero.launchFile(state.primaryFilePath);
              } catch (e) {
                Zotero.launchURL(Services.io.newFileURI(curFile).spec);
              }
              break;
            }
            case "openExternalUrl":
              if (typeof detail.url === "string" && /^https?:\/\//i.test(detail.url)) {
                Zotero.launchURL(detail.url);
              }
              break;
            case "setDefaultForHtml":
              setDefaultForHtml(Boolean(detail.enabled));
              break;
            case "switchAttachment":
              if (detail.itemID) {
                handleSiblingSwitch(state, detail.itemID).catch((e) => Zotero.logError(e));
              }
              break;
            case "toggleContextPane":
              if (
                mainWin.ZoteroContextPane &&
                typeof mainWin.ZoteroContextPane.togglePane === "function"
              ) {
                mainWin.ZoteroContextPane.togglePane();
                syncSidebarButtonState(hostDoc, !mainWin.ZoteroContextPane.collapsed);
              }
              break;
            case "compareOpened": {
              state.compareOpen = true;
              const candidates = getComparableSiblingAttachments(state.primaryAttachment);
              const existingStillValid =
                state.compareAttachment &&
                candidates.some((c) => c.id === state.compareAttachment.id);
              const nextTarget = existingStillValid
                ? state.compareAttachment
                : candidates[0] && candidates[0].item;
              if (nextTarget) {
                loadCompareTarget(nextTarget).catch((e) => Zotero.logError(e));
              }
              break;
            }
            case "compareClosed":
              state.compareOpen = false;
              break;
            case "selectCompareTarget":
              if (detail.itemID) {
                Zotero.Items.getAsync(detail.itemID)
                  .then((targetItem) => {
                    if (targetItem) {
                      return loadCompareTarget(targetItem);
                    }
                  })
                  .catch((e) => Zotero.logError(e));
              }
              break;
            case "swapCompare":
              // Visual swap (.is-swapped) already toggled cleanly in host.html for both HTML & PDF!
              break;
          }
        } catch (e) {
          Zotero.logError(e);
        }
      };
      // wantsUntrusted=true is required in Gecko for chrome listeners receiving content CustomEvents
      hostWin.addEventListener("ihv-action", onHostAction, false, true);
      cleanupFns.push(() => {
        try {
          hostWin.removeEventListener("ihv-action", onHostAction, false);
        } catch (e) {
          // ignore during teardown
        }
      });

      const onTabSelectChange = (ev) => {
        if (ev && ev.detail && ev.detail.selected) {
          updateAttachmentControls(hostDoc, state.primaryAttachment, state.compareAttachment);
          syncSidebarButtonState(
            hostDoc,
            Boolean(mainWin.ZoteroContextPane && !mainWin.ZoteroContextPane.collapsed)
          );
        }
      };
      container.addEventListener("tab-selection-change", onTabSelectChange);
      cleanupFns.push(() => {
        try {
          container.removeEventListener("tab-selection-change", onTabSelectChange);
        } catch (e) {
          // ignore
        }
      });

      const onContextPaneToggle = (ev) => {
        syncSidebarButtonState(hostDoc, Boolean(ev && ev.detail && ev.detail.open));
      };
      container.addEventListener("tab-context-pane-toggle", onContextPaneToggle);
      cleanupFns.push(() => {
        try {
          container.removeEventListener("tab-context-pane-toggle", onContextPaneToggle);
        } catch (e) {
          // ignore
        }
      });

      await loadPrimaryFromDisk(hostDoc);

      // Forward Cmd+F / Cmd+R from main Zotero window when this tab is active
      const onKeyDown = (e) => {
        if (mainWin.Zotero_Tabs.selectedID !== id) return;
        const accel = Zotero.isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
        if (!accel || e.altKey) return;
        const k = (e.key || "").toLowerCase();
        if (k === "f") {
          e.preventDefault();
          e.stopPropagation();
          const fi = hostDoc.getElementById("find-input");
          if (fi) {
            fi.focus();
            fi.select();
          }
        } else if (k === "r") {
          e.preventDefault();
          e.stopPropagation();
          loadPrimaryFromDisk(hostDoc).catch((err) => Zotero.logError(err));
        }
      };
      mainWin.addEventListener("keydown", onKeyDown, true);
      cleanupFns.push(() => mainWin.removeEventListener("keydown", onKeyDown, true));
    } catch (e) {
      Zotero.logError(e);
    }
  }

  async function handleSiblingSwitch(state, targetItemID) {
    const target = await Zotero.Items.getAsync(targetItemID);
    if (!target || !target.isAttachment()) return;

    // HTML -> HTML of the same item: swap in-place inside the same tab!
    if (isHtmlAttachment(target)) {
      await state.switchPrimary(target);
      return;
    }

    const mainWin = state.mainWin;
    const tabs = mainWin.Zotero_Tabs;

    // Non-HTML (PDF/EPUB/URL): if already open in a reader tab, switch to it
    const existingTab = (tabs._tabs || []).find(
      (t) => t.data && t.data.itemID === target.id
    );
    if (existingTab) {
      tabs.select(existingTab.id);
      return;
    }

    if (target.attachmentLinkMode === Zotero.Attachments.LINK_MODE_LINKED_URL) {
      mainWin.ZoteroPane.viewAttachment(target.id);
      return;
    }

    // If compare pane is NOT active, replace this tab at the same index so we don't spawn extra tabs
    if (!state.compareOpen) {
      const { tabIndex } = tabs._getTab(state.id);
      await openNativeReader(target, {
        tabIndex: tabIndex > 0 ? tabIndex : undefined,
      });
      tabs.close(state.id);
    } else {
      await openNativeReader(target);
    }
  }

  async function openInteractiveTab(attachment, win, options = {}) {
    const mainWin = win || Zotero.getMainWindow();
    if (!mainWin || !mainWin.Zotero_Tabs) {
      return;
    }

    registerTabSupport(mainWin);

    const isZh = isZhLocale();
    const filePath = await attachment.getFilePathAsync();
    if (!filePath) {
      mainWin.alert(
        isZh
          ? "未找到本地 HTML 附件文件（可能尚未从云端下载）。"
          : "Local HTML attachment file not found (it may not be downloaded yet)."
      );
      return;
    }

    const nsFile = Zotero.File.pathToFile(filePath);
    if (!nsFile.exists()) {
      mainWin.alert(
        (isZh ? "本地 HTML 文件不存在：\n" : "Local HTML file does not exist:\n") +
          filePath
      );
      return;
    }

    const tabs = mainWin.Zotero_Tabs;

    if (!options.allowDuplicate) {
      // 1. Reuse existing interactive tab if already open for this exact attachment
      const exactMatch = (tabs._tabs || []).find((t) => {
        const parsed = tabs.parseTabType(t.type);
        return (
          parsed.tabContentType === TAB_TYPE &&
          t.data &&
          t.data.itemID === attachment.id
        );
      });
      if (exactMatch) {
        if (!exactMatch.title) {
          tabs.rename(exactMatch.id);
        }
        tabs.select(exactMatch.id);
        if (options.compareAttachment) {
          const ctrl = activeTabs.get(exactMatch.id);
          if (ctrl && typeof ctrl.loadCompareTarget === "function") {
            await ctrl.loadCompareTarget(options.compareAttachment, {
              compareOnLeft: Boolean(options.compareOnLeft),
            });
          }
        }
        return;
      }

      // 2. Reuse existing interactive tab of the SAME parent item in-place (zero new tab!)
      if (attachment.parentItemID) {
        const siblingTab = (tabs._tabs || []).find((t) => {
          const parsed = tabs.parseTabType(t.type);
          if (parsed.tabContentType !== TAB_TYPE || !t.data) return false;
          if (t.data.parentItemID === attachment.parentItemID) return true;
          const otherItem = t.data.itemID ? Zotero.Items.get(t.data.itemID) : null;
          return Boolean(otherItem && otherItem.parentItemID === attachment.parentItemID);
        });
        if (siblingTab) {
          const ctrl = activeTabs.get(siblingTab.id);
          if (ctrl && typeof ctrl.switchPrimary === "function") {
            await ctrl.switchPrimary(attachment);
            tabs.select(siblingTab.id);
            if (options.compareAttachment && typeof ctrl.loadCompareTarget === "function") {
              await ctrl.loadCompareTarget(options.compareAttachment, {
                compareOnLeft: Boolean(options.compareOnLeft),
              });
            }
            return;
          }
        }
      }
    }

    // 3. If currently on a native reader tab of the SAME parent item, replace it at the same index
    let replaceReaderTabID = null;
    let replaceIndex = options.tabIndex;
    if (
      !options.allowDuplicate &&
      !options.keepNativeTab &&
      attachment.parentItemID
    ) {
      const currentTab = tabs._getTab(tabs.selectedID);
      if (currentTab && currentTab.tab) {
        const parsed = tabs.parseTabType(currentTab.tab.type);
        if (
          parsed.tabContentType === "reader" &&
          currentTab.tab.data &&
          currentTab.tab.data.itemID
        ) {
          const curAtt = Zotero.Items.get(currentTab.tab.data.itemID);
          if (curAtt && curAtt.parentItemID === attachment.parentItemID) {
            replaceReaderTabID = currentTab.tab.id;
            replaceIndex = currentTab.tabIndex;
          }
        }
      }
    }

    const tabTitle = await computeTabTitle(attachment);
    const tabId = `ihv-${attachment.id}-${Date.now()}`;

    const addOpts = {
      id: tabId,
      type: TAB_TYPE,
      title: tabTitle,
      data: {
        itemID: attachment.id,
        parentItemID: attachment.parentItemID || null,
        filePath,
      },
      select: !options.openInBackground,
      onClose: () => {
        const cleanup = activeTabCleanups.get(tabId);
        if (cleanup) cleanup();
      },
    };
    if (Number.isInteger(replaceIndex) && replaceIndex > 0) {
      addOpts.index = replaceIndex;
    }

    const { id, container } = tabs.add(addOpts);
    if (replaceReaderTabID) {
      try {
        tabs.close(replaceReaderTabID);
      } catch (e) {
        Zotero.logError(e);
      }
    }
    await mountInteractiveViewer({ mainWin, id, container, attachment, filePath });
    if (options.compareAttachment) {
      const ctrl = activeTabs.get(id);
      if (ctrl && typeof ctrl.loadCompareTarget === "function") {
        await ctrl.loadCompareTarget(options.compareAttachment, {
          compareOnLeft: Boolean(options.compareOnLeft),
        });
      }
    }
  }

  function registerTabSupport(win) {
    if (!win || !win.Zotero_Tabs) return;
    const tabs = win.Zotero_Tabs;

    if (
      Array.isArray(tabs._hasContextPaneTypes) &&
      !tabs._hasContextPaneTypes.includes(TAB_TYPE)
    ) {
      tabs._hasContextPaneTypes.push(TAB_TYPE);
    }
    if (
      Array.isArray(tabs._hasNoteContextTypes) &&
      !tabs._hasNoteContextTypes.includes(TAB_TYPE)
    ) {
      tabs._hasNoteContextTypes.push(TAB_TYPE);
    }

    if (tabs.tabHooks) {
      if (tabs.tabHooks.getTitle) {
        tabs.tabHooks.getTitle[TAB_TYPE] = async (tab) => {
          const itemID = tab && tab.data && tab.data.itemID;
          const item = itemID ? Zotero.Items.get(itemID) : null;
          return computeTabTitle(item, tab && tab.title);
        };
      }
      if (tabs.tabHooks.refocus) {
        tabs.tabHooks.refocus[TAB_TYPE] = async (tab) => {
          try {
            const container = win.document.getElementById(tab.id);
            const browser = container && container.querySelector("browser.reader");
            if (browser) {
              browser.focus();
            }
          } catch (e) {
            // ignore
          }
        };
      }
      if (tabs.tabHooks.duplicate) {
        tabs.tabHooks.duplicate[TAB_TYPE] = async (tab, tabIndex) => {
          const itemID = tab && tab.data && tab.data.itemID;
          if (!itemID) return;
          const item = await Zotero.Items.getAsync(itemID);
          if (item) {
            await openInteractiveTab(item, win, {
              allowDuplicate: true,
              tabIndex: tabIndex + 1,
            });
          }
        };
      }
      if (tabs.tabHooks.undoClose) {
        tabs.tabHooks.undoClose[TAB_TYPE] = async (tab) => {
          const itemID = tab && tab.data && tab.data.itemID;
          if (!itemID || !Zotero.Items.exists(itemID)) return false;
          const item = await Zotero.Items.getAsync(itemID);
          if (!item) return false;
          await openInteractiveTab(item, win, {
            allowDuplicate: true,
            tabIndex: tab.index,
            openInBackground: true,
          });
          return true;
        };
      }
      if (tabs.tabHooks.load) {
        tabs.tabHooks.load[TAB_TYPE] = async (tab) => {
          const itemID = tab && tab.data && tab.data.itemID;
          if (!itemID) return;
          const item = await Zotero.Items.getAsync(itemID);
          if (!item) return;
          const filePath =
            (tab.data && tab.data.filePath) || (await item.getFilePathAsync());
          if (!filePath || !Zotero.File.pathToFile(filePath).exists()) return;
          const container = win.document.getElementById(tab.id);
          if (!container) return;
          await mountInteractiveViewer({
            mainWin: win,
            id: tab.id,
            container,
            attachment: item,
            filePath,
          });
          if (!tab.title) {
            tabs.rename(tab.id);
          }
        };
      }
      if (tabs.tabHooks.restoreState) {
        tabs.tabHooks.restoreState[TAB_TYPE] = async (tab, tabIndex) => {
          const itemID = tab && tab.data && tab.data.itemID;
          if (itemID && Zotero.Items.exists(itemID)) {
            const title = (tab.title || "").replace(/[\u0000-\u001F\u007F-\u009F]/g, "");
            tabs.add({
              type: `${TAB_TYPE}-unloaded`,
              title,
              index: tabIndex,
              data: tab.data,
              select: tab.selected,
            });
            return { itemID };
          }
          return { itemID: null };
        };
      }
    }

    if (!originalGetStateMap.has(win) && typeof tabs.getState === "function") {
      const origGetState = tabs.getState;
      originalGetStateMap.set(win, origGetState);
      tabs.getState = function () {
        const state = origGetState.apply(this, arguments);
        if (!Array.isArray(state)) return state;
        return state.filter((t) => {
          if (!t || typeof t.type !== "string") return true;
          return tabs.parseTabType(t.type).tabContentType !== TAB_TYPE;
        });
      };
    }

    registeredWindows.add(win);

    if (Array.isArray(tabs._tabs)) {
      for (const tab of tabs._tabs) {
        const parsed = tabs.parseTabType(tab.type);
        if (parsed.tabContentType === TAB_TYPE && !tab.title) {
          tabs.rename(tab.id);
        }
      }
    }
  }

  function unregisterTabSupport(win) {
    if (!win || !win.Zotero_Tabs) return;
    const tabs = win.Zotero_Tabs;

    for (const arr of [tabs._hasContextPaneTypes, tabs._hasNoteContextTypes]) {
      if (Array.isArray(arr)) {
        const idx = arr.indexOf(TAB_TYPE);
        if (idx !== -1) arr.splice(idx, 1);
      }
    }
    if (tabs.tabHooks) {
      for (const hookName of [
        "getTitle",
        "refocus",
        "duplicate",
        "undoClose",
        "load",
        "restoreState",
      ]) {
        if (tabs.tabHooks[hookName] && TAB_TYPE in tabs.tabHooks[hookName]) {
          delete tabs.tabHooks[hookName][TAB_TYPE];
        }
      }
    }
    if (originalGetStateMap.has(win)) {
      tabs.getState = originalGetStateMap.get(win);
      originalGetStateMap.delete(win);
    }
    registeredWindows.delete(win);
  }

  function installDoubleClickHook() {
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
          isHtmlAttachment(item) &&
          getDefaultForHtml() &&
          bypassNextHookForItemID !== item.id &&
          !(params && params.openInWindow)
        ) {
          const readerType = item.attachmentReaderType;
          const externalHandler = readerType
            ? Zotero.Prefs.get(`fileHandler.${readerType}`)
            : null;
          if (!externalHandler) {
            await openInteractiveTab(item, mainWin);
            return true;
          }
        }

        // If opening a non-HTML sibling (e.g. PDF) while viewing our interactivehtml tab of the SAME parent item
        // (and compare pane is NOT open), replace our tab cleanly so we don't accumulate extra tabs
        if (
          item &&
          !isHtmlAttachment(item) &&
          item.parentItemID &&
          bypassNextHookForItemID !== item.id &&
          !(params && params.openInWindow) &&
          mainWin &&
          mainWin.Zotero_Tabs
        ) {
          const curId = mainWin.Zotero_Tabs.selectedID;
          const ctrl = activeTabs.get(curId);
          if (
            ctrl &&
            !ctrl.compareOpen &&
            ctrl.primaryAttachment &&
            ctrl.primaryAttachment.parentItemID === item.parentItemID
          ) {
            const existingOther = (mainWin.Zotero_Tabs._tabs || []).find(
              (t) => t.data && t.data.itemID === item.id
            );
            if (!existingOther) {
              const res = await originalFileHandlersOpen.apply(this, arguments);
              try {
                mainWin.Zotero_Tabs.close(curId);
              } catch (e) {
                Zotero.logError(e);
              }
              return res;
            }
          }
        }
      } catch (e) {
        Zotero.logError(e);
      }
      return originalFileHandlersOpen.apply(this, arguments);
    };
  }

  function uninstallDoubleClickHook() {
    if (originalFileHandlersOpen && Zotero.FileHandlers) {
      Zotero.FileHandlers.open = originalFileHandlersOpen;
      originalFileHandlersOpen = null;
    }
  }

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

  function buildNativeToolbarGroup(reader, doc) {
    if (!reader || !doc || !reader.itemID) return null;
    if (doc.querySelector(".ihv-native-toolbar-group")) return null;
    const curAtt = Zotero.Items.get(reader.itemID);
    if (!curAtt || !curAtt.isAttachment()) return null;
    const htmlAtt = findHtmlAttachment([curAtt]);
    if (!htmlAtt) return null;

    const isZh = isZhLocale();
    const group = doc.createElement("div");
    group.className = "ihv-native-toolbar-group";
    group.style.cssText =
      "display:inline-flex;align-items:center;gap:4px;margin-inline:4px;";

    const makeBtn = (label, titleText, onClick) => {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "toolbar-button";
      btn.textContent = label;
      btn.title = titleText;
      btn.style.cssText =
        "width:auto;min-width:0;height:24px;padding:0 7px;font-size:11.5px;font-weight:500;line-height:1;white-space:nowrap;border-radius:4px;";
      btn.addEventListener(
        "click",
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          onClick();
        },
        false,
        true
      );
      return btn;
    };

    const openWin =
      reader._window && reader._window.Zotero_Tabs
        ? reader._window
        : Zotero.getMainWindow();

    group.appendChild(
      makeBtn(
        isZh ? "交互 HTML" : "HTML [JS]",
        isZh
          ? "在当前标签原地切换到同文献的交互式 HTML 附件（不新增标签页）"
          : "Switch in-place to this item's interactive HTML attachment (reuses current tab)",
        () => {
          openInteractiveTab(htmlAtt, openWin).catch((e) => Zotero.logError(e));
        }
      )
    );

    if (curAtt.id !== htmlAtt.id && isCompareSupportedAttachment(curAtt)) {
      group.appendChild(
        makeBtn(
          isZh ? "◫ 对比 HTML" : "◫ Compare HTML",
          isZh
            ? "在当前标签原地进入分屏对比阅读（当前文件居左，同文献 HTML 居右，支持 ⇄ 互换）"
            : "Open side-by-side compare view (current file on left, sibling HTML on right; press ⇄ to swap)",
          () => {
            openInteractiveTab(htmlAtt, openWin, {
              compareAttachment: curAtt,
              compareOnLeft: true,
            }).catch((e) => Zotero.logError(e));
          }
        )
      );
    }

    return group;
  }

  function injectButtonsIntoExistingReaders() {
    try {
      const readers = (Zotero.Reader && Zotero.Reader._readers) || [];
      for (const reader of readers) {
        try {
          const rDoc = reader && reader._iframeWindow && reader._iframeWindow.document;
          if (!rDoc) continue;
          const customSec = rDoc.querySelector(".toolbar .custom-sections") || rDoc.querySelector(".custom-sections");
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
        if (!reader || !doc || typeof append !== "function") {
          return;
        }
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
        const rDoc = reader && reader._iframeWindow && reader._iframeWindow.document;
        if (!rDoc) continue;
        rDoc.querySelectorAll(".ihv-native-toolbar-group").forEach((el) => el.remove());
      }
    } catch (e) {
      // ignore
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
          onCommand: (event, context) => {
            const att = findHtmlAttachment(context && context.items);
            if (att) {
              openInteractiveTab(att, (event && event.view) || Zotero.getMainWindow());
            }
          },
        },
        {
          menuType: "menuitem",
          l10nID: "ihv-menu-compare-sibling",
          icon: ICON_URI,
          onShowing: (event, context) => {
            const pair = findComparePair(context && context.items);
            if (context && typeof context.setVisible === "function") {
              context.setVisible(Boolean(pair));
            }
          },
          onCommand: (event, context) => {
            const pair = findComparePair(context && context.items);
            if (pair) {
              const single = context && context.items && context.items[0];
              const invokedFromCompare = Boolean(single && single.id === pair.compareAtt.id);
              openInteractiveTab(pair.primaryHtml, (event && event.view) || Zotero.getMainWindow(), {
                compareAttachment: pair.compareAtt,
                compareOnLeft: invokedFromCompare,
              });
            }
          },
        },
      ],
    });
    if (itemMenuID) registeredMenus.push(itemMenuID);

    const tabMenuID = Zotero.MenuManager.registerMenu({
      menuID: "ihv-tab-switch-menu",
      pluginID: PLUGIN_ID,
      target: "main/tab",
      menus: [
        {
          menuType: "menuitem",
          l10nID: "ihv-menu-switch-interactive",
          icon: ICON_URI,
          onShowing: (event, context) => {
            const isOtherTab = context && context.tabType && context.tabType !== TAB_TYPE;
            const att = findHtmlAttachment(context && context.items);
            if (context && typeof context.setVisible === "function") {
              context.setVisible(Boolean(isOtherTab && att));
            }
          },
          onCommand: (event, context) => {
            const att = findHtmlAttachment(context && context.items);
            if (att) {
              openInteractiveTab(att, (event && event.view) || Zotero.getMainWindow());
            }
          },
        },
        {
          menuType: "menuitem",
          l10nID: "ihv-menu-compare-sibling",
          icon: ICON_URI,
          onShowing: (event, context) => {
            const isOtherTab = context && context.tabType && context.tabType !== TAB_TYPE;
            const pair = findComparePair(context && context.items);
            if (context && typeof context.setVisible === "function") {
              context.setVisible(Boolean(isOtherTab && pair));
            }
          },
          onCommand: (event, context) => {
            const pair = findComparePair(context && context.items);
            if (pair) {
              const single = context && context.items && context.items[0];
              const invokedFromCompare = Boolean(single && single.id === pair.compareAtt.id);
              openInteractiveTab(pair.primaryHtml, (event && event.view) || Zotero.getMainWindow(), {
                compareAttachment: pair.compareAtt,
                compareOnLeft: invokedFromCompare,
              });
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
        registerTabSupport(win);
      }
      registerMenus();
      registerNativeReaderToolbar();
      installDoubleClickHook();
      Zotero.debug("[InteractiveHTMLViewer] Started v1.3.0 successfully");
    },

    onMainWindowLoad(win) {
      injectLocalization(win);
      registerTabSupport(win);
    },

    onMainWindowUnload(win) {
      unregisterTabSupport(win);
    },

    openInteractiveTab,
    openNativeReader,

    shutdown() {
      uninstallDoubleClickHook();
      unregisterNativeReaderToolbar();
      for (const menuID of registeredMenus.splice(0)) {
        try {
          Zotero.MenuManager.unregisterMenu(menuID);
        } catch (e) {
          Zotero.logError(e);
        }
      }
      for (const win of Zotero.getMainWindows()) {
        if (win.Zotero_Tabs && Array.isArray(win.Zotero_Tabs._tabs)) {
          const tabIds = win.Zotero_Tabs._tabs
            .filter((t) => win.Zotero_Tabs.parseTabType(t.type).tabContentType === TAB_TYPE)
            .map((t) => t.id);
          if (tabIds.length > 0) {
            try {
              win.Zotero_Tabs.close(tabIds);
            } catch (e) {
              Zotero.logError(e);
            }
          }
        }
        unregisterTabSupport(win);
      }
      for (const win of Array.from(registeredWindows)) {
        unregisterTabSupport(win);
      }
      for (const cleanup of activeTabCleanups.values()) {
        try {
          cleanup();
        } catch (e) {
          Zotero.logError(e);
        }
      }
      activeTabCleanups.clear();
      activeTabs.clear();
    },
  };
})();
