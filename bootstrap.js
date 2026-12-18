/* global Zotero, Services, Components, APP_SHUTDOWN */

var chromeHandle;

function install() {}

async function startup({ id, version, resourceURI, rootURI }) {
  await Zotero.initializationPromise;

  let resolvedRoot = rootURI || (resourceURI ? resourceURI.spec : "");
  if (!resolvedRoot.endsWith("/")) {
    resolvedRoot += "/";
  }

  const aomStartup = Components.classes[
    "@mozilla.org/addons/addon-manager-startup;1"
  ].getService(Components.interfaces.amIAddonManagerStartup);
  const manifestURI = Services.io.newURI(resolvedRoot + "manifest.json");
  chromeHandle = aomStartup.registerChrome(manifestURI, [
    ["content", "interactive-html-viewer", resolvedRoot + "content/"],
  ]);

  const ctx = {
    rootURI: resolvedRoot,
    Zotero,
    Services,
  };
  ctx._globalThis = ctx;

  Services.scriptloader.loadSubScript(
    resolvedRoot + "content/scripts/viewer.js",
    ctx
  );

  if (Zotero.InteractiveHTMLViewer) {
    await Zotero.InteractiveHTMLViewer.startup({
      id,
      version,
      rootURI: resolvedRoot,
    });
  }
}

async function onMainWindowLoad({ window }) {
  if (Zotero.InteractiveHTMLViewer) {
    Zotero.InteractiveHTMLViewer.onMainWindowLoad(window);
  }
}

async function onMainWindowUnload({ window }) {
  if (Zotero.InteractiveHTMLViewer) {
    Zotero.InteractiveHTMLViewer.onMainWindowUnload(window);
  }
}

function shutdown({ id, version, resourceURI, rootURI }, reason) {
  if (typeof APP_SHUTDOWN !== "undefined" && reason === APP_SHUTDOWN) {
    return;
  }

  try {
    if (typeof Zotero !== "undefined" && Zotero.InteractiveHTMLViewer) {
      Zotero.InteractiveHTMLViewer.shutdown();
      delete Zotero.InteractiveHTMLViewer;
    }
  } catch (e) {
    if (typeof Zotero !== "undefined") {
      Zotero.logError(e);
    }
  } finally {
    if (chromeHandle) {
      try {
        chromeHandle.destruct();
      } catch (e) {
        if (typeof Zotero !== "undefined") {
          Zotero.logError(e);
        }
      }
      chromeHandle = null;
    }
  }
}

function uninstall() {}
