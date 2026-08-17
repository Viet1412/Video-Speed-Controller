// Background Service Worker for Video Speed Controller
const DEFAULT_SETTINGS = {
  enabled: true,
  currentSpeed: 1.0,
  speedStep: 0.25,
  minSpeed: 0.25,
  maxSpeed: 5.0,
  resetSpeed: 1.0,
  resetShortcut: 'Ctrl+0',
  // Opt-in model: the extension is OFF by default on every site. It only runs
  // on sites explicitly added here (via the popup's "Enable Site" button, or
  // the options page). Empty by default - nothing is enabled out of the box.
  enabledSites: [],
  showOverlay: true,
  overlayDurationMs: 1200
};

// Debounce rapid-fire speed writes (e.g. holding/mashing Ctrl+ArrowUp) into a
// single chrome.storage.sync.set call. Badge + in-tab behavior stay instant
// (they don't wait on this); only the persisted-settings write is coalesced,
// which keeps us comfortably under storage.sync's write-rate quota during
// bursts of shortcut presses instead of writing on every single keystroke.
let pendingSpeed = null;
let speedWriteTimer = null;
const SPEED_WRITE_DEBOUNCE_MS = 400;

function scheduleSpeedWrite(speed) {
  pendingSpeed = speed;
  if (speedWriteTimer) clearTimeout(speedWriteTimer);
  speedWriteTimer = setTimeout(() => {
    if (pendingSpeed !== null) {
      chrome.storage.sync.set({ currentSpeed: pendingSpeed });
    }
    pendingSpeed = null;
    speedWriteTimer = null;
  }, SPEED_WRITE_DEBOUNCE_MS);
}

// Initialize settings on install/update.
chrome.runtime.onInstalled.addListener((details) => {
  chrome.storage.sync.get(DEFAULT_SETTINGS, (stored) => {
    chrome.storage.sync.set(stored);

    // Versions before the opt-in rework stored a "whitelistedSites" list of
    // sites where the extension was DISABLED (opt-out model). Its semantics
    // are the inverse of the current "enabledSites" allow-list, so the old
    // values can't be carried forward automatically - doing so would silently
    // re-enable the extension on every site the user had NOT disabled it on,
    // which is the opposite of the new "off until you opt in" default. Just
    // drop the stale key instead of guessing at a translation.
    if (details.reason === 'update') {
      chrome.storage.sync.remove('whitelistedSites');
    }

    refreshBadgeForActiveTab();
  });
});

// Update extension icon badge. The badge is shown whenever the active tab's
// site is enabled - full stop. Earlier versions gated this on whether the
// tab additionally had a <video> element present, which required tracking
// per-tab/per-frame video-presence state (messages from every content script
// frame, an in-memory map, and - after an MV3 service-worker-restart bug
// surfaced - persisting that map to chrome.storage.session just to survive
// the worker being unloaded). Tying the badge to "is this site enabled"
// instead removes that whole tracking system: enabled-state is derived fresh
// from the tab's current URL + settings on every call, so there's no
// per-tab state to accumulate, lose track of, or need to survive a worker
// restart - it's simpler and, incidentally, immune to the class of bug that
// v0.7.3 had to specifically patch around. The tradeoff: there's no longer a
// distinct "OFF" indicator for a non-enabled site - the badge is either the
// current speed (enabled) or hidden (not enabled), which is also what "only
// display when on an enabled site" calls for.
function updateBadge(speed, isEnabled) {
  if (!isEnabled) {
    chrome.action.setBadgeText({ text: '' });
    return;
  }

  const text = speed === 1.0 ? "1x" : speed.toFixed(speed % 1 === 0 ? 0 : (speed * 10 % 1 === 0 ? 1 : 2)) + "x";
  chrome.action.setBadgeText({ text: text });

  if (speed > 1.0) {
    chrome.action.setBadgeBackgroundColor({ color: "#b10085" }); 
  } else if (speed < 1.0) {
    chrome.action.setBadgeBackgroundColor({ color: "#D97706" }); 
  } else {
    chrome.action.setBadgeBackgroundColor({ color: "#10B981" }); // Green for 1x
  }
}

// Single source of truth for recomputing the badge: reads the active tab's
// URL and settings from storage, matches the URL's domain against
// enabledSites, and updates the badge accordingly. `overrideSpeed`, when
// provided, is used instead of the (possibly not-yet-flushed) stored speed,
// so the badge reacts instantly to shortcut presses even though the storage
// write itself is debounced.
function refreshBadgeForActiveTab(overrideSpeed) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs[0];

    chrome.storage.sync.get(DEFAULT_SETTINGS, (settings) => {
      const speed = overrideSpeed !== undefined ? overrideSpeed : settings.currentSpeed;
      let isEnabled = false;
      if (tab && tab.url) {
        try {
          const domain = new URL(tab.url).hostname.replace(/^www\./, '');
          isEnabled = settings.enabledSites.some(site => site.trim() && domain.includes(site.trim().toLowerCase()));
        } catch (e) {
          // Ignore invalid/non-http URLs like chrome:// or about:blank
        }
      }
      updateBadge(speed, isEnabled);
    });
  });
}

// Track the active tab ourselves so tab-update events on background tabs (a
// site auto-refreshing content, ads reloading, etc.) can be skipped without
// even a storage read - chrome.tabs.onUpdated fires per-tab, not just for the
// active one, and on a browser with many open tabs most of those events are
// for tabs the user isn't looking at.
let activeTabId = null;
chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
  if (tabs[0]?.id !== undefined) activeTabId = tabs[0].id;
});

// Handle messages from Content Script and Popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'updateSpeed') {
    scheduleSpeedWrite(message.speed);
    refreshBadgeForActiveTab(message.speed);
    sendResponse({ status: 'ok' });
  } else if (message.action === 'updateBadge') {
    refreshBadgeForActiveTab();
    sendResponse({ status: 'ok' });
  }
  return true;
});

// Keep the badge in sync as the user switches tabs or navigates.
chrome.tabs.onActivated.addListener(({ tabId }) => {
  activeTabId = tabId;
  refreshBadgeForActiveTab();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  // Skip the badge recompute for tabs that aren't currently active - their
  // badge state isn't visible anyway, and browsers with many open tabs can
  // generate a steady stream of onUpdated events (auto-refreshing pages, ads)
  // that would otherwise each cost a tabs.query + storage.sync.get for nothing.
  if (tabId !== activeTabId) return;

  // Every URL change (including a history.pushState()-driven one, like
  // YouTube Shorts / Facebook Reels update on every clip) or completed load
  // gets a fresh recompute. Unlike the old video-presence tracker, there's no
  // per-tab state that a pushState navigation could wipe or leave stale here
  // - enabled-state is read straight off tab.url each time - so this no
  // longer needs to distinguish a genuine navigation from an in-page one.
  if (changeInfo.url || changeInfo.status === 'complete') {
    refreshBadgeForActiveTab();
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === activeTabId) activeTabId = null;
});
