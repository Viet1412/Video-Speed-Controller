// Regression test for the options.js crash: a previous version referenced a
// commented-out (i.e. always-null) `resetShortcut` DOM element in both its load
// handler and its Save button's click handler, so clicking Save threw before ever
// calling chrome.storage.sync.set() - the options page could not save anything.
// This pins "load and save both work, and enabledSites is actually persisted".
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) passed++;
  else { failed++; console.error('FAIL:', msg); }
}

function makeFakeInput(initial = '') {
  return { value: initial, textContent: '', _listeners: {}, addEventListener(t, h) { (this._listeners[t] = this._listeners[t] || []).push(h); }, click() { (this._listeners['click'] || []).forEach(h => h()); } };
}

const OPTIONS_JS = fs.readFileSync(path.join(__dirname, '../options.js'), 'utf8');

// Simulate the OLD bug scenario: verify options.js no longer references any
// DOM id that isn't actually present in options.html (this is precisely what
// caused the previous crash: resetShortcutInput was always null because the
// HTML element was commented out, so `resetShortcutInput.value = ...` threw).
{
  const elements = {
    enabledSitesList: makeFakeInput(),
    saveBtn: makeFakeInput(),
    status: makeFakeInput(),
  };
  let store = {};
  const domContentLoadedHandlers = [];
  const sandbox = {
    console,
    setTimeout, clearTimeout,
    document: {
      addEventListener(type, handler) { if (type === 'DOMContentLoaded') domContentLoadedHandlers.push(handler); },
      getElementById(id) {
        // Mirrors real DOM behavior: unknown/commented-out ids resolve to null.
        return Object.prototype.hasOwnProperty.call(elements, id) ? elements[id] : null;
      },
    },
    chrome: {
      storage: {
        sync: {
          get(defaults, cb) { const r = { ...defaults }; for (const k of Object.keys(defaults)) if (k in store) r[k] = store[k]; cb(r); },
          set(obj, cb) { store = { ...store, ...obj }; if (cb) cb(); },
        },
      },
    },
  };
  vm.createContext(sandbox);
  let threw = null;
  try {
    vm.runInContext(OPTIONS_JS, sandbox, { filename: 'options.js' });
    domContentLoadedHandlers.forEach(h => h());
  } catch (e) {
    threw = e;
  }
  assert(threw === null, 'options.js should not throw on load (previously crashed on resetShortcutInput.value), got: ' + threw);
  assert(elements.enabledSitesList.value === '', 'Textarea should populate (empty) from storage without error');

  // Now simulate the user typing sites and clicking Save - this is exactly the
  // action that was completely broken before (saveBtn threw before reaching
  // chrome.storage.sync.set, so nothing was ever saved).
  elements.enabledSitesList.value = 'youtube.com\nvimeo.com';
  let saveThrew = null;
  try {
    elements.saveBtn.click();
  } catch (e) {
    saveThrew = e;
  }
  assert(saveThrew === null, 'Clicking Save should not throw, got: ' + saveThrew);
  assert(JSON.stringify(store.enabledSites) === JSON.stringify(['youtube.com', 'vimeo.com']),
    'Save should persist the entered sites to chrome.storage.sync under "enabledSites", got: ' + JSON.stringify(store));
  assert(elements.status.textContent === 'Saved successfully!', 'Status message should confirm the save');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
