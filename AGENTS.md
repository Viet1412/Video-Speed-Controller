# AGENTS.md

Guidance for AI coding agents (and humans) working on this repository. Read this
fully before making changes — it front-loads the non-obvious behavior that isn't
visible from skimming file names.

## What this is

A Chrome Manifest V3 extension that lets users control `<video>` playback speed on
any website via keyboard shortcuts, with a toolbar badge, an on-screen HUD, and
per-site whitelisting. No build step, no bundler, no dependencies — plain JS/HTML/CSS
loaded directly by Chrome. Load it unpacked via `chrome://extensions` → Developer mode
→ "Load unpacked".

## File map

| File | Role |
|---|---|
| `manifest.json` | MV3 config. Content script runs on `<all_urls>`, `all_frames: true`, `document_idle`. |
| `content.js` | Injected into every page **and every iframe**. Owns: applying speed to videos, keyboard shortcuts, the on-screen HUD, and reporting play/pause state to the background worker. This is where most bugs and features live. |
| `content.css` | Styles for the `.vsc-hud-badge` on-screen overlay. |
| `background.js` | MV3 service worker. Owns: the toolbar badge (`chrome.action`), aggregating "is a video playing" across tabs/frames, debounced settings writes, whitelist badge logic. |
| `popup.html/js/css` | Toolbar popup UI — quick speed controls, step size, min/max range, per-site whitelist toggle. |
| `options.html/js` | Full options page — whitelist domain list, reset shortcut. |
| `icon*.png` | Toolbar icons. |

## Core architecture — read this before touching anything

**Settings source of truth:** `chrome.storage.sync`, shape defined redundantly as
`DEFAULT_SETTINGS` in `background.js` and as the initial `settings` object in
`content.js` / `DEFAULT_SETTINGS` in `popup.js`. These three copies **must be kept in
sync manually** — there's no shared module (no build step to share one). If you add a
setting, add it in all three places.

**Multi-frame model:** `content.js` runs once per frame, including iframes (embedded
players, e.g. a YouTube embed on a blog post). Code in `content.js` should not assume
it's the top frame unless explicitly checking `window.top === window`. `background.js`
tracks state **per tab AND per frame** (`tabId -> Set<frameId>`) precisely because a
video might be playing inside a subframe while the top frame has none.

**Messaging protocol** (all via `chrome.runtime.sendMessage` / `onMessage`):
- `content.js → background.js`:
  - `updateSpeed` `{speed, isWhitelisted}` — sent on every keyboard-shortcut speed
    change. Background debounces the actual storage write (see below) but updates the
    badge immediately.
  - `updateBadge` `{}` — sent (top frame only) after settings reload, telling
    background to recompute the badge from storage + the active tab's URL.
  - `videoPlaybackState` `{hasPlayingVideo}` — sent whenever a frame's "is any video
    playing" state changes. Background aggregates this per tab/frame.
- `background.js → content.js`:
  - `applySpeed` `{speed}` — sent from `popup.js` via background... actually sent
    directly tab-to-tab (see `popup.js`'s `notifyTabsAndBadge`) to apply a
    popup-initiated speed change to the active tab immediately.
  - `reloadSettings` — force a content script to re-pull `chrome.storage.sync`.
- `popup.js` talks to `background.js` (`updateSpeed`) and directly to the active tab's
  content script (`applySpeed`) — both paths exist and both matter; don't remove
  either when refactoring.

**Why the toolbar badge is not a simple "read storage and render" function:** It
depends on three independent, asynchronously-updated inputs — (1) the current speed
+ whitelist config in `chrome.storage.sync`, (2) the active tab's URL/domain, and (3)
whether a video is *currently playing* in that tab (tracked in-memory in
`background.js`, not persisted). `refreshBadgeForActiveTab()` in `background.js` is
the single function that reconciles all three — route badge-related changes through
it rather than calling `chrome.action.setBadgeText` directly elsewhere.

## Known non-obvious browser behavior this codebase works around

1. **Recycled `<video>` elements reset `playbackRate` to 1.0.** Sites like YouTube
   Shorts and Facebook Reels reuse a small pool of `<video>` elements and swap the
   `src` as the user scrolls, rather than creating a new element per clip. Per the
   HTML spec, changing a video's source resets `playbackRate` to
   `defaultPlaybackRate` (1.0). `content.js` handles this with a single
   capture-phase, delegated listener on `document` for
   `loadstart/emptied/loadedmetadata/durationchange/play/playing/ratechange` (see the
   "Speed persistence across recycled `<video>` elements" section in `content.js`).
   **Do not** try to "fix" this by re-adding a `MutationObserver` watching for new
   `<video>` nodes — that doesn't catch the recycled-element case (no node is added)
   and was already tried and removed for being both ineffective for this bug and
   expensive (see next point).

2. **No `MutationObserver` on purpose.** An earlier version watched the whole
   document (`childList + subtree`) to catch newly inserted `<video>` elements. It was
   removed because (a) it doesn't fire for element *reuse* (see above — the actual
   bug), and (b) it's expensive on mutation-heavy SPAs (YouTube, X/Twitter, Facebook
   can mutate the DOM dozens of times/second), running a `querySelectorAll('video')`
   on every batch. The delegated media-event listeners cover every case a
   `MutationObserver` would have (any video, new or recycled, fires
   `loadstart`/`loadedmetadata`/`play` as it loads its source); videos already present
   at script-injection time are covered by the `applySpeedToAllVideos()` call in
   `loadSettings()`. If you find a real gap this doesn't cover, prefer a narrow,
   targeted fix over reintroducing a full-document observer.

3. **Media events don't bubble, but capture-phase listeners still work.**
   `document.addEventListener(evt, handler, true)` — the `true` (capture) is load
   bearing. Media events (`play`, `pause`, `loadedmetadata`, etc.) are dispatched
   directly at the `<video>` element and don't bubble back up, but a capture-phase
   listener on an ancestor still sees them on the way *down* to the target regardless
   of the event's `bubbles` flag. This is how one `document`-level listener catches
   events from every video on the page, including ones added after the listener was
   registered.

4. **`chrome.storage.sync` has write-rate quotas.** `background.js` debounces
   `currentSpeed` writes (`scheduleSpeedWrite`, 400ms) so that mashing the speed-up/
   down shortcut doesn't hit `MAX_WRITE_OPERATIONS_PER_MINUTE`. The badge and in-page
   behavior update instantly regardless (they don't wait on the debounce) — only the
   persisted-storage write is delayed. Known tradeoff: an MV3 service worker can be
   terminated by Chrome while a `setTimeout` is pending, which could drop the final
   debounced write in rare cases (user's very last shortcut press lands right as the
   worker independently decides to suspend). This is considered acceptable given how
   short the debounce window is relative to the worker's idle timeout, and how
   unlikely the collision is in practice; don't "fix" it by writing on every keystroke
   again without re-reading this note.

5. **The toolbar badge only shows while a video is playing in the active tab** (both
   the speed badge and the whitelist "OFF" badge — this was an intentional decision,
   not an oversight: an idle badge with no video to control is just clutter).
   `content.js` tracks `!video.paused && !video.ended` across all `<video>` elements
   on the page, debounces bursts of play/pause events (150ms), and reports changes to
   `background.js`. A slow (4s) `setInterval` poll exists purely as a safety net for
   the rare case where a page removes a playing video from the DOM without ever
   firing `pause` (some SPAs do this on unmount) — event-driven updates handle the
   overwhelming majority of cases and the poll is cheap (no reflow).

## Making changes safely

- **New setting?** Add it to `DEFAULT_SETTINGS` in `background.js`, the `settings`
  object in `content.js`, and `DEFAULT_SETTINGS` in `popup.js`. Wire up its UI in
  `popup.html`/`options.html` and its handler in `popup.js`/`options.js`.
- **Touching badge logic?** Go through `refreshBadgeForActiveTab()` /
  `updateBadge()` in `background.js`. Don't call `chrome.action.setBadgeText`
  elsewhere.
- **Touching speed-application logic?** `applySpeedToAllVideos()` (bulk/initial
  apply) and `enforceCurrentSpeed()` (event-driven, single video) in `content.js`
  are the two paths — keep both in sync with any whitelist/enabled gating changes.
- **Whitelisting is substring-based**, not exact-domain-match:
  `host.includes(site)`. This is intentional (lets `youtube.com` match
  `m.youtube.com`, etc.) but means a whitelist entry like `tube.com` would also match
  `youtube.com` — a known sharp edge, not a bug to silently "fix" by switching to
  exact match without flagging it to the user first.
- **Test across the actual bug class this extension targets**: infinite-scroll /
  reel-style UIs (YouTube Shorts, Facebook/Instagram Reels, TikTok-style feeds) where
  `<video>` elements are recycled, not just simple `<video>` tags on static pages.
  Manual test loop: load unpacked → open a Shorts/Reels feed → set a speed → scroll
  through several videos → speed should persist without re-pressing the shortcut.
- **No build/lint/test tooling is configured.** Validate JS changes with
  `node --check <file>.js` for syntax sanity (there's no DOM in plain Node, so this
  only catches syntax errors, not runtime issues) and manual testing in Chrome via
  "Load unpacked" + `chrome://extensions` → Reload.

## Things that look like bugs but aren't (don't "fix" without checking here first)

- `background.js`'s `updateSpeed` handler broadcasts to `{active: true, currentWindow:
  true}` rather than the originating tab specifically — pre-existing behavior, kept
  for parity; revisit only if multi-window usage becomes a reported problem.
- `popup.js` and `options.js` each independently read/write
  `chrome.storage.sync` rather than going through `background.js` — intentional, popup
  UI needs synchronous-feeling reads on open and there's no meaningful shared state to
  centralize beyond what storage already provides.
- The reset-speed keyboard shortcut is hardcoded in `content.js` (`Ctrl+0` or
  `Ctrl+Alt+R`) rather than reading the user-configurable `resetShortcut` string from settings. `options.html` and `options.js` may have a `resetShortcut` value but `content.js` never reads it back for the actual key-matching logic — this is a pending feature.
