"use strict";
const page = document.getElementById("page");
const state = document.getElementById("state");
const all = document.getElementById("share-all");
const share = document.getElementById("share");
const stop = document.getElementById("stop");
let selection;
const translate = chrome.i18n.getMessage.bind(chrome.i18n);
document.documentElement.lang = translate("languageTag");
for (const element of document.querySelectorAll("[data-i18n]")) {
  element.textContent = translate(element.dataset.i18n);
}

async function refresh(message) {
  try {
    if (!selection) {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      selection = { tabId: tab?.id, url: tab?.url || "" };
    }
    const status = await chrome.runtime.sendMessage({ action: "status", ...selection });
    if (status.ok === false) throw new Error(status.error);
    const follows = status.mode === "all";
    page.textContent = status.site || translate("currentTab");
    all.hidden = follows;
    all.disabled = false;
    share.hidden = status.thisTab || follows;
    share.disabled = !status.canShare;
    stop.hidden = !status.mode;
    stop.disabled = false;
    state.textContent = message || status.message || (follows
      ? translate("allActive")
      : status.thisTab ? translate("tabActive")
      : status.activeSite ? translate("sharingSite", status.activeSite)
      : translate("idle"));
  } catch (error) {
    state.textContent = message || error.message;
    all.disabled = share.disabled = true;
  }
}

async function change(action) {
  all.disabled = share.disabled = stop.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({ action, ...selection });
    await refresh(result.ok ? "" : result.error);
  } catch (error) {
    await refresh(error.message);
  }
}
all.addEventListener("click", () => change("shareAll"));
share.addEventListener("click", () => change("share"));
stop.addEventListener("click", () => change("stop"));
refresh();
