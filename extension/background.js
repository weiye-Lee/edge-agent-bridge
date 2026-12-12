"use strict";
const hostName = "local.edge_agent_bridge";
const allWebsites = { origins: ["http://*/*", "https://*/*"] };
let shared = null;
let nativePort = null;
let queue = Promise.resolve();
let intent = 0;
let toolbarMessage = "";

function inOrder(fn) {
  const result = queue.then(fn);
  queue = result.catch(() => {});
  return result;
}

function webOrigin(url) {
  try {
    const parsed = new URL(url);
    return ["http:", "https:"].includes(parsed.protocol) ? parsed.origin : null;
  } catch {
    return null;
  }
}

function setBadge(session, on) {
  if (!session) return;
  const scope = session.mode === "tab" ? { tabId: session.target.tabId } : {};
  const text = on ? "ON" : session.mode === "tab" ? null : "";
  chrome.action.setBadgeText({ ...scope, text }).catch(() => {});
  if (on) chrome.action.setBadgeBackgroundColor({ ...scope, color: "#17604c" }).catch(() => {});
}

function stopSharing() {
  setBadge(shared, false);
  shared = null;
  const port = nativePort;
  nativePort = null;
  if (port) port.disconnect();
}

function selectSession(session) {
  setBadge(shared, false);
  shared = session;
  toolbarMessage = "";
  setBadge(shared, true);
}

async function status(selection) {
  const tab = Number.isInteger(selection.tabId) ? await chrome.tabs.get(selection.tabId) : null;
  const origin = tab?.active && webOrigin(tab.url) === webOrigin(selection.url) ? webOrigin(tab.url) : null;
  const fixed = shared?.mode === "tab" ? shared.target : null;
  return {
    site: origin, canShare: !!origin, mode: shared?.mode || null, activeSite: fixed?.origin || null,
    thisTab: !!fixed && fixed.tabId === tab?.id && fixed.origin === origin, message: toolbarMessage
  };
}

function pageTarget(tab, origin) {
  return { tabId: tab.id, windowId: tab.windowId, origin, key: crypto.randomUUID(), documentId: null };
}

async function currentPage(session) {
  if (session.mode === "tab") return session.target;
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true, windowType: "normal" });
  const origin = webOrigin(tab?.url);
  if (!origin || tab.discarded || tab.pendingUrl) {
    session.target = null;
    return null;
  }
  if (tab.id !== session.target?.tabId || origin !== session.target.origin) {
    session.target = pageTarget(tab, origin);
  }
  return session.target;
}

async function documentFor(target) {
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId: target.tabId, frameIds: [0] }, func: () => location.origin
  });
  if (!frame?.documentId || frame.result !== target.origin) throw new Error(chrome.i18n.getMessage("pageChanged"));
  if (target.documentId !== frame.documentId) {
    await chrome.scripting.executeScript({
      target: { tabId: target.tabId, documentIds: [frame.documentId] }, files: ["page.js"]
    });
    target.documentId = frame.documentId;
  }
  return frame.documentId;
}

async function execute(request, session) {
  if (!session || shared !== session) throw new Error(chrome.i18n.getMessage("tabChanged"));
  const target = await currentPage(session);
  let documentId;
  try {
    if (!target) throw new Error(chrome.i18n.getMessage("selectWebpage"));
    documentId = await documentFor(target);
  } catch (error) {
    if (request.name !== "edge_status" || shared !== session) throw error;
    return { ok: true, data: { shared: true, mode: session.mode, pageAvailable: false, reason: error.message } };
  }
  if (session.mode === "all" && target !== await currentPage(session)) throw new Error(chrome.i18n.getMessage("tabChanged"));
  if (shared !== session) throw new Error(chrome.i18n.getMessage("sharingEnded"));
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId: target.tabId, documentIds: [documentId] },
    args: [target.origin, target.key, request.name, request.args, session.mode],
    func: (origin, key, name, args, mode) => {
      if (origin !== location.origin) return { ok: false, error: chrome.i18n.getMessage("pageChanged") };
      if (mode === "all" && document.visibilityState !== "visible") return { ok: false, error: chrome.i18n.getMessage("tabChanged") };
      try {
        const data = globalThis.edgeAgentPage(key, name, args);
        if (name === "edge_status") Object.assign(data, { mode, pageAvailable: true });
        return { ok: true, data };
      } catch (error) {
        return { ok: false, error: error.message };
      }
    }
  });
  if (!frame?.result || shared !== session) throw new Error(chrome.i18n.getMessage("pageChanged"));
  return frame.result;
}

function connect() {
  if (nativePort) return Promise.resolve();
  const port = chrome.runtime.connectNative(hostName);
  nativePort = port;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (nativePort === port) stopSharing();
      reject(new Error(chrome.i18n.getMessage("hostTimeout")));
    }, 6500);
    port.onDisconnect.addListener(() => {
      const detail = chrome.runtime.lastError?.message;
      clearTimeout(timer);
      if (nativePort === port) {
        nativePort = null;
        setBadge(shared, false);
        shared = null;
      }
      reject(new Error(chrome.i18n.getMessage("hostSetup") + (detail ? " " + detail : "")));
    });
    port.onMessage.addListener(message => {
      if (message.type === "ready") {
        clearTimeout(timer);
        resolve();
      } else if (message.type === "error") {
        clearTimeout(timer);
        const detail = message.code === "hostBusy" ? chrome.i18n.getMessage("hostBusy") : message.message;
        reject(new Error(detail));
        if (nativePort === port) stopSharing();
      } else if (message.type === "call") {
        const session = shared;
        inOrder(async () => {
          let reply;
          try {
            reply = await execute(message, session);
          } catch (error) {
            reply = { ok: false, error: error.message };
          }
          if (nativePort === port) port.postMessage({ type: "result", id: message.id, ...reply });
        }).catch(() => {});
      }
    });
  });
}

async function shareTab(selection, choice) {
  const tab = await chrome.tabs.get(selection.tabId);
  const origin = webOrigin(tab?.url);
  if (!origin || !tab.active || origin !== webOrigin(selection.url)) throw new Error(chrome.i18n.getMessage("pickWebTab"));
  const target = pageTarget(tab, origin);
  await documentFor(target);
  await connect();
  const current = await chrome.tabs.get(tab.id);
  if (!current.active || webOrigin(current.url) !== origin || !nativePort || choice !== intent) {
    if (!shared) stopSharing();
    throw new Error(chrome.i18n.getMessage("contextChanged"));
  }
  selectSession({ mode: "tab", target });
}

async function shareAll(granted, choice) {
  if (choice !== intent) return;
  if (!granted) throw new Error(chrome.i18n.getMessage("allowWebsites"));
  await connect();
  const allowed = await chrome.permissions.contains(allWebsites);
  if (choice !== intent || !nativePort || !allowed) {
    if (!shared) stopSharing();
    throw new Error(chrome.i18n.getMessage("restartSharing"));
  }
  selectSession({ mode: "all", target: null });
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL("popup.html")) return false;
  if (message.action === "status") {
    status(message).then(respond, error => respond({ ok: false, error: error.message }));
    return true;
  }
  const choice = ++intent;
  toolbarMessage = "";
  let task;
  if (message.action === "shareAll") {
    // Request in the trusted toolbar gesture. The browser can close the popup while the worker awaits consent.
    task = chrome.permissions.request(allWebsites).then(granted => inOrder(() => shareAll(granted, choice)));
  } else if (message.action === "share") {
    task = inOrder(() => shareTab(message, choice));
  } else if (message.action === "stop") {
    stopSharing();
    task = Promise.resolve();
  } else return false;
  task.then(() => respond({ ok: true }), error => {
    if (choice === intent) toolbarMessage = error.message;
    respond({ ok: false, error: error.message });
  });
  return true;
});

chrome.tabs.onRemoved.addListener(tabId => {
  if (shared?.target?.tabId !== tabId) return;
  if (shared.mode === "tab") stopSharing();
  else shared.target = null;
});
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (shared?.target?.tabId !== tabId) return;
  if ((change.url || change.status === "complete") && webOrigin(tab.url) !== shared.target.origin) {
    if (shared.mode === "tab") stopSharing();
    else shared.target = null;
  }
});
chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  if (shared?.mode === "all" && shared.target?.windowId === windowId && shared.target.tabId !== tabId) shared.target = null;
});
chrome.windows.onFocusChanged.addListener(windowId => {
  if (shared?.mode === "all" && windowId !== chrome.windows.WINDOW_ID_NONE && shared.target?.windowId !== windowId) shared.target = null;
});
chrome.permissions.onRemoved.addListener(async ({ origins }) => {
  if (!origins?.length) return;
  const session = shared;
  if (session?.mode === "all" && !await chrome.permissions.contains(allWebsites) && shared === session) stopSharing();
});
