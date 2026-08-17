# AGENTS.md

Guidance for AI coding agents (and humans) working on this repository. Read this
fully before making changes — it front-loads the non-obvious behavior that isn't
visible from skimming file names.

## What this is

A Chrome Manifest V3 extension that lets users control `<video>` playback speed on
any website via keyboard shortcuts, with a toolbar badge, an on-screen HUD, and
opt-in per-site enabling. No build step, no bundler, no dependencies — plain JS/HTML/CSS
loaded directly by Chrome. Load it unpacked via `chrome://extensions` → Developer mode
→ "Load unpacked".

## Recent changes

**v0.8.0** — Simplified the toolbar badge to show whenever the active tab's site is
enabled, full stop — dropping the "and only if a `<video>` element is present" condition
that v0.6.0–v0.7.3 built an increasingly elaborate tracking system around. Requested
directly (badge should always display on an enabled site, even before any video shows
up), but it also happens to structurally eliminate the entire class of bug v0.7.2/v0.7.3
patched around: with no more per-tab/per-frame video-presence state, there's nothing for
a service-worker restart to lose, and nothing for a `pushState` navigation to leave
stale. Removed `background.js`'s `tabVideoFrames` map, its `chrome.storage.session`
persistence/rehydration (`withHydratedTabVideoFrames`, `persistTabVideoFrames`), and the
`videoPresenceState` message handler; removed `content.js`'s presence-reporting side
(`hasVideoElements`, `reportVideoPresence`, the 150ms report debounce, and the 5s safety
poll) while keeping its speed-enforcement side (`enforceCurrentSpeed`,
`handleMediaEvent`) untouched. `updateBadge(speed, isEnabled)` lost its `hasVideo`
parameter, and the badge's `OFF` text on a non-enabled site was replaced with just
hiding the badge (see `updateBadge`'s comment for the reasoning). `chrome.tabs.onUpdated`
no longer needs to special-case `changeInfo.status === 'loading'` to distinguish a real
navigation from a `pushState` one (that distinction only mattered for deciding whether to
wipe `tabVideoFrames`) — every URL change or completed load just triggers a fresh
recompute now. `tests/mock-chrome.js`'s `chrome.storage.session` mock was removed as
unused; `simulateWorkerRestart()` was kept (see `test-background.js` Test 9, which now
demonstrates the badge is restart-proof by construction rather than by a targeted fix).
If you're looking for the service-worker-restart / `chrome.storage.session` story, it's
now purely historical — read the v0.7.3 entry below for context on the bug this
simplification incidentally erases.

**v0.7.3** — Fixed the remaining cause of the same symptom v0.7.2 tried to fix: badge
shows on the first clip of a YouTube Short / Facebook Reel, then goes blank for good
after scrolling through enough clips. v0.7.2 correctly stopped pushState-driven URL
changes from wiping `tabVideoFrames`, but that Map still lived only in this file's
plain JS memory - and an MV3 service worker is ephemeral, unloaded by Chrome after
~30s with no extension events, which wipes every such variable. The next event that
wakes the worker (e.g. the very same pushState-driven `chrome.tabs.onUpdated` from
scrolling to the next clip) then finds an empty Map, concludes the tab has no video,
and clears the badge - permanently, since `content.js`'s presence reporter only
re-sends a message when its own local view of "is there a video" changes (see
`reportVideoPresence`), and on these feed sites that view never changes once a video
is present. Fixed by persisting `tabVideoFrames` to `chrome.storage.session` (survives
a worker restart, unlike plain JS state; unlike sync/local it's cleared on browser
close, which is the right lifetime for "does this tab currently have a video"), and
rehydrating from it on every worker startup via `withHydratedTabVideoFrames()` before
any read/write touches the Map. See tests 13-14 in `test-background.js`, and
`mock-chrome.js`'s `simulateWorkerRestart()` for how the test harness reproduces this
without a real browser.

**v0.7.2** — Fixed a real regression from v0.6.0's presence-based badge (see "Known
non-obvious browser behavior" §6): on YouTube Shorts / Facebook Reels, the badge
showed on the first clip and then went blank permanently after scrolling. Root cause:
`chrome.tabs.onUpdated` fires with `changeInfo.url` set for `history.pushState()`-based
SPA route changes (which these feeds use on every clip), and the old code treated any
URL change as a real navigation and wiped the tracked video-presence state — which
then never got refilled, since the content script isn't re-injected for a pushState
change and had no reason to re-report (its own view of "is there a video" never
changed). Fixed by only wiping on `changeInfo.status === 'loading'`, the reliable
signal for a genuine new-document navigation.

**v0.6.0** — the four things that changed if you read an older copy of this file or
of the code:

1. **Toolbar badge now reflects video *presence*, not *playback* state.** It's shown
   whenever the active tab has one or more `<video>` elements, whether playing, paused,
   or muted — not just while something is actively mid-playback. See "Known non-obvious
   browser behavior" §5 below; this replaced a play/pause-event-driven tracker that was
   a real source of lag on pages with many autoplaying preview videos (social feeds).
2. **Site control flipped from opt-out to opt-in.** The extension now runs on *no* site
   by default; the user must explicitly add a site (via the popup's "Enable Site" button
   or the options page) before shortcuts/speed apply there. The setting that stores this
   list was renamed `whitelistedSites` → `enabledSites`, and its meaning inverted (see
   "Making changes safely" below) — it's no longer a disable-list, it's an allow-list.
3. **Several performance/correctness fixes** in `background.js` and `content.js` — see
   "Things that look like bugs but aren't" and the badge section below for specifics
   (redundant storage reads, redundant badge recomputes, a dead message broadcast, and
   a crash in `options.js`).
4. **A lightweight logic-level test harness was added** under `tests/` (Node + mocked
   `chrome.*` APIs, no real browser needed). See "No build/lint/test tooling" below —
   this doesn't replace manual Chrome testing, but it catches regressions in the gating
   logic, badge aggregation, and message-passing fast, without opening a browser.

## File map

| File | Role |
|---|---|
| `manifest.json` | MV3 config. Content script runs on `<all_urls>`, `all_frames: true`, `document_idle`. |
| `content.js` | Injected into every page **and every iframe**. Owns: applying speed to videos, keyboard shortcuts, and the on-screen HUD. This is where most bugs and features live. |
| `content.css` | Styles for the `.vsc-hud-badge` on-screen overlay. |
| `background.js` | MV3 service worker. Owns: the toolbar badge (`chrome.action`), debounced settings writes, per-site-enabled badge logic. |
| `popup.html/js/css` | Toolbar popup UI — quick speed controls, step size, min/max range, per-site enable toggle. |
| `options.html/js` | Full options page — enabled-sites domain list. |
| `icons/icon*.png` | Toolbar icons. **The copies in this repo are placeholders** (generated programmatically, not real artwork) — swap in real branded assets before shipping to users. |
| `tests/` | Lightweight Node-based logic tests with mocked `chrome.*` APIs. Not a substitute for manual Chrome testing (see below). |

## Core architecture — read this before touching anything

**Settings source of truth:** `chrome.storage.sync`, shape defined redundantly as
`DEFAULT_SETTINGS` in `background.js` and as the initial `settings` object in
`content.js` / `DEFAULT_SETTINGS` in `popup.js`. These three copies **must be kept in
sync manually** — there's no shared module (no build step to share one). If you add a
setting, add it in all three places. (As of v0.6.0 all three are identical in shape;
double-check this still holds after any change — it had quietly drifted before.)

**Multi-frame model:** `content.js` runs once per frame, including iframes (embedded
players, e.g. a YouTube embed on a blog post). Code in `content.js` should not assume
it's the top frame unless explicitly checking `window.top === window`. As of v0.8.0
`background.js` no longer tracks any per-tab or per-frame state — the badge is derived
fresh from the active tab's URL on every recompute, so subframes don't need to report
anything to it at all (only the top frame's `updateBadge` ping after a settings reload
matters — see the messaging protocol below).

**Messaging protocol** (all via `chrome.runtime.sendMessage` / `onMessage`):
- `content.js → background.js`:
  - `updateSpeed` `{speed}` — sent on every keyboard-shortcut speed
    change. Background debounces the actual storage write (see below) but updates the
    badge immediately.
  - `updateBadge` `{}` — sent (top frame only) after settings reload, telling
    background to recompute the badge from storage + the active tab's URL.
- `background.js → content.js`:
  - `applySpeed` `{speed}` — sent from `popup.js` via background... actually sent
    directly tab-to-tab (see `popup.js`'s `notifyTabsAndBadge`) to apply a
    popup-initiated speed change to the active tab immediately.
  - `reloadSettings` — force a content script to re-pull `chrome.storage.sync`.
- `popup.js` talks to `background.js` (`updateSpeed`) and directly to the active tab's
  content script (`applySpeed`) — both paths exist and both matter; don't remove
  either when refactoring.

**How the toolbar badge is computed:** It depends on two independent,
asynchronously-updated inputs — (1) the current speed + enabled-sites config in
`chrome.storage.sync`, and (2) the active tab's URL/domain. (Before v0.8.0 there was a
third input, whether the tab had any `<video>` element present, tracked in-memory
per-tab/per-frame in `background.js` — removed; see the v0.8.0 changelog entry above.)
`refreshBadgeForActiveTab()` in `background.js` is the single function that reconciles
both — route badge-related changes through it rather than calling
`chrome.action.setBadgeText` directly elsewhere.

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

2. **No `MutationObserver` on purpose — for either speed persistence or badge presence.**
   An earlier version watched the whole document (`childList + subtree`) to catch newly
   inserted `<video>` elements for speed persistence. It was removed because (a) it
   doesn't fire for element *reuse* (see above — the actual bug), and (b) it's expensive
   on mutation-heavy SPAs (YouTube, X/Twitter, Facebook can mutate the DOM dozens of
   times/second), running a `querySelectorAll('video')` on every batch. The delegated
   media-event listeners cover every case a `MutationObserver` would have (any video,
   new or recycled, fires `loadstart`/`loadedmetadata`/`play` as it loads its source);
   videos already present at script-injection time are covered by the
   `applySpeedToAllVideos()` call in `loadSettings()`. The same reasoning applies to the
   video-*presence* tracking that drives the badge (§5 below): it would be tempting to
   reach for a `MutationObserver` to precisely catch `<video>` nodes being added/removed,
   but the existing delegated media-event listeners plus a cheap periodic poll already
   cover it (see §5) without paying for a document-wide observer. If you find a real gap
   neither approach covers, prefer a narrow, targeted fix over introducing a
   full-document observer.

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
   again without re-reading this note. This tradeoff is judged acceptable for
   `currentSpeed` specifically because losing the very last debounced write just means
   the next session starts from a slightly-stale speed - low stakes. Relatedly,
   `content.js`'s `chrome.storage.onChanged` listener applies `changes[key].newValue`
   directly instead of doing a follow-up `chrome.storage.sync.get()` — the payload
   already has what's needed, and this listener fires on every settings write across
   every frame, so the extra round trip wasn't free.

5. **The toolbar badge shows whenever the active tab's site is enabled** — full stop,
   regardless of whether the tab has any `<video>` element, and regardless of whether
   one is playing, paused, or muted. This is the current (v0.8.0) behavior; between
   v0.6.0 and v0.7.3 the badge additionally required the tab to have a `<video>` element
   *present*, which meant tracking per-tab/per-frame presence state in `background.js`
   (`tabVideoFrames`) that content scripts reported into via a `videoPresenceState`
   message — and, after a service-worker-restart bug surfaced (v0.7.3), persisting that
   state to `chrome.storage.session` just so it would survive the worker being unloaded.
   All of that was removed in v0.8.0 rather than further patched: tying the badge to
   "is this site enabled" instead means it's derived fresh from the tab's URL + settings
   on every recompute, with no per-tab state to accumulate, lose track of, or need to
   survive a restart. See the v0.8.0 changelog entry above for the full list of what was
   removed, and the v0.7.2/v0.7.3 entries below for the bug history this simplification
   incidentally erases. `chrome.tabs.onUpdated` firing for `history.pushState()`-driven
   URL changes (e.g. YouTube Shorts / Facebook Reels updating the URL on every clip,
   without a `status` transition) used to require special-casing in `background.js` to
   avoid wiping presence state that would never get refilled — that special-casing is
   gone too, since every URL change or completed load just triggers a plain recompute
   now (see `refreshBadgeForActiveTab()`).


## Making changes safely

- **New setting?** Add it to `DEFAULT_SETTINGS` in `background.js`, the `settings`
  object in `content.js`, and `DEFAULT_SETTINGS` in `popup.js`. Wire up its UI in
  `popup.html`/`options.html` and its handler in `popup.js`/`options.js`.
- **Touching badge logic?** Go through `refreshBadgeForActiveTab()` /
  `updateBadge()` in `background.js`. Don't call `chrome.action.setBadgeText`
  elsewhere.
- **Touching speed-application logic?** `applySpeedToAllVideos()` (bulk/initial
  apply) and `enforceCurrentSpeed()` (event-driven, single video) in `content.js`
  are the two paths — keep both gated on `isCurrentSiteEnabled() && settings.enabled`
  (both must hold: the global switch AND the per-site opt-in).
- **Enabled-sites matching is substring-based**, not exact-domain-match:
  `host.includes(site)`. This is intentional (lets `youtube.com` match
  `m.youtube.com`, etc.) but means an entry like `tube.com` would also match
  `youtube.com` — a known sharp edge, not a bug to silently "fix" by switching to
  exact match without flagging it to the user first. This is the same caveat as
  before v0.6.0, just applied to an allow-list instead of a deny-list — a stray
  overly-broad entry now means the extension runs somewhere the user *didn't* intend
  it to, rather than being disabled somewhere they *did* — worth keeping in mind if
  you touch the matching logic or its UI copy.
- **Test across the actual bug class this extension targets**: infinite-scroll /
  reel-style UIs (YouTube Shorts, Facebook/Instagram Reels, TikTok-style feeds) where
  `<video>` elements are recycled, not just simple `<video>` tags on static pages.
  Manual test loop: load unpacked → open a Shorts/Reels feed → **enable the site**
  (popup → "Enable Site", it's off by default) → set a speed → scroll through several
  videos → speed should persist without re-pressing the shortcut. Separately, verify
  the badge appears on an enabled site immediately (even before any video has loaded),
  is hidden on a non-enabled site, and **stays visible after scrolling through many
  clips**, not just the first one — these feeds update the URL via `history.pushState()`
  on every clip, which used to be a source of badge bugs (see "Known non-obvious browser
  behavior" §5) but no longer matters now that the badge doesn't track video presence.
- **No build tooling, minimal test tooling.** There's still no lint/bundler config.
  There is now a small logic-level test suite in `tests/` (`node tests/run-all.js`,
  or run an individual `tests/test-*.js` file) that loads each script into a Node
  `vm` context with hand-written mocks of the `chrome.*` APIs and a minimal fake DOM,
  and asserts on the gating/badge/messaging logic. It has no real DOM (no jsdom
  dependency, to avoid needing network access to install one) and no real Chrome, so
  it **cannot** catch real-browser issues — rendering, actual `chrome.storage.sync`
  quota behavior, real media-event timing/ordering, or anything the recycled-video fix
  depends on. Treat it as a fast pre-check for logic regressions, not a replacement for
  manual "Load unpacked" testing. Validate plain JS syntax with `node --check <file>.js`
  as before.

## Things that look like bugs but aren't

- `popup.js` and `options.js` each independently read/write
  `chrome.storage.sync` rather than going through `background.js` — intentional, popup
  UI needs synchronous-feeling reads on open and there's no meaningful shared state to
  centralize beyond what storage already provides.
- The reset-speed keyboard shortcut is hardcoded in `content.js` (`Ctrl+0` or
  `Ctrl+Alt+R`) rather than reading the user-configurable `resetShortcut` string from
  settings. `resetShortcut` still exists in the settings shape (all three copies) as a
  placeholder for this pending feature, but **as of v0.6.0 there is no UI for it** —
  the previous `options.html`/`options.js` had a text input for it, except the input
  was commented out in the HTML while `options.js` still called
  `document.getElementById('resetShortcut')` and used the (always-`null`) result
  unguarded. That didn't just log a harmless error: the same broken reference was in
  the Save button's click handler, so clicking "Save Preferences" on the options page
  threw before ever calling `chrome.storage.sync.set()` — **the options page could not
  save anything at all.** The dead HTML/JS was removed rather than finished, since
  wiring up a real custom-shortcut feature (including teaching `content.js`'s
  key-matching to read it back) is a larger, separate feature. If you do implement it,
  remove this note and the `tests/test-options.js` regression test that pins the
  crash-free behavior.
- A `background.js`-only `rememberLastSpeed` setting existed in `DEFAULT_SETTINGS` but
  was never read anywhere (not in `content.js`, not in any UI) and wasn't present in
  the other two settings copies — pure dead weight left over from a feature that was
  never finished. Removed in v0.6.0 rather than wired up, to keep the three settings
  shapes honestly in sync (see "Core architecture" above). If you want "remember last
  speed per site" as a real feature, it needs design (what does it mean given speed is
  currently global, not per-site?) before re-adding the setting.
- `background.js`'s `updateSpeed` handler used to also broadcast a `speedChanged`
  message to the active tab via `chrome.tabs.sendMessage`, separate from the
  `updateSpeed` message it sends to `background.js`. **This was dead code** —
  `content.js`'s `onMessage` listener only ever handled `applySpeed` and
  `reloadSettings`, never `speedChanged`, and `chrome.storage.onChanged` already
  propagates speed changes to every frame once the debounced write lands. It was
  removed in v0.6.0 (along with the unused `isWhitelisted` field on the `updateSpeed`
  message payload, which `background.js` never read). Don't re-add either without a
  concrete reason — if you need tighter cross-tab sync latency than the storage
  debounce provides, that's a real design question, not a one-line revert.
- `chrome.tabs.onUpdated` fires for every tab, not just the active one. `background.js`
  now caches the active tab's ID (`activeTabId`, kept current via `onActivated` /
  `onRemoved`) and skips the badge recompute entirely for updates on background tabs —
  a page auto-refreshing content in a tab you're not looking at used to still cost a
  `tabs.query` + `storage.sync.get` for no visible effect. There's an inherent, brief
  race on service-worker cold start (the initial `activeTabId` query is async, so an
  `onUpdated` event arriving before it resolves could be skipped even for the active
  tab) — this self-heals almost immediately via `content.js`'s own `updateBadge` ping
  on script load (sent independent of `activeTabId`), so it wasn't worth adding
  more state to close completely.
- On extension update (not fresh install), `background.js` deletes the legacy
  `whitelistedSites` storage key if present. Versions before v0.6.0 used it as a
  disable-list (opt-out); the current `enabledSites` is an allow-list (opt-in) — the
  two are inverses, not the same data under a new name, so there's no sensible
  automatic migration (blindly carrying old values forward would silently re-enable
  the extension on every site the user had *not* disabled it on). Don't "helpfully"
  try to convert the old list into the new one.

## Icons

The `icons/*.png` files in this repo are **programmatically generated placeholders**
(a flat lightning-bolt glyph on the same blue gradient used in `popup.css`'s `.logo`),
not real designed artwork. `manifest.json` requires files at these paths to load at
all, so they're included so the extension loads out of the box, but swap in real
branded icons before shipping this to actual users.
