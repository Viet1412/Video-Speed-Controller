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
  whitelistedSites: [],
  showOverlay: true,
  overlayDurationMs: 1200
};

let hudTimer = null;
// Cache the HUD element instead of calling getElementById() on every speed
// change - the node is created once and reused for the lifetime of the page.
let hudElement = null;

// Helper to check domain whitelisting
function isCurrentSiteWhitelisted() {
  const host = window.location.hostname.replace(/^www\./, '').toLowerCase();
  return settings.whitelistedSites.some(site => site.trim() && host.includes(site.trim().toLowerCase()));
}

// Load settings from storage
function loadSettings() {
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.sync) {
    chrome.storage.sync.get(settings, (items) => {
      settings = { ...settings, ...items };
      applySpeedToAllVideos(settings.currentSpeed);

      // Ping the background page so it can recompute the toolbar badge (it
      // re-derives speed/whitelist from storage + the active tab's URL, so we
      // don't need to pass those values here). Only the top frame needs to do
      // this - on iframe-heavy pages every subframe would otherwise send an
      // identical, redundant message on every settings change.
      if (window.top === window && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({ action: 'updateBadge' });
      }
    });
  }
}

// Listen for storage changes
if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync') {
      loadSettings();
    }
  });
}

// Apply playback speed to all <video> tags on page
function applySpeedToAllVideos(speed) {
  if (isCurrentSiteWhitelisted() || !settings.enabled) return;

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
  const isWhitelist = isCurrentSiteWhitelisted();

  if (isWhitelist) {
    hud.innerHTML = `<span class="vsc-hud-icon">⛔</span> Whitelisted Site`;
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

  if (isCurrentSiteWhitelisted() || !settings.enabled) {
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
      chrome.runtime.sendMessage({ action: 'updateSpeed', speed: newSpeed, isWhitelisted: false });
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
      chrome.runtime.sendMessage({ action: 'updateSpeed', speed: newSpeed, isWhitelisted: false });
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
      chrome.runtime.sendMessage({ action: 'updateSpeed', speed: resetVal, isWhitelisted: false });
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
  if (isCurrentSiteWhitelisted() || !settings.enabled) return;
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

// --- Video playback-state reporting (drives the toolbar badge visibility) ---
// The toolbar badge should only be shown while a video is actually playing in the
// active tab. Presence of a <video> tag isn't enough (e.g. a paused/ended player
// still counts as "no active video" for badge purposes), so we track play/pause/ended
// state and forward changes to the background service worker, which owns the
// per-tab/per-frame aggregation and badge rendering.
function isAnyVideoPlaying() {
  const videos = document.querySelectorAll('video');
  for (const video of videos) {
    if (!video.paused && !video.ended) return true;
  }
  return false;
}

let lastReportedPlayingState = null;
let playbackReportTimer = null;

function reportPlaybackState() {
  const playing = isAnyVideoPlaying();
  if (playing === lastReportedPlayingState) return;
  lastReportedPlayingState = playing;
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
    chrome.runtime.sendMessage({ action: 'videoPlaybackState', hasPlayingVideo: playing }, () => {
      // Swallow "Receiving end does not exist" errors that can happen if the
      // background worker was momentarily asleep; nothing to act on here.
      void chrome.runtime.lastError;
    });
  }
}

// Debounce bursts of play/pause/ended events (common on pages with several
// autoplaying preview videos, e.g. social media feeds) into a single check + message.
function schedulePlaybackStateReport() {
  if (playbackReportTimer) clearTimeout(playbackReportTimer);
  playbackReportTimer = setTimeout(reportPlaybackState, 150);
}

// Single delegated handler covers both concerns (speed enforcement + playback-state
// reporting) so we only need one set of listeners instead of two.
function handleMediaEvent(event) {
  const video = event.target;
  if (!video || video.tagName !== 'VIDEO') return;
  if (!isApplyingSpeed) enforceCurrentSpeed(video);
  schedulePlaybackStateReport();
}

// 'loadstart'/'emptied' fire right as a new source begins loading (where the speed
// reset happens), 'loadedmetadata'/'durationchange'/'play'/'playing' catch it shortly
// after, 'ratechange' catches any later override by the page's own player script, and
// 'pause'/'ended' are needed for playback-state (badge) tracking.
['loadstart', 'emptied', 'loadedmetadata', 'durationchange', 'play', 'playing', 'pause', 'ended', 'ratechange']
  .forEach(evt => document.addEventListener(evt, handleMediaEvent, true));

// Lightweight safety-net poll for playback state only. Removing videos from the DOM
// mid-playback (some SPAs unmount a video without ever firing 'pause') can't be
// observed through events alone, and reintroducing a full MutationObserver just for
// this would undo the performance win above. A rare, cheap poll (page-wide
// querySelectorAll + a .paused read - no reflow, no layout cost) self-heals that edge
// case without materially adding to steady-state CPU usage.
setInterval(reportPlaybackState, 4000);

// Initialization
document.addEventListener('keydown', handleKeyDown, true);
loadSettings();
schedulePlaybackStateReport();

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
