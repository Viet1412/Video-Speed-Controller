# ⚡ Video Speed Controller Chrome Extension

A Chrome extension to control video playback speed on any website using intuitive keyboard shortcuts (`Ctrl+Up`, `Ctrl+Down`, `Ctrl+0`), customizable speed steps, range limits, opt-in per-site enabling, and a real-time icon badge speed display.

**The extension is off by default on every site.** Enable it for a site with one click before its shortcuts do anything there — see "Site Enabling" below.

---

## 🚀 How to Install in Google Chrome

1. **Unzip** the downloaded `VideoSpeed.zip` file.
2. Open Google Chrome and navigate to `chrome://extensions`.
3. Enable **Developer mode** using the toggle switch in the top-right corner.
4. Click the **Load unpacked** button in the top-left.
5. Select the folder containing the extracted files (with `manifest.json`).
6. 🎉 The **⚡ Video Speed Controller** extension is now installed — click the toolbar icon and hit **Enable Site** on any site you want it active on.

---

## 🔓 Site Enabling (opt-in)

The extension does nothing on a site until you turn it on there — no keyboard
shortcuts, no speed changes, no HUD. To enable it:

- Click the toolbar icon, then **Enable Site** in the popup, or
- Add the domain on the **Options** page (list of enabled domains, one per line).

A domain entry also matches its subdomains (e.g. `youtube.com` matches
`m.youtube.com`), since matching is substring-based — see the note in `AGENTS.md`
if you're adding domains programmatically.

There's a separate global on/off switch at the top of the popup. Turning that off
disables the extension everywhere, even on sites you've enabled — think of it as a
master kill switch, and the per-site list as which sites it applies to when the
master switch is on.

---

## ⌨️ Keyboard Shortcuts

*(Active only on sites you've enabled — see above.)*

| Shortcut | Action | Description |
| :--- | :--- | :--- |
| **`Ctrl` + `↑`** | **Speed Up** | Increases video speed by the selected step size (0.25x, 0.5x, 1x). |
| **`Ctrl` + `↓`** | **Speed Down** | Decreases video speed by the selected step size. |
| **`Ctrl` + `0`** | **Reset Speed** | Instantly resets video playback speed back to **1.00x**. |

---

## ✨ Features

- **Step Selection**: Choose between `0.25x`, `0.50x`, or `1.00x` speed step increments.
- **Speed Limits**: Set customizable Min (`0.25x` default) and Max (`5.0x` default) bounds.
- **Icon Badge**: Displays the current playback speed (e.g. `1.5x`, `2x`, `0.5x`) on the extension toolbar icon whenever the active tab's site is enabled — no need for a video to be present or playing yet. Hidden entirely on sites you haven't enabled.
- **Opt-In Site Enabling**: Off by default everywhere; enable it per-site with one click (popup or options page).
- **On-Screen HUD**: Elegant semi-transparent popup overlay when changing video speeds.
- **Persistence**: Remembers your preferences across browser restarts via `chrome.storage.sync`.
- **Recycled-player friendly**: Keeps your chosen speed applied on scroll-feed sites (YouTube Shorts, Reels-style feeds) that reuse the same `<video>` element for each clip, instead of resetting to 1x on every new clip.

---

## 📁 Included Files

- `manifest.json`: Manifest V3 configuration.
- `background.js`: Background service worker for badge updates and state sync.
- `content.js`: Content script handling video elements, shortcuts, and HUD toasts.
- `content.css`: On-screen speed overlay styles.
- `popup.html` / `popup.js` / `popup.css`: Popup panel interface.
- `options.html` / `options.js`: Extension options page (enabled-sites list).
- `icons/icon16.png`, `icons/icon48.png`, `icons/icon128.png`: Toolbar icons.
  **These are placeholders** generated for this build, not final designed artwork —
  swap in your own before publishing.
- `AGENTS.md`: Architecture notes and guardrails for AI coding agents (and humans)
  making changes to this project — read it before editing `content.js` or
  `background.js`.
- `tests/`: A small Node-based logic test suite (mocked `chrome.*` APIs, no browser
  required) — see "Development" below.

---

## 🔖 Toolbar Badge

The toolbar icon badge is shown whenever the active tab's site is enabled — it
doesn't matter whether a `<video>` element is present yet. It reads:
- **the current speed** (e.g. `1.5x`) on a site you've enabled,
- **nothing** on a site you haven't enabled.

---

## 🛠 Development

No build step — it's plain JS/HTML/CSS loaded directly by Chrome. After editing,
reload the extension from `chrome://extensions` (the refresh icon on the extension's
card) to pick up changes.

There's a lightweight logic-level test suite under `tests/` that exercises the
gating rules, badge aggregation, and messaging without needing a real browser:

```bash
node tests/run-all.js
```

This is a fast sanity check, not a substitute for manually loading the extension and
testing in Chrome — see `AGENTS.md` for what it does and doesn't cover, and for the
non-obvious browser behavior this extension works around (recycled video elements
resetting playback speed, MV3 service worker lifecycle, etc.) before making changes.

---

## 📝 Changelog

**v0.8.0**
- The toolbar badge now shows whenever the active tab's site is enabled, full stop —
  it no longer waits for a `<video>` element to appear on the page first, and no
  longer shows a separate `OFF` state (a non-enabled site just shows no badge).

**v0.6.1**
- Fixed the toolbar badge disappearing after scrolling past the first clip on
  YouTube Shorts / Facebook Reels (it would show once, then never reappear). Caused
  by treating the site's per-clip URL updates as a full page navigation and
  discarding tracked video state that nothing then refilled.

**v0.6.0**
- Toolbar badge now shows whenever the active tab has a video element (playing or
  not), replacing the old playing-only tracker that could feel laggy on pages with
  many autoplaying preview videos.
- Site control changed from opt-out ("whitelist to disable") to opt-in ("enable per
  site") — the extension now does nothing on any site until you turn it on there.
- Fixed a bug where the Options page's Save button silently failed to save anything.
- Various internal performance fixes: fewer redundant `chrome.storage.sync` reads,
  fewer redundant badge recomputes, removed a dead message broadcast.
