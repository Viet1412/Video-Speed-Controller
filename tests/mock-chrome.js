// Minimal in-memory mock of the chrome.* extension APIs used by background.js
function createMockChrome() {
  const listeners = {
    onInstalled: [],
    onMessage: [],
    onActivated: [],
    onUpdated: [],
    onRemoved: [],
  };
  let store = {};
  const badgeCalls = [];
  const sentTabMessages = [];

  const chrome = {
    storage: {
      sync: {
        get(defaults, cb) {
          let result;
          if (Array.isArray(defaults)) {
            result = {};
            defaults.forEach(k => { if (k in store) result[k] = store[k]; });
          } else if (typeof defaults === 'object' && defaults !== null) {
            result = { ...defaults };
            for (const k of Object.keys(defaults)) {
              if (k in store) result[k] = store[k];
            }
          } else {
            result = { ...store };
          }
          cb(result);
        },
        set(obj, cb) {
          store = { ...store, ...obj };
          if (cb) cb();
        },
        remove(key, cb) {
          const keys = Array.isArray(key) ? key : [key];
          keys.forEach(k => delete store[k]);
          if (cb) cb();
        },
      },
    },
    action: {
      setBadgeText(details) { badgeCalls.push({ type: 'text', ...details }); },
      setBadgeBackgroundColor(details) { badgeCalls.push({ type: 'color', ...details }); },
    },
    tabs: {
      _activeTab: null,
      query(queryInfo, cb) {
        cb(chrome.tabs._activeTab ? [chrome.tabs._activeTab] : []);
      },
      sendMessage(tabId, message) { sentTabMessages.push({ tabId, message }); },
      onActivated: { addListener(fn) { listeners.onActivated.push(fn); } },
      onUpdated: { addListener(fn) { listeners.onUpdated.push(fn); } },
      onRemoved: { addListener(fn) { listeners.onRemoved.push(fn); } },
    },
    runtime: {
      lastError: undefined,
      onInstalled: { addListener(fn) { listeners.onInstalled.push(fn); } },
      onMessage: { addListener(fn) { listeners.onMessage.push(fn); } },
      sendMessage(msg, cb) { /* not used from background's own perspective */ if (cb) cb(); },
    },
  };

  return {
    chrome,
    listeners,
    getStore: () => store,
    setStore: (s) => { store = s; },
    getBadgeCalls: () => badgeCalls,
    clearBadgeCalls: () => { badgeCalls.length = 0; },
    getSentTabMessages: () => sentTabMessages,
    // test helpers to fire events
    fireInstalled(details) { listeners.onInstalled.forEach(fn => fn(details)); },
    fireMessage(message, sender) {
      let response;
      listeners.onMessage.forEach(fn => fn(message, sender || {}, (r) => { response = r; }));
      return response;
    },
    fireActivated(tabId) { listeners.onActivated.forEach(fn => fn({ tabId })); },
    fireUpdated(tabId, changeInfo) { listeners.onUpdated.forEach(fn => fn(tabId, changeInfo)); },
    fireRemoved(tabId) { listeners.onRemoved.forEach(fn => fn(tabId)); },
    // Drops all registered listeners without touching store, so a subsequent
    // loadBackgroundWith(mock) re-executes background.js against a brand-new
    // set of listeners but the SAME persisted storage - exactly what happens
    // in real Chrome when an MV3 service worker is unloaded (its JS context,
    // and everything registered on it, is destroyed) and then restarted
    // (chrome.storage.* content is untouched by this). As of v0.8.0 there's
    // no per-tab in-memory state left in background.js at all (no more
    // tabVideoFrames), so this mainly demonstrates the badge is unaffected by
    // a restart by construction - see test-background.js Test 9.
    simulateWorkerRestart() {
      Object.keys(listeners).forEach(k => { listeners[k].length = 0; });
    },
  };
}
module.exports = { createMockChrome };
