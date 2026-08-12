// Background Service Worker for Video Speed Controller
const DEFAULT_SETTINGS = {
  enabled: true,
  currentSpeed: 1.0,
  speedStep: 0.25,
  minSpeed: 0.25,
  maxSpeed: 5.0,
  resetSpeed: 1.0,
  resetShortcut: 'Ctrl+0',
  whitelistedSites: ['netflix.com', 'movies.com'],
  showOverlay: true,
  overlayDurationMs: 1200,
  rememberLastSpeed: true
};

// Tracks which frames of which tabs currently have a playing <video>.
// tabId -> Set<frameId>. A tab "has a playing video" if this set is non-empty,
// which lets us correctly badge tabs where the video lives inside an iframe
// (e.g. an embedded YouTube player) as well as the top-level page.
const tabVideoFrames = new Map();

function tabHasPlayingVideo(tabId) {
  const frames = tabVideoFrames.get(tabId);
  return !!frames && frames.size > 0;
}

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

// Initialize settings on install
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.sync.get(DEFAULT_SETTINGS, (stored) => {
    chrome.storage.sync.set(stored);
    refreshBadgeForActiveTab();
  });
});

// Update extension icon badge. The badge is only ever shown while a video is
// actually playing in the active tab - otherwise it's cleared, since a speed
// (or "OFF") indicator is only meaningful information when there's something
// to control.
function updateBadge(speed, isWhitelisted, hasPlayingVideo) {
  if (!hasPlayingVideo) {
    chrome.action.setBadgeText({ text: '' });
    return;
  }

  if (isWhitelisted) {
    chrome.action.setBadgeText({ text: 'OFF' });
    chrome.action.setBadgeBackgroundColor({ color: '#6B7280' }); // Gray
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

// Single source of truth for recomputing the badge: reads the active tab,
// looks up its tracked playing-video state, and reads whitelist/speed from
// storage. `overrideSpeed`, when provided, is used instead of the (possibly
// not-yet-flushed) stored speed, so the badge reacts instantly to shortcut
// presses even though the storage write itself is debounced.
function refreshBadgeForActiveTab(overrideSpeed) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const tab = tabs[0];
    const hasVideo = tab && tab.id !== undefined ? tabHasPlayingVideo(tab.id) : false;

    chrome.storage.sync.get(DEFAULT_SETTINGS, (settings) => {
      const speed = overrideSpeed !== undefined ? overrideSpeed : settings.currentSpeed;
      let isWhitelisted = false;
      if (tab && tab.url) {
        try {
          const domain = new URL(tab.url).hostname.replace(/^www\./, '');
          isWhitelisted = settings.whitelistedSites.some(site => site.trim() && domain.includes(site.trim().toLowerCase()));
        } catch (e) {
          // Ignore invalid/non-http URLs like chrome:// or about:blank
        }
      }
      updateBadge(speed, isWhitelisted, hasVideo);
    });
  });
}

// Handle messages from Content Script and Popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'updateSpeed') {
    scheduleSpeedWrite(message.speed);
    refreshBadgeForActiveTab(message.speed);

    // Broadcast to other tabs if needed
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]?.id) {
        chrome.tabs.sendMessage(tabs[0].id, { action: 'speedChanged', speed: message.speed });
      }
    });
    sendResponse({ status: 'ok' });
  } else if (message.action === 'updateBadge') {
    refreshBadgeForActiveTab();
    sendResponse({ status: 'ok' });
  } else if (message.action === 'videoPlaybackState') {
    const tabId = sender.tab?.id;
    const frameId = sender.frameId ?? 0;
    if (tabId !== undefined) {
      let frames = tabVideoFrames.get(tabId);
      if (message.hasPlayingVideo) {
        if (!frames) {
          frames = new Set();
          tabVideoFrames.set(tabId, frames);
        }
        frames.add(frameId);
      } else if (frames) {
        frames.delete(frameId);
        if (frames.size === 0) tabVideoFrames.delete(tabId);
      }
      refreshBadgeForActiveTab();
    }
    sendResponse({ status: 'ok' });
  }
  return true;
});

// Keep the badge in sync as the user switches tabs or navigates.
chrome.tabs.onActivated.addListener(() => {
  refreshBadgeForActiveTab();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url) {
    // A (top-frame) navigation invalidates any previously tracked playing-video
    // state for this tab - the old page's frames are gone.
    tabVideoFrames.delete(tabId);
    refreshBadgeForActiveTab();
  }
  if (changeInfo.status === 'complete') {
    refreshBadgeForActiveTab();
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabVideoFrames.delete(tabId);
});
