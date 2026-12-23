<div align="center">

<img src="icons/icon128.png" alt="ClipView Icon" width="88" />

# ClipView

**Web Video Cropper & Multi-Tab Unified PiP (Picture-in-Picture) Viewer**

![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)
![Vanilla JS](https://img.shields.io/badge/JavaScript-Vanilla%20ES2020+-F7DF1E?logo=javascript&logoColor=black)
![Local Only](https://img.shields.io/badge/Privacy-100%25%20Local-10B981)
![Version](https://img.shields.io/badge/Version-1.0.0-6366F1)

[한국어](README.md) · **English** · [Privacy Policy](PRIVACY.md)

</div>

---

## Overview

**ClipView** is a Chrome Extension (Manifest V3) that lets you crop any region of a web video or livestream (YouTube, Chzzk, Twitch, etc.) to fill the player in place, or combine **multiple cropped regions across different tabs** into a single always-on-top **Picture-in-Picture (PiP)** window.

- Built with vanilla JavaScript and native browser APIs (`Document Picture-in-Picture`, local-only `WebRTC`) — no build step, no external servers.
- All settings, crop coordinates, and presets stay strictly in local browser storage.

## Key Features

- **Shortcut-Based Video Picker** (default: `Alt+Shift+C`)
  - Accurately detects `<video>` elements even behind transparent player overlays or inside Shadow DOMs
  - Customize shortcuts directly in extension settings
- **In-Place Cropped Playback (Default Mode)**
  - Expands the cropped region right inside the original player bounds while preserving native player controls (YouTube, Chzzk, Twitch)
  - Automatically handles zero-height wrapper containers and stacking context isolation
  - Supports `Contain` / `Cover`, multi-crop focus switching, region editing, and per-site presets from the popup
- **Multi-Crop Drag Editor**
  - Drag to create crop regions and fine-tune with 8-direction resize handles
  - Crop multiple regions from the same video simultaneously
  - Configure label, aspect ratio (`Free / 16:9 / 9:16 / 4:3 / 1:1`), and shape (`Rect / Rounded / Circle`) per region
  - Draggable toolbar with live pixel dimensions and thumbnail preview
- **Multi-Tab PiP Layout Studio**
  - Collect cropped regions from multiple tabs into one workspace and arrange them by true relative pixel scale (position, size, border radius, z-index)
  - Built-in auto-layout presets: `Horizontal` · `Vertical` · `Grid` · `Main + Sub`
  - Snap-to-grid, canvas aspect presets (`16:9 / 9:16 / 4:3 / 1:1 / 21:9 / Custom`), and background color customization
  - Includes an interactive multi-tab demo preview without needing live videos
- **Unified Multi-Tab PiP Viewer**
  - Streams live video across tabs via local-only `WebRTC` (`iceServers: []`) into a single always-on-top `Document Picture-in-Picture` window
  - Supports inline drag/resize editing and per-tab mute controls inside the PiP window
  - Automatically falls back to canvas `captureStream` Video PiP when `Document PiP` is unavailable or inside iframes
- **Site & Multi-Tab Presets**
  - Save and auto-load crop regions and PiP layouts per URL (using the `v` query parameter on YouTube)

## Installation (Developer Mode)

1. Clone this repository or download and extract the ZIP archive:
   ```bash
   git clone https://github.com/sonic240612/ClipView.git
   ```
2. Open `chrome://extensions` in Chrome.
3. Toggle **Developer mode** on in the top-right corner.
4. Click **Load unpacked** and select the cloned `ClipView` folder.

## Usage

1. On any video page (YouTube, Chzzk, Twitch, etc.), press **`Alt+Shift+C`** or click **Start Video Picker & Crop** in the extension popup.
2. Click the highlighted video, then drag to draw one or more crop boxes.
3. Click **Apply** (in-place zoom) or **Open PiP** in the editor toolbar.
4. Repeat across multiple tabs, then open **Extension Popup → Settings · PiP Layout Studio** to arrange all cropped feeds and click **Open Unified PiP**.

## Default Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Alt+Shift+C` | Start video picker & crop mode |
| `Alt+Shift+P` | Toggle PiP window |
| `Alt+Shift+R` | Reset crop and restore original player |

> Customize in-page shortcuts via **Extension Popup → Settings · PiP Layout Studio → Shortcuts & General**. For browser-wide global shortcuts, visit `chrome://extensions/shortcuts`.

## Architecture

The codebase follows a strict acyclic layered architecture (`Layer 0 → Layer 4`), separating data, pure domain logic, shared infrastructure, content script components, and extension pages.

```mermaid
flowchart TD
  L0["Layer 0: shared/constants.js<br/>(Defaults, constants, message types, typedefs)"]
  L1["Layer 1: Pure Domain<br/>utils.js · geometry.js · layout-engine.js"]
  L2["Layer 2: Shared Infra<br/>canvas-compositor.js · pip-window-shell.js"]
  L3["Layer 3: Content Script<br/>picker · crop-math · crop-editor · renderer<br/>rtc-sender · pip-manager · content"]
  L4["Layer 4: Extension Pages & Worker<br/>background.js · popup/ · options/"]

  L1 --> L0
  L2 --> L1
  L3 --> L2
  L4 --> L2
  L4 --> L1
```

### Directory Structure

```text
ClipView/
├── manifest.json                 # Chrome MV3 manifest
├── background.js                 # Service worker (on-demand injection, serialized storage, WebRTC relay)
├── README.md                     # Korean documentation (primary)
├── README.en.md                  # English documentation
├── PRIVACY.md                    # Privacy policy (KO/EN)
├── shared/
│   ├── constants.js              # Layer 0: Constants, defaults, magic numbers, message types, JSDoc types
│   ├── utils.js                  # Layer 1: Shared utilities (shortcuts, escaping, stream capture, etc.)
│   ├── geometry.js               # Layer 1: Aspect-fit math, shape clipping, snapping, 8-way resize
│   ├── layout-engine.js          # Layer 1: Auto-layout, layout sync, immutable session helpers
│   ├── canvas-compositor.js      # Layer 2: Single/multi-crop 2D canvas compositor & thumbnail capture
│   └── pip-window-shell.js       # Layer 2: Shared Document PiP window shell (HUD, edit overlay)
├── content/
│   ├── content.css               # Picker, editor, and control pill styles
│   ├── picker.js                 # Shadow DOM-aware video discovery & selection overlay
│   ├── crop-math.js              # Pure crop editor coordinate & toolbar placement math
│   ├── crop-editor.js            # Interactive drag & multi-crop editor UI
│   ├── renderer.js               # In-place canvas renderer & optional control pill
│   ├── rtc-sender.js             # Local WebRTC stream sender (with canvas fallback)
│   ├── pip-manager.js            # Single-tab PiP manager (Document PiP / Video PiP fallback)
│   └── content.js                # Content script controller / orchestrator
├── popup/
│   ├── popup.html / popup.css / popup.js
└── options/
    ├── options.html / options.css
    ├── demo-data.js              # Preview demo data for the studio
    ├── studio-store.js           # Isolated state/storage store & stale tab pruning
    ├── unified-pip.js            # Multi-tab unified PiP & WebRTC receiver
    ├── studio-view.js            # Studio sidebar & stage drag/resize UI
    ├── settings-view.js          # Shortcuts & general settings tab UI
    ├── presets-view.js           # Saved site presets tab UI
    └── options.js                # Options page entrypoint coordinator
```

## Permissions & Privacy

- **`<all_urls>` content script**: Enables shortcut-triggered `<video>` detection and cropping without opening the popup first. No browsing history or user input is collected or transmitted.
- **`activeTab` / `scripting`**: Used only as fallback injection for tabs opened prior to installation or extension reload.
- **`storage`**: Stores preferences, temporary active crop sessions (`tabSessions`), and saved presets locally.
- **Local-only WebRTC**: `RTCPeerConnection` runs with `iceServers: []` strictly between local browser tabs for unified multi-tab PiP streaming.

See [PRIVACY.md](PRIVACY.md) for full details.

## Requirements

- Google Chrome or a Chromium-based browser (`Document Picture-in-Picture` API recommended)
- No npm packages or build step required.
