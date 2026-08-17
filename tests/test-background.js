// Logic-level tests for background.js's badge computation, opt-in site
// matching, and the perf-related skip paths. Runs background.js in a Node vm
// context against the mock chrome.* API in mock-chrome.js - no real browser
// or DOM involved. See AGENTS.md's "No build/lint/test tooling" section for
// what this suite does and doesn't cover.
//
// Note: as of v0.8.0 the badge is driven purely by "is the active tab's site
// enabled" (derived fresh from tab.url + settings on every recompute) - NOT
// by whether the tab has a <video> element. The whole per-tab/per-frame
// video-presence tracking system (tabVideoFrames, the videoPresenceState
// message, and its chrome.storage.session-backed persistence added in v0.7.3
// to survive a service-worker restart) was removed as part of that
// simplification; there's no longer any per-tab state for a worker restart
// to lose, so that entire bug class is gone by construction rather than
// patched around. See AGENTS.md's "Recent changes" for the full story.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createMockChrome } = require('./mock-chrome');

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; }
  else { failed++; console.error('FAIL:', msg); }
}

function loadBackgroundWith(mock) {
  const code = fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8');
  const sandbox = { chrome: mock.chrome, console, setTimeout, clearTimeout, URL };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'background.js' });
  return sandbox;
}

// --- Test 1: Fresh install seeds enabledSites: [] and does NOT seed old netflix.com/movies.com ---
{
  const mock = createMockChrome();
  loadBackgroundWith(mock);
  mock.fireInstalled({ reason: 'install' });
  const store = mock.getStore();
  assert(Array.isArray(store.enabledSites) && store.enabledSites.length === 0,
    'Fresh install should seed enabledSites as an empty array (opt-in default), got: ' + JSON.stringify(store.enabledSites));
  assert(!('rememberLastSpeed' in store), 'Fresh install should not contain the removed rememberLastSpeed key');
}

// --- Test 2: Update cleans up legacy whitelistedSites key ---
{
  const mock = createMockChrome();
  mock.setStore({ whitelistedSites: ['netflix.com'], currentSpeed: 1.5 });
  loadBackgroundWith(mock);
  mock.fireInstalled({ reason: 'update' });
  const store = mock.getStore();
  assert(!('whitelistedSites' in store), 'Legacy whitelistedSites key should be removed on update, got: ' + JSON.stringify(store));
  assert(store.currentSpeed === 1.5, 'Update should preserve unrelated existing settings (currentSpeed)');
}

// --- Test 3: Badge hidden on a non-enabled site (opt-in default) ---
{
  const mock = createMockChrome();
  mock.setStore({ enabledSites: [], currentSpeed: 2.0 });
  loadBackgroundWith(mock);
  mock.chrome.tabs._activeTab = { id: 1, url: 'https://example.com/page' };
  mock.fireActivated(1);
  const badgeCalls = mock.getBadgeCalls();
  const lastText = [...badgeCalls].reverse().find(c => c.type === 'text');
  assert(lastText && lastText.text === '', 'Badge should be empty text on a non-enabled site, got: ' + JSON.stringify(lastText));
}

// --- Test 4: Badge shows current speed on an enabled site - with no video-presence
// signal involved at all (no videoPresenceState message is fired in this test). ---
{
  const mock = createMockChrome();
  mock.setStore({ enabledSites: ['video-site.com'], currentSpeed: 1.75 });
  loadBackgroundWith(mock);
  mock.chrome.tabs._activeTab = { id: 3, url: 'https://video-site.com/watch' };
  mock.clearBadgeCalls();
  mock.fireActivated(3);
  const badgeCalls = mock.getBadgeCalls();
  const lastText = [...badgeCalls].reverse().find(c => c.type === 'text');
  assert(lastText && lastText.text === '1.75x', 'Badge should show current speed for any enabled site, video or not, got: ' + JSON.stringify(lastText));
}

// --- Test 5: Badge reflects enabled-state via substring domain matching (e.g. an
// entry like "youtube.com" also covers "m.youtube.com"), same matching rule
// content.js's isCurrentSiteEnabled() uses. ---
{
  const mock = createMockChrome();
  mock.setStore({ enabledSites: ['youtube.com'], currentSpeed: 1.0 });
  loadBackgroundWith(mock);
  mock.chrome.tabs._activeTab = { id: 4, url: 'https://m.youtube.com/watch?v=abc' };
  mock.clearBadgeCalls();
  mock.fireActivated(4);
  const badgeCalls = mock.getBadgeCalls();
  const lastText = [...badgeCalls].reverse().find(c => c.type === 'text');
  assert(lastText && lastText.text === '1x', 'Badge should show speed on a subdomain matching an enabledSites entry, got: ' + JSON.stringify(lastText));
}

// --- Test 6: background tab onUpdated events are skipped (perf optimization), active tab's are not ---
{
  const mock = createMockChrome();
  mock.setStore({ enabledSites: ['site.com'], currentSpeed: 1.0 });
  loadBackgroundWith(mock);
  mock.chrome.tabs._activeTab = { id: 10, url: 'https://site.com/' };
  mock.fireActivated(10);
  mock.clearBadgeCalls();
  // A background tab (id 99) completes loading - should NOT trigger a badge recompute.
  mock.fireUpdated(99, { status: 'complete' });
  assert(mock.getBadgeCalls().length === 0, 'onUpdated for a non-active background tab should not trigger badge recompute');
  // The active tab completing SHOULD trigger a recompute.
  mock.fireUpdated(10, { status: 'complete' });
  assert(mock.getBadgeCalls().length > 0, 'onUpdated for the active tab should trigger a badge recompute');
}

// --- Test 7: 'updateSpeed' message no longer sends the dead 'speedChanged' tab broadcast ---
{
  const mock = createMockChrome();
  mock.setStore({ enabledSites: ['site.com'], currentSpeed: 1.0 });
  loadBackgroundWith(mock);
  mock.chrome.tabs._activeTab = { id: 11, url: 'https://site.com/' };
  mock.fireActivated(11);
  mock.fireMessage({ action: 'updateSpeed', speed: 2.5 }, {});
  const sent = mock.getSentTabMessages();
  assert(sent.length === 0, 'updateSpeed handling should no longer broadcast a redundant speedChanged tab message, got: ' + JSON.stringify(sent));
}

// --- Test 8: a pushState-style URL change (YouTube Shorts / FB Reels scrolling between
// clips) correctly re-evaluates the badge on every clip - crossing from an enabled site
// to a non-enabled one clears the badge, and back again restores it. Since enabled-state
// is now read straight off tab.url on every recompute (no accumulated per-tab state),
// this works the same whether the URL change was a real navigation or in-page. ---
{
  const mock = createMockChrome();
  mock.setStore({ enabledSites: ['youtube.com'], currentSpeed: 1.0 });
  loadBackgroundWith(mock);
  mock.chrome.tabs._activeTab = { id: 20, url: 'https://youtube.com/shorts/clip1' };
  mock.fireActivated(20);
  mock.clearBadgeCalls();

  // Scrolling to the next clip: the site updates the URL via pushState, with no
  // status transition (no real navigation happens) - Chrome still fires onUpdated
  // with changeInfo.url set for this.
  mock.chrome.tabs._activeTab = { id: 20, url: 'https://youtube.com/shorts/clip2' };
  mock.fireUpdated(20, { url: 'https://youtube.com/shorts/clip2' });
  let lastText = [...mock.getBadgeCalls()].reverse().find(c => c.type === 'text');
  assert(lastText && lastText.text === '1x',
    'Badge should still show the speed after a pushState-only URL change between clips on the same enabled site, got: ' + JSON.stringify(lastText));

  // A later "clip" that happens to be on a different, non-enabled domain (e.g. an
  // embedded cross-site player) should immediately clear the badge - no stale state.
  mock.clearBadgeCalls();
  mock.chrome.tabs._activeTab = { id: 20, url: 'https://other-video-site.com/embed/xyz' };
  mock.fireUpdated(20, { url: 'https://other-video-site.com/embed/xyz' });
  lastText = [...mock.getBadgeCalls()].reverse().find(c => c.type === 'text');
  assert(lastText && lastText.text === '',
    'Badge should clear immediately when a pushState-style URL change lands on a non-enabled domain, got: ' + JSON.stringify(lastText));
}

// --- Test 9: badge state does not depend on any worker-restart-sensitive in-memory
// per-tab tracking - since enabled-state is recomputed fresh from tab.url on every
// call, a simulated service-worker restart changes nothing about the badge. This is
// the structural replacement for the old, more elaborate session-storage-persistence
// regression tests (v0.7.3) - there's no state left to lose. ---
{
  const mock = createMockChrome();
  mock.setStore({ enabledSites: ['youtube.com'], currentSpeed: 1.0 });
  loadBackgroundWith(mock);
  mock.chrome.tabs._activeTab = { id: 30, url: 'https://youtube.com/shorts/clip1' };
  mock.fireActivated(30);

  mock.simulateWorkerRestart();
  loadBackgroundWith(mock);
  mock.clearBadgeCalls();

  mock.chrome.tabs._activeTab = { id: 30, url: 'https://youtube.com/shorts/clip2' };
  mock.fireUpdated(30, { url: 'https://youtube.com/shorts/clip2' });
  const lastText = [...mock.getBadgeCalls()].reverse().find(c => c.type === 'text');
  assert(lastText && lastText.text === '1x',
    'Badge should still show the speed after a simulated worker restart, got: ' + JSON.stringify(lastText));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
