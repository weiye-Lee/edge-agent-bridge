const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const workerSource = fs.readFileSync(path.join(__dirname, "../extension/background.js"), "utf8");
const origins = ["http://*/*", "https://*/*"];

function event() {
  const handlers = [];
  return {
    addListener(handler) { handlers.push(handler); },
    fire(...args) { return Promise.all(handlers.map(handler => handler(...args))); }
  };
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

// The real Edge permission dialog dismisses the originating popup. Exercise the
// worker through its message listener and let the browser's answer arrive later.
function browser() {
  const decision = deferred();
  const consentRequested = deferred();
  const permissionCheck = deferred();
  const removed = event();
  const messages = event();
  let granted = false;
  let connections = 0;
  let disconnected = false;
  const permissions = {
    onRemoved: removed,
    request(scope) {
      assert.deepEqual(Array.from(scope.origins), origins);
      consentRequested.resolve();
      return decision.promise.then(allow => { granted = allow; return allow; });
    },
    contains() { return Promise.resolve(granted); }
  };
  const chrome = {
    i18n: { getMessage(key) { return key; } },
    permissions,
    runtime: {
      id: "bridge", getURL: file => "chrome-extension://bridge/" + file, onMessage: messages,
      connectNative() {
        connections++;
        const port = {
          onDisconnect: event(), onMessage: event(),
          disconnect() { disconnected = true; port.onDisconnect.fire(); }
        };
        queueMicrotask(() => port.onMessage.fire({ type: "ready" }));
        return port;
      }
    },
    action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
    tabs: { onRemoved: event(), onUpdated: event(), onActivated: event() },
    windows: { onFocusChanged: event() }
  };
  vm.runInNewContext(workerSource, { chrome, URL, setTimeout, clearTimeout });
  function send(action) {
    const sender = { id: chrome.runtime.id, url: chrome.runtime.getURL("popup.html") };
    return new Promise(resolve => messages.fire({ action }, sender, resolve));
  }
  return {
    send, decide: decision.resolve, requested: consentRequested.promise,
    connections: () => connections, disconnected: () => disconnected,
    async revoke() { granted = false; await removed.fire({ origins }); },
    delayPermissionCheck() {
      const waiting = deferred();
      permissions.contains = () => { waiting.resolve(); return permissionCheck.promise; };
      return { started: waiting.promise, finish: permissionCheck.resolve };
    }
  };
}

test("the worker starts sharing after consent even if the popup has closed", async () => {
  const edge = browser();
  const response = edge.send("shareAll");
  await edge.requested;
  assert.equal(edge.connections(), 0);
  edge.decide(true);
  assert.equal((await response).ok, true);
  assert.equal((await edge.send("status")).mode, "all");
  await edge.revoke();
  assert.equal((await edge.send("status")).mode, null);
  assert.equal(edge.disconnected(), true);
});

test("denying website permission leaves the native connection closed", async () => {
  const edge = browser();
  const response = edge.send("shareAll");
  edge.decide(false);
  assert.equal((await response).ok, false);
  assert.equal((await edge.send("status")).mode, null);
  assert.equal(edge.connections(), 0);
});

test("a late browser permission answer cannot undo Stop sharing", async () => {
  const edge = browser();
  const response = edge.send("shareAll");
  await edge.requested;
  await edge.send("stop");
  edge.decide(true);
  await response;
  assert.equal(edge.connections(), 0);
  assert.equal((await edge.send("status")).mode, null);
});

test("Stop sharing also takes effect during final permission verification", async () => {
  const edge = browser();
  const check = edge.delayPermissionCheck();
  const response = edge.send("shareAll");
  edge.decide(true);
  await check.started;
  await edge.send("stop");
  check.finish(true);
  await response;
  assert.equal((await edge.send("status")).mode, null);
  assert.equal(edge.disconnected(), true);
});
