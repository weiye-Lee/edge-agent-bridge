"use strict";
const page = document.getElementById("page");
const state = document.getElementById("state");
const all = document.getElementById("share-all");
const share = document.getElementById("share");
const stop = document.getElementById("stop");
let selection;

async function refresh(message) {
  try {
    if (!selection) {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      selection = { tabId: tab?.id, url: tab?.url || "" };
    }
    const status = await chrome.runtime.sendMessage({ action: "status", ...selection });
    if (status.ok === false) throw new Error(status.error);
    const follows = status.mode === "all";
    page.textContent = status.site || "当前标签页";
    all.hidden = follows;
    all.disabled = false;
    share.hidden = status.thisTab || follows;
    share.disabled = !status.canShare;
    stop.hidden = !status.mode;
    stop.disabled = false;
    state.textContent = message || status.message || (follows
      ? "所有网站共享已开启。本机 Agent 跟随你当前选中的普通网页，切换网站或标签页会同步切换。"
      : status.thisTab ? "正在共享此标签页。本机 Agent 可读取、点击和填写可见控件。"
      : status.activeSite ? "正在共享 " + status.activeSite
      : "共享所有网站后，本机 Agent 可读取和操作你当前选中的普通网页。首次使用时，Edge 会请求网站访问权限。");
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
