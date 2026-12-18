/* global Zotero, Services */

(function () {
  const PLUGIN_ID = "interactive-html-viewer@loveychen.github.io";
  const TAB_TYPE = "interactivehtml";
  const FTL_FILE = "interactive-html-viewer.ftl";
  const ICON_URI = "chrome://interactive-html-viewer/content/icons/icon.svg";
  const HOST_URI = "chrome://interactive-html-viewer/content/host.html";
  const PREF_DEFAULT_FOR_HTML = "extensions.interactiveHtmlViewer.defaultForHtml";

  const registeredMenus = [];
  const activeTabCleanups = new Map();
  let originalFileHandlersOpen = null;
  let bypassNextHookForItemID = null;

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

    if (validItems.length === 1 && typeof validItems[0].getAttachments === "function") {
      const attIDs = validItems[0].getAttachments();
      if (attIDs && attIDs.length > 0) {
        const atts = Zotero.Items.get(attIDs).filter(isHtmlAttachment);
        if (atts.length > 0) {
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
      }
    }

    return null;
  }

  function waitForHostReady(browser, timeoutMs) {
    return new Promise((resolve, reject) => {
      const deadline = Date.now() + (timeoutMs || 5000);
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

  async function openNativeReader(attachment) {
    bypassNextHookForItemID = attachment.id;
    try {
      await Zotero.Reader.open(attachment.id, null, { openInWindow: false });
    } finally {
      setTimeout(() => {
        if (bypassNextHookForItemID === attachment.id) {
          bypassNextHookForItemID = null;
        }
      }, 500);
    }
  }

  async function openInteractiveTab(attachment, win) {
    const mainWin = win || Zotero.getMainWindow();
    if (!mainWin || !mainWin.Zotero_Tabs) {
      return;
    }

    const isZh = /^zh/i.test(Zotero.locale || "");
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

    // Reuse existing interactive tab if already open for this attachment
    const existing = (mainWin.Zotero_Tabs._tabs || []).find(
      (t) => t.type === TAB_TYPE && t.data && t.data.itemID === attachment.id
    );
    if (existing) {
      mainWin.Zotero_Tabs.select(existing.id);
      return;
    }

    const fileURI = Services.io.newFileURI(nsFile);
    const rawTitle =
      attachment.getField("title") || attachment.attachmentFilename || "HTML";
    const tabTitle = `${rawTitle} [JS]`;
    const tabId = `ihv-${attachment.id}-${Date.now()}`;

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
      activeTabCleanups.delete(tabId);
    };

    const { id, container } = mainWin.Zotero_Tabs.add({
      id: tabId,
      type: TAB_TYPE,
      title: tabTitle,
      data: { itemID: attachment.id, filePath },
      select: true,
      onClose: runCleanup,
    });
    activeTabCleanups.set(id, runCleanup);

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

    const loadLatestFromDisk = async (hostDoc) => {
      const htmlStr = await Zotero.File.getContentsAsync(filePath);
      const frame = hostDoc.getElementById("ihv-frame");
      if (frame) {
        frame.setAttribute("srcdoc", htmlStr);
      }
    };

    try {
      const { hostWin, hostDoc } = await waitForHostReady(browser, 5000);
      const chk = hostDoc.getElementById("chk-default-html");
      if (chk) {
        chk.checked = getDefaultForHtml();
      }

      const onHostAction = (ev) => {
        try {
          const detail = ev && ev.detail;
          if (!detail || !detail.action) return;
          switch (detail.action) {
            case "reload":
              loadLatestFromDisk(hostDoc).catch((e) => Zotero.logError(e));
              break;
            case "setZoom":
              if (typeof detail.zoom === "number") {
                browser.fullZoom = detail.zoom;
              }
              break;
            case "openNative":
              openNativeReader(attachment).catch((e) => Zotero.logError(e));
              break;
            case "openExternalFile":
              try {
                Zotero.launchFile(filePath);
              } catch (e) {
                Zotero.launchURL(fileURI.spec);
              }
              break;
            case "openExternalUrl":
              if (typeof detail.url === "string" && /^https?:\/\//i.test(detail.url)) {
                Zotero.launchURL(detail.url);
              }
              break;
            case "setDefaultForHtml":
              setDefaultForHtml(Boolean(detail.enabled));
              break;
          }
        } catch (e) {
          Zotero.logError(e);
        }
      };
      hostWin.addEventListener("ihv-action", onHostAction);
      cleanupFns.push(() => {
        try {
          hostWin.removeEventListener("ihv-action", onHostAction);
        } catch (e) {
          // ignore during teardown
        }
      });

      await loadLatestFromDisk(hostDoc);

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
          loadLatestFromDisk(hostDoc).catch((err) => Zotero.logError(err));
        }
      };
      mainWin.addEventListener("keydown", onKeyDown, true);
      cleanupFns.push(() => mainWin.removeEventListener("keydown", onKeyDown, true));
    } catch (e) {
      Zotero.logError(e);
    }
  }

  function installDoubleClickHook() {
    if (originalFileHandlersOpen || !Zotero.FileHandlers || typeof Zotero.FileHandlers.open !== "function") {
      return;
    }
    originalFileHandlersOpen = Zotero.FileHandlers.open;
    Zotero.FileHandlers.open = async function (item, params) {
      try {
        if (
          item &&
          isHtmlAttachment(item) &&
          getDefaultForHtml() &&
          bypassNextHookForItemID !== item.id &&
          !(params && params.openInWindow)
        ) {
          // Only intercept when user has not explicitly configured an external snapshot handler
          const readerType = item.attachmentReaderType;
          const externalHandler = readerType ? Zotero.Prefs.get(`fileHandler.${readerType}`) : null;
          if (!externalHandler) {
            await openInteractiveTab(item, (params && params.window) || Zotero.getMainWindow());
            return true;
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
      if (win && win.MozXULElement && typeof win.MozXULElement.insertFTLIfNeeded === "function") {
        win.MozXULElement.insertFTLIfNeeded(FTL_FILE);
      }
    } catch (e) {
      Zotero.logError(e);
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
      ],
    });
    if (tabMenuID) registeredMenus.push(tabMenuID);
  }

  Zotero.InteractiveHTMLViewer = {
    async startup() {
      for (const win of Zotero.getMainWindows()) {
        injectLocalization(win);
      }
      registerMenus();
      installDoubleClickHook();
      Zotero.debug("[InteractiveHTMLViewer] Started v1.1.0 successfully");
    },

    onMainWindowLoad(win) {
      injectLocalization(win);
    },

    onMainWindowUnload() {},

    openInteractiveTab,
    openNativeReader,

    shutdown() {
      uninstallDoubleClickHook();
      for (const menuID of registeredMenus.splice(0)) {
        try {
          Zotero.MenuManager.unregisterMenu(menuID);
        } catch (e) {
          Zotero.logError(e);
        }
      }
      for (const win of Zotero.getMainWindows()) {
        if (!win.Zotero_Tabs || !Array.isArray(win.Zotero_Tabs._tabs)) continue;
        const tabIds = win.Zotero_Tabs._tabs
          .filter((t) => t.type === TAB_TYPE)
          .map((t) => t.id);
        if (tabIds.length > 0) {
          try {
            win.Zotero_Tabs.close(tabIds);
          } catch (e) {
            Zotero.logError(e);
          }
        }
      }
      for (const cleanup of activeTabCleanups.values()) {
        try {
          cleanup();
        } catch (e) {
          Zotero.logError(e);
        }
      }
      activeTabCleanups.clear();
    },
  };
})();
