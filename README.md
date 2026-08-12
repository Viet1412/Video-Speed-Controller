# ⚡ Video Speed Controller Chrome Extension

A Chrome extension to control video playback speed on any website using intuitive keyboard shortcuts (`Ctrl+Up`, `Ctrl+Down`, `Ctrl+0`), customizable speed steps, range limits, domain whitelisting, and real-time icon badge speed displays.

---

## 🚀 How to Install in Google Chrome

1. **Unzip** the downloaded `chrome-video-speed-controller.zip` file.
2. Open Google Chrome and navigate to `chrome://extensions`.
3. Enable **Developer mode** using the toggle switch in the top-right corner.
4. Click the **Load unpacked** button in the top-left.
5. Select the folder containing the extracted files (with `manifest.json`).
6. 🎉 The **⚡ Video Speed Controller** extension is now installed and active!

---

## ⌨️ Keyboard Shortcuts

| Shortcut | Action | Description |
| :--- | :--- | :--- |
| **`Ctrl` + `↑`** | **Speed Up** | Increases video speed by the selected step size (0.25x, 0.5x, 1x). |
| **`Ctrl` + `↓`** | **Speed Down** | Decreases video speed by the selected step size. |
| **`Ctrl` + `0`** | **Reset Speed** | Instantly resets video playback speed back to **1.00x**. |

---

## ✨ Features

- **Step Selection**: Choose between `0.25x`, `0.50x`, or `1.00x` speed step increments.
- **Speed Limits**: Set customizable Min (`0.25x` default) and Max (`5.0x` default) bounds.
- **Icon Badge**: Displays the current playback speed (e.g. `1.5x`, `2x`, `0.5x`) on the extension toolbar icon.
- **Site Whitelisting**: Disable shortcuts and speed overlays on specific domains (e.g. Netflix, Disney+, custom sites).
- **On-Screen HUD**: Elegant semi-transparent popup overlay when changing video speeds.
- **Persistence**: Remembers your preferences across browser restarts via `chrome.storage.sync`.

---

## 📁 Included Files

- `manifest.json`: Manifest V3 configuration.
- `background.js`: Background service worker for badge updates and state sync.
- `content.js`: Content script handling video elements, shortcuts, and HUD toasts.
- `content.css`: On-screen speed overlay styles.
- `popup.html` / `popup.js` / `popup.css`: Popup panel interface.
- `options.html` / `options.js`: Extension options page.
- `icon16.png`, `icon48.png`, `icon128.png`: App icons.
- `AGENTS.md`: Architecture notes and guardrails for AI coding agents (and humans)
  making changes to this project — read it before editing `content.js` or
  `background.js`.

---

## 🔖 Toolbar Badge

The toolbar icon badge (showing e.g. `1.5x` or `OFF`) is only displayed while a
video is actively playing in the current tab, including videos embedded in an
iframe. It's hidden the rest of the time so it doesn't show stale info on tabs
with no video.
