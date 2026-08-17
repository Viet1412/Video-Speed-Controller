// Content Script injected into web pages
// Runs in every frame (see manifest.json all_frames) so it can control videos
// embedded inside iframes (e.g. a YouTube embed on a blog post), not just the
// top-level page.
let settings = {
  enabled: true,
  currentSpeed: 1.0,
  speedStep: 0.25,
  minSpeed: 0.25,
  maxSpeed: 5.0,
  resetSpeed: 1.0,
  resetShortcut: 'Ctrl+0',
  enabledSites: [],
  showOverlay: true,
  overlayDurationMs: 1200
};

let hudTimer = null;
// Cache the HUD element instead of calling getElementById() on every speed
// change - the node is created once and reused for the lifetime of the page.
let hudElement = null;

// Helper to check per-site opt-in. The extension is OFF by default on every
// site; it only runs on sites the user has explicitly added via the "Enable
// Site" button (popup) or the options page. Matching is substring-based (see
// AGENTS.md) so an entry like "youtube.com" also matches "m.youtube.com".
function isCurrentSiteEnabled() {
  const host = window.location.hostname.replace(/^www\./, '').toLowerCase();
  return settings.enabledSites.some(site => site.trim() && host.includes(site.trim().toLowerCase()));
}

// Load settings from storage
function loadSettings() {
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
    chrome.storage.sync.get(settings, (items) => {
      settings = { ...settings, ...items };
      applySpeedToAllVideos(settings.currentSpeed);

      // Ping the background page so it can recompute the toolbar badge (it
      // re-derives speed/enabled-state from storage + the active tab's URL, so
      // we don't need to pass those values here). Only the top frame needs to
      // do this - on iframe-heavy pages every subframe would otherwise send an
      // identical, redundant message on every settings change.
      if (window.top === window && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({ action: 'updateBadge' });
      }
    });
  }
}

// Listen for storage changes. `changes` already carries the new values, so we
// apply them directly instead of doing a second chrome.storage.sync.get()
// round trip - this fires on every settings write (including every debounced
// speed update), so avoiding the extra read matters across many frames/tabs.
if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;

    let relevantChange = false;
    for (const key of Object.keys(changes)) {
      if (key in settings) {
        settings[key] = changes[key].newValue;
        relevantChange = true;
      }
    }
    if (!relevantChange) return;

    applySpeedToAllVideos(settings.currentSpeed);
    if (window.top === window && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ action: 'updateBadge' });
    }
  });
}

// Apply playback speed to all <video> tags on page
function applySpeedToAllVideos(speed) {
  if (!isCurrentSiteEnabled() || !settings.enabled) return;

  const videos = document.querySelectorAll('video');
  videos.forEach(video => {
    try {
      video.playbackRate = speed;
    } catch (e) {
      console.warn('Video Speed Controller: Could not set playbackRate', e);
    }
  });
}

// Create/show visual HUD overlay on screen
function showSpeedHUD(speed, messageStr) {
  if (!settings.showOverlay) return;

  if (!hudElement) {
    hudElement = document.createElement('div');
    hudElement.id = 'vsc-hud-overlay';
    hudElement.className = 'vsc-hud-badge';
    document.body.appendChild(hudElement);
  }
  const hud = hudElement;

  const isReset = speed === settings.resetSpeed;
  const isEnabled = isCurrentSiteEnabled();

  if (!isEnabled) {
    hud.innerHTML = `<span class="vsc-hud-icon">⛔</span> Site Not Enabled`;
    hud.style.borderColor = '#EF4444';
  } else {
    hud.innerHTML = `<span class="vsc-hud-icon">${isReset ? '↺' : '⚡'}</span> ${speed.toFixed(2)}x Speed`;
    hud.style.borderColor = '#3B82F6';
  }

  hud.classList.add('vsc-show');

  if (hudTimer) clearTimeout(hudTimer);
  hudTimer = setTimeout(() => {
    hud.classList.remove('vsc-show');
  }, settings.overlayDurationMs || 1200);
}

// Handle keyboard shortcuts
function handleKeyDown(event) {
  // Ignore if user is typing in input, textarea, contenteditable
  const target = event.target;
  if (
    target && (
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.isContentEditable ||
      target.tagName === 'SELECT'
    )
  ) {
    return;
  }

  if (!isCurrentSiteEnabled() || !settings.enabled) {
    return;
  }

  const isCtrlOrCmd = event.ctrlKey || event.metaKey;

  // Shortcut 1: Ctrl + ArrowUp -> Increase Speed by step
  if (isCtrlOrCmd && event.key === 'ArrowUp') {
    event.preventDefault();
    event.stopPropagation();

    let newSpeed = settings.currentSpeed + settings.speedStep;
    newSpeed = Math.min(settings.maxSpeed, Math.max(settings.minSpeed, newSpeed));
    newSpeed = Math.round(newSpeed * 100) / 100;

    settings.currentSpeed = newSpeed;
    applySpeedToAllVideos(newSpeed);
    showSpeedHUD(newSpeed);

    if (chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ action: 'updateSpeed', speed: newSpeed });
    }
  }

  // Shortcut 2: Ctrl + ArrowDown -> Decrease Speed by step
  else if (isCtrlOrCmd && event.key === 'ArrowDown') {
    event.preventDefault();
    event.stopPropagation();

    let newSpeed = settings.currentSpeed - settings.speedStep;
    newSpeed = Math.min(settings.maxSpeed, Math.max(settings.minSpeed, newSpeed));
    newSpeed = Math.round(newSpeed * 100) / 100;

    settings.currentSpeed = newSpeed;
    applySpeedToAllVideos(newSpeed);
    showSpeedHUD(newSpeed);

    if (chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ action: 'updateSpeed', speed: newSpeed });
    }
  }

  // Shortcut 3: Reset Speed to 1.0x (Ctrl + 0 or custom)
  else if (
    (isCtrlOrCmd && event.key === '0') ||
    (isCtrlOrCmd && event.altKey && (event.key === 'r' || event.key === 'R'))
  ) {
    event.preventDefault();
    event.stopPropagation();

    const resetVal = settings.resetSpeed || 1.0;
    settings.currentSpeed = resetVal;
    applySpeedToAllVideos(resetVal);
    showSpeedHUD(resetVal);

    if (chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ action: 'updateSpeed', speed: resetVal });
    }
  }
}

// --- Speed persistence across recycled <video> elements (YouTube Shorts, Facebook
// Reels, etc.) ---
// Sites like YouTube Shorts / FB Reels reuse a pool of <video> elements and just swap
// the source as the user scrolls, instead of inserting a new node. When a video's
// source changes, the browser resets playbackRate back to 1.0 as part of its normal
// resource-selection algorithm, which is why only the first clip kept the set speed.
// Media events don't bubble, but capture-phase listeners on document still see them
// on the way down to the target, so a single delegated listener catches every video -
// old, new, or recycled - without tracking individual elements.
//
// NOTE ON PERFORMANCE: an earlier version of this script also ran a MutationObserver
// on the whole document (childList + subtree) purely to catch newly-inserted <video>
// nodes. That is no longer needed and has been removed: any video, whether present at
// page load or inserted later, always fires 'loadstart'/'loadedmetadata'/'play' as it
// begins loading its source, so the delegated listeners below already catch it. Videos
// present at initial script injection are covered separately by the applySpeedToAllVideos()
// call in loadSettings(). Removing the observer avoids running a callback (with a
// querySelectorAll('video') per added subtree) on every single DOM mutation on the
// page - a meaningful cost on mutation-heavy SPAs like YouTube, X/Twitter, or Facebook,
// which can mutate the DOM dozens of times per second.
let isApplyingSpeed = false;

function enforceCurrentSpeed(video) {
  if (!isCurrentSiteEnabled() || !settings.enabled) return;
  if (Math.abs(video.playbackRate - settings.currentSpeed) < 0.001) return;

  isApplyingSpeed = true;
  try {
    video.playbackRate = settings.currentSpeed;
  } catch (e) {
    console.warn('Video Speed Controller: Could not set playbackRate', e);
  } finally {
    // playbackRate changes fire 'ratechange' as a queued task, so release the guard
    // on the next tick rather than synchronously.
    setTimeout(() => { isApplyingSpeed = false; }, 0);
  }
}

// Single delegated handler enforces speed on every relevant media event. This
// used to also report video-element presence to the background worker (to
// drive the toolbar badge) via a debounced videoPresenceState message - that
// whole subsystem (hasVideoElements/reportVideoPresence, the presence-report
// debounce, and a 5s safety-net poll) was removed in v0.8.0. The badge is now
// driven purely by "is this site enabled" (computed in background.js from the
// tab's URL), not by whether a <video> is present, so content.js no longer
// needs to track or report presence at all - see AGENTS.md's "Recent changes".
function handleMediaEvent(event) {
  const video = event.target;
  if (!video || video.tagName !== 'VIDEO') return;
  if (!isApplyingSpeed) enforceCurrentSpeed(video);
}

// 'loadstart'/'emptied' fire right as a new source begins loading (where the speed
// reset happens), 'loadedmetadata'/'durationchange'/'play'/'playing' catch it shortly
// after, and 'ratechange' catches any later override by the page's own player script.
// 'pause'/'ended' were never needed for speed enforcement and stay excluded.
['loadstart', 'emptied', 'loadedmetadata', 'durationchange', 'play', 'playing', 'ratechange']
  .forEach(evt => document.addEventListener(evt, handleMediaEvent, true));

// Initialization
document.addEventListener('keydown', handleKeyDown, true);
loadSettings();

// Messages from popup / background
if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'applySpeed') {
      settings.currentSpeed = message.speed;
      applySpeedToAllVideos(message.speed);
      showSpeedHUD(message.speed);
    } else if (message.action === 'reloadSettings') {
      loadSettings();
    }
  });
}
