// Minimal fake DOM + chrome mock sufficient to load and exercise content.js
// in a Node vm sandbox (content.js is written for a real browser DOM; this
// reimplements just enough surface area).

function createFakeElement(tag) {
  const classes = new Set();
  return {
    tagName: tag.toUpperCase(),
    id: '',
    className: '',
    innerHTML: '',
    style: {},
    _listeners: {},
    classList: {
      add: (...cls) => cls.forEach(c => classes.add(c)),
      remove: (...cls) => cls.forEach(c => classes.delete(c)),
      contains: (c) => classes.has(c),
    },
    addEventListener(type, handler) {
      (this._listeners[type] = this._listeners[type] || []).push(handler);
    },
  };
}

function createFakeDocument(initialVideos) {
  let videos = initialVideos || [];
  const delegatedListeners = {}; // type -> [{handler, capture}]
  const keydownListeners = [];
  const body = createFakeElement('body');
  body.appendChild = () => {};

  return {
    _setVideos(v) { videos = v; },
    _getVideos() { return videos; },
    _delegatedListenerTypes() { return delegatedListeners; },
    body,
    querySelectorAll(sel) {
      if (sel === 'video') return videos.slice();
      return [];
    },
    createElement(tag) { return createFakeElement(tag); },
    addEventListener(type, handler, capture) {
      if (type === 'keydown') { keydownListeners.push(handler); return; }
      (delegatedListeners[type] = delegatedListeners[type] || []).push({ handler, capture });
    },
    // test helper: simulate a media event dispatched at a specific video (capture-phase delegated listener)
    _dispatchMediaEvent(type, videoTarget) {
      (delegatedListeners[type] || []).forEach(({ handler }) => handler({ target: videoTarget, type }));
    },
    _dispatchKeydown(evt) {
      keydownListeners.forEach(h => h(evt));
    },
  };
}

function makeVideo({ paused = true, ended = false, playbackRate = 1.0 } = {}) {
  return { tagName: 'VIDEO', paused, ended, playbackRate };
}

function createMockChromeForContent() {
  let store = {};
  const onChangedListeners = [];
  const onMessageListeners = [];
  const sentMessages = [];
  let syncGetCallCount = 0;

  const chrome = {
    storage: {
      sync: {
        get(defaults, cb) {
          syncGetCallCount++;
          const result = { ...defaults };
          for (const k of Object.keys(defaults)) if (k in store) result[k] = store[k];
          cb(result);
        },
        set(obj, cb) { store = { ...store, ...obj }; if (cb) cb(); },
      },
      onChanged: { addListener(fn) { onChangedListeners.push(fn); } },
    },
    runtime: {
      lastError: undefined,
      sendMessage(msg, cb) { sentMessages.push(msg); if (cb) cb(); },
      onMessage: { addListener(fn) { onMessageListeners.push(fn); } },
    },
  };

  return {
    chrome,
    getStore: () => store,
    setStore: (s) => { store = s; },
    getSentMessages: () => sentMessages,
    clearSentMessages: () => { sentMessages.length = 0; },
    getSyncGetCallCount: () => syncGetCallCount,
    fireStorageChanged(changes) { onChangedListeners.forEach(fn => fn(changes, 'sync')); },
    fireRuntimeMessage(message) { onMessageListeners.forEach(fn => fn(message, {}, () => {})); },
  };
}

module.exports = { createFakeDocument, makeVideo, createMockChromeForContent };
