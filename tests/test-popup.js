// Logic-level test for popup.js's per-site enable/disable toggle: correct default
// state (opt-in, off), storage updates on click, UI text/class flips, and that the
// dead `isWhitelisted` field is no longer sent on the updateSpeed message.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0, failed = 0;
function assert(cond, msg) { if (cond) passed++; else { failed++; console.error('FAIL:', msg); } }

function makeEl(overrides = {}) {
  const classes = new Set((overrides.className || '').split(' ').filter(Boolean));
  return {
    value: '', textContent: '', checked: false, dataset: {},
    ...overrides,
    _listeners: {},
    classList: {
      add: (...c) => c.forEach(x => classes.add(x)),
      remove: (...c) => c.forEach(x => classes.delete(x)),
      contains: (c) => classes.has(c),
    },
    get className() { return [...classes].join(' '); },
    set className(v) { classes.clear(); v.split(' ').filter(Boolean).forEach(c => classes.add(c)); },
    addEventListener(t, h) { (this._listeners[t] = this._listeners[t] || []).push(h); },
    dispatch(t, evt) { (this._listeners[t] || []).forEach(h => h(evt || {})); },
  };
}

const POPUP_JS = fs.readFileSync(path.join(__dirname, '../popup.js'), 'utf8');

{
  const elements = {
    extensionEnabled: makeEl({ checked: true }),
    speedBadge: makeEl(),
    btnDecrease: makeEl(),
    btnReset: makeEl(),
    btnIncrease: makeEl(),
    minSpeed: makeEl({ value: '0.25' }),
    maxSpeed: makeEl({ value: '5' }),
    siteDomainLabel: makeEl(),
    siteStatusText: makeEl(),
    btnToggleSiteEnabled: makeEl(),
    savedIndicator: makeEl(),
    openOptionsLink: makeEl(),
  };
  let store = {};
  let activeTab = { id: 1, url: 'https://myvideosite.com/watch?v=1' };
  const sentRuntimeMessages = [];
  const sentTabMessages = [];
  const domContentLoadedHandlers = [];

  const sandbox = {
    console, setTimeout, clearTimeout, URL,
    document: {
      addEventListener(type, handler) { if (type === 'DOMContentLoaded') domContentLoadedHandlers.push(handler); },
      getElementById(id) { return elements[id] || null; },
      querySelectorAll(sel) { return sel === '.step-btn' ? [] : []; },
    },
    chrome: {
      tabs: {
        query(info, cb) { cb([activeTab]); },
        sendMessage(tabId, msg) { sentTabMessages.push({ tabId, msg }); },
      },
      storage: {
        sync: {
          get(defaults, cb) { const r = { ...defaults }; for (const k of Object.keys(defaults)) if (k in store) r[k] = store[k]; cb(r); },
          set(obj, cb) { store = { ...store, ...obj }; if (cb) cb(); },
        },
      },
      runtime: {
        sendMessage(msg) { sentRuntimeMessages.push(msg); },
        openOptionsPage() {},
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(POPUP_JS, sandbox, { filename: 'popup.js' });
  domContentLoadedHandlers.forEach(h => h());

  assert(elements.siteDomainLabel.textContent === 'myvideosite.com', 'Should display the active tab domain, got: ' + elements.siteDomainLabel.textContent);
  assert(elements.btnToggleSiteEnabled.textContent === 'Enable Site',
    'With no enabledSites, button should read "Enable Site" (opt-in default), got: ' + elements.btnToggleSiteEnabled.textContent);
  assert(elements.siteStatusText.textContent.includes('Disabled'),
    'Status text should indicate the site is disabled by default, got: ' + elements.siteStatusText.textContent);

  // Click "Enable Site"
  elements.btnToggleSiteEnabled.dispatch('click');
  assert(JSON.stringify(store.enabledSites) === JSON.stringify(['myvideosite.com']),
    'Clicking Enable Site should add the domain to enabledSites in storage, got: ' + JSON.stringify(store.enabledSites));
  assert(elements.btnToggleSiteEnabled.textContent === 'Disable Site',
    'After enabling, button should flip to "Disable Site", got: ' + elements.btnToggleSiteEnabled.textContent);
  assert(elements.siteStatusText.textContent.includes('Active'),
    'After enabling, status text should indicate the extension is active, got: ' + elements.siteStatusText.textContent);
  assert(sentRuntimeMessages.some(m => m.action === 'updateSpeed' && !('isWhitelisted' in m)),
    'updateSpeed message should no longer carry the dead isWhitelisted field, got: ' + JSON.stringify(sentRuntimeMessages));

  // Click "Disable Site" to toggle back off
  elements.btnToggleSiteEnabled.dispatch('click');
  assert(JSON.stringify(store.enabledSites) === JSON.stringify([]),
    'Clicking Disable Site should remove the domain again, got: ' + JSON.stringify(store.enabledSites));
  assert(elements.btnToggleSiteEnabled.textContent === 'Enable Site', 'Button should flip back to "Enable Site"');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
