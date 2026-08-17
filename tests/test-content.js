// Logic-level tests for content.js: opt-in site gating (isCurrentSiteEnabled),
// speed application, the recycled-<video>-element speed-enforcement listeners
// (YouTube Shorts / FB Reels), keyboard-shortcut gating, and the
// storage.onChanged fast path (no extra chrome.storage.sync.get round trip).
// Uses a hand-rolled fake DOM (mock-content-env.js) rather than jsdom, since this
// environment has no network access to install one - see AGENTS.md.
//
// Note: video-presence detection/reporting (hasVideoElements, reportVideoPresence,
// the videoPresenceState message) was removed from content.js entirely in v0.8.0 -
// the toolbar badge is now driven purely by "is this site enabled" (computed in
// background.js from the tab's URL), not by whether a <video> is present. See
// AGENTS.md's "Recent changes" for why, and test-background.js for badge coverage.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createFakeDocument, makeVideo, createMockChromeForContent } = require('./mock-content-env');

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; }
  else { failed++; console.error('FAIL:', msg); }
}
function sleep(ms) { return new Promise(res => setTimeout(res, ms)); }

const CONTENT_JS = fs.readFileSync(path.join(__dirname, '../content.js'), 'utf8');

function loadContentScript({ hostname = 'example.com', videos = [], store = {}, isTopFrame = true } = {}) {
  const mock = createMockChromeForContent();
  mock.setStore(store);
  const fakeDoc = createFakeDocument(videos);

  const sandbox = {
    console,
    setTimeout, clearTimeout, setInterval, clearInterval,
    chrome: mock.chrome,
  };
  sandbox.window = sandbox;
  sandbox.window.location = { hostname };
  sandbox.document = fakeDoc;
  if (!isTopFrame) {
    // Simulate an iframe: window.top must be a DIFFERENT object than window.
    sandbox.window.top = {};
  } else {
    sandbox.window.top = sandbox.window;
  }

  vm.createContext(sandbox);
  vm.runInContext(CONTENT_JS, sandbox, { filename: 'content.js' });

  const run = (src) => vm.runInContext(src, sandbox);
  return { sandbox, mock, fakeDoc, run };
}

(async () => {

// --- Test 1: isCurrentSiteEnabled default false, becomes true on match, respects www-stripping ---
{
  const { sandbox, run } = loadContentScript({ hostname: 'www.example.com', store: { enabledSites: [] } });
  assert(sandbox.isCurrentSiteEnabled() === false, 'Default (empty enabledSites) should mean site is NOT enabled');
  run("settings.enabledSites = ['example.com'];");
  assert(sandbox.isCurrentSiteEnabled() === true, 'www.example.com should match enabledSites entry "example.com" (www stripped)');
  sandbox.window.location.hostname = 'vimeo.com';
  assert(sandbox.isCurrentSiteEnabled() === false, 'Unrelated domain should not be enabled');
  sandbox.window.location.hostname = 'm.youtube.com';
  run("settings.enabledSites = ['youtube.com'];");
  assert(sandbox.isCurrentSiteEnabled() === true, 'Subdomain m.youtube.com should match enabledSites entry "youtube.com"');
}

// --- Test 2: applySpeedToAllVideos only applies when BOTH globally enabled AND site enabled ---
{
  const v1 = makeVideo({ playbackRate: 1.0 });
  const { sandbox, run } = loadContentScript({
    hostname: 'site.com',
    videos: [v1],
    store: { enabledSites: [], enabled: true },
  });
  sandbox.applySpeedToAllVideos(2.0);
  assert(v1.playbackRate === 1.0, 'Speed should NOT apply on a site not in enabledSites (opt-in default)');

  run("settings.enabledSites = ['site.com'];");
  sandbox.applySpeedToAllVideos(2.0);
  assert(v1.playbackRate === 2.0, 'Speed SHOULD apply once the site is added to enabledSites');

  run("settings.enabled = false;");
  sandbox.applySpeedToAllVideos(3.0);
  assert(v1.playbackRate === 2.0, 'Speed should NOT apply when the global enabled switch is off, even on an enabled site');
}

// --- Test 3: only speed-enforcement-relevant media events are registered as delegated listeners ---
// ('pause'/'ended' were dropped back in v0.6.0 for the presence tracker that has
// since been removed entirely - they were never needed for speed enforcement
// either, so they stay excluded.)
{
  const v1 = makeVideo({ paused: false });
  const { fakeDoc } = loadContentScript({ videos: [v1] });
  const registered = Object.keys(fakeDoc._delegatedListenerTypes());
  assert(!registered.includes('pause'), "'pause' should not be a registered delegated media-event listener, got: " + JSON.stringify(registered));
  assert(!registered.includes('ended'), "'ended' should not be a registered delegated media-event listener, got: " + JSON.stringify(registered));
  assert(registered.includes('play') && registered.includes('loadstart') && registered.includes('ratechange'),
    'play/loadstart/ratechange should be registered for speed-enforcement, got: ' + JSON.stringify(registered));
}

// --- Test 4: recycled <video> elements (YouTube Shorts / FB Reels) get the current
// speed re-applied when the browser resets playbackRate to 1.0 on a source change ---
// This is the actual regression this listener set exists for: sites like these reuse
// a pool of <video> nodes and just swap the source per clip instead of inserting a new
// node, and the browser resets playbackRate as part of resource selection when that
// happens. 'loadstart' fires right as that reset occurs, so it's the signal used to
// restore the user's chosen speed.
{
  const v1 = makeVideo({ playbackRate: 1.0 }); // as if just reset by the browser
  const { fakeDoc } = loadContentScript({
    hostname: 'youtube.com',
    videos: [v1],
    store: { enabledSites: ['youtube.com'], enabled: true, currentSpeed: 2.0 },
  });
  fakeDoc._dispatchMediaEvent('loadstart', v1);
  assert(v1.playbackRate === 2.0,
    "A recycled video's playbackRate should be restored to settings.currentSpeed on 'loadstart', got: " + v1.playbackRate);
}

// --- Test 5: storage.onChanged applies new values directly, WITHOUT an extra chrome.storage.sync.get round trip ---
{
  const { sandbox, mock } = loadContentScript({ store: { currentSpeed: 1.0, enabledSites: ['site.com'] }, hostname: 'site.com' });
  const callsAfterInitialLoad = mock.getSyncGetCallCount();
  assert(callsAfterInitialLoad === 1, 'Expected exactly one chrome.storage.sync.get call during initial loadSettings(), got ' + callsAfterInitialLoad);

  mock.fireStorageChanged({ currentSpeed: { newValue: 3.0, oldValue: 1.0 } });
  assert(mock.getSyncGetCallCount() === callsAfterInitialLoad,
    'storage.onChanged should apply changes.newValue directly without an additional chrome.storage.sync.get call, call count went from '
    + callsAfterInitialLoad + ' to ' + mock.getSyncGetCallCount());

  const speedNow = vm.runInContext('settings.currentSpeed', sandbox);
  assert(speedNow === 3.0, 'settings.currentSpeed should be updated to the new value from the storage.onChanged payload, got ' + speedNow);
}

// --- Test 6: handleKeyDown gating - shortcut is inert on a non-enabled site, works on an enabled one ---
{
  const v1 = makeVideo({ playbackRate: 1.0 });
  const { sandbox, run, mock } = loadContentScript({
    hostname: 'site.com',
    videos: [v1],
    store: { enabledSites: [], enabled: true, currentSpeed: 1.0, speedStep: 0.25, minSpeed: 0.25, maxSpeed: 5.0 },
  });
  let defaultPrevented = false;
  const evt = { ctrlKey: true, key: 'ArrowUp', target: { tagName: 'BODY' }, preventDefault: () => { defaultPrevented = true; }, stopPropagation: () => {} };

  sandbox.handleKeyDown(evt);
  assert(defaultPrevented === false, 'Ctrl+ArrowUp should be left alone (not intercepted) on a site not in enabledSites');
  assert(v1.playbackRate === 1.0, 'Speed should not change via shortcut on a non-enabled site');

  run("settings.enabledSites = ['site.com'];");
  mock.clearSentMessages();
  sandbox.handleKeyDown(evt);
  assert(defaultPrevented === true, 'Ctrl+ArrowUp should be intercepted once the site is enabled');
  assert(Math.abs(v1.playbackRate - 1.25) < 1e-9, 'Speed should increase by speedStep on an enabled site, got ' + v1.playbackRate);
  const sent = mock.getSentMessages();
  assert(sent.some(m => m.action === 'updateSpeed' && m.speed === 1.25), 'Should notify background of the new speed via updateSpeed message');
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
})();
