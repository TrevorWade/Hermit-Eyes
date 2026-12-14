<div align="center">

<img src="docs/media/hero-banner.png" alt="Hermit Eyes hero banner" width="100%" />

<br /><br />

[![CI](https://github.com/TrevorWade/Hermit-Eyes/actions/workflows/ci.yml/badge.svg)](https://github.com/TrevorWade/Hermit-Eyes/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/TrevorWade/Hermit-Eyes?style=flat-square&color=2F91EB)](https://github.com/TrevorWade/Hermit-Eyes/releases/latest)
![Platforms](https://img.shields.io/badge/Platforms-Windows%20%26%20Android-2F91EB?style=flat-square)
![Tauri](https://img.shields.io/badge/Tauri-v2-24C8D8?style=flat-square&logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-2021-orange?style=flat-square&logo=rust&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)
![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-v4-38BDF8?style=flat-square&logo=tailwindcss&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-94A3B8?style=flat-square)

**Hermit Eyes** is a cross-platform short-form video hub and native link player for **Windows Desktop** and **Android**.
Copy, paste, deep-link, or share links from TikTok, Instagram, YouTube Shorts, and Facebook Reels to watch and organize them inside one OLED workspace without switching between four separate social apps.

[Download](#download) · [Features](#core-features) · [Supported Platforms](#supported-platforms--url-formats) · [Architecture](#architecture) · [Build from Source](#getting-started--building-from-source) · [Shortcuts](#controls--deep-links)

</div>

---

## Download

Grab prebuilt installers directly from the **[Latest GitHub Release](https://github.com/TrevorWade/Hermit-Eyes/releases/latest)**:

- **Android:** Download `Hermit-Eyes-v0.1.0-android-universal.apk`, tap to open, and allow **"Install unknown apps"** for your browser if prompted.
- **Windows:** Download and run `Hermit-Eyes-v0.1.0-windows-x64-setup.exe` (or `Hermit-Eyes-v0.1.0-windows-x64.msi`).

---

## Visual Showcase

<div align="center">
  <img src="docs/media/showcase.png" alt="Hermit Eyes running on Windows Desktop and Android" width="100%" />
</div>

<details>
<summary>Full-resolution individual screenshots (Windows Desktop and Android)</summary>

| Windows Desktop (Release) | Android (Release APK) |
| :---: | :---: |
| <img src="docs/media/desktop-home.png" alt="Hermit Eyes Windows Desktop Clipboard Home" width="560" /> | <img src="docs/media/android-home.png" alt="Hermit Eyes Android Clipboard Home" width="230" /> |

</details>

---

## Core Features

### Native Rust Link Resolver & HTTP 206 Range Proxy
- Resolves share copy text, mobile short links, and canonical links natively inside `src-tauri` using `reqwest` (`rustls-tls`, cookies, gzip/brotli/deflate) without WebView CORS restrictions.
- Serves direct media streams through a custom `hermitstream` URI protocol handler (`src-tauri/src/proxy.rs`) with HTTP `206 Partial Content` byte-range scrubbing, `Content-Range` / `Accept-Ranges` headers, and upstream `Referer` / `User-Agent` / `Cookie` forwarding.
- Automatically attempts a 1-time stream re-resolve when upstream links return `403` / `410` expiry signals, and cleanly toggles into official embed fallback players when direct extraction is unavailable.

### Clipboard-First Flow & OS Link Intake
- **Clipboard Home Launch:** Opens directly on **Watch from Your Clipboard** so copied video links start playing in one click or tap. Standalone clipboard clips play cleanly without auto-advancing into prior history, while videos launched from **Library** play as a swipeable feed.
- **Android Share Sheet (`ACTION_SEND`):** Custom Tauri v2 mobile plugin (`tauri-plugin-share-receiver`) handles both cold-start and warm-start `Intent.ACTION_SEND` text shares from TikTok, Instagram, YouTube, and Facebook.
- **Windows Global Hotkey & Deep Links:** `Ctrl+Shift+H` focuses the window and opens Quick-Add (`tauri-plugin-global-shortcut` + `tauri-plugin-single-instance`), alongside cross-platform `hermiteyes://play?url=...` deep-link handling.

### Local-First SQLite Library, FTS5 Search & Offline Cache
- Persists saved clips, watch counts, resume timestamps, personal notes, custom **Collections**, and deduplicated **Watch History** in local SQLite (`rusqlite` bundled with WAL mode, foreign keys, and schema migrations).
- Instant full-text prefix search via SQLite **FTS5** (`videos_fts` virtual table synchronized by insert/update/delete triggers across title, creator name, handle, notes, and platform).
- Caches thumbnails locally and supports opt-in offline `.mp4` downloads via atomic `.part` writes with live `cache://progress` events and configurable storage cap + LRU eviction.

### Vertical Player & OLED Design
- Built on a `#000000` OLED canvas paired with `#2F91EB` starry-eye highlights, clickable top banner home navigation, collapsible desktop sidebar, and single-hand reachable Android bottom navigation (`Collections`, `History`, `+`, `Library`, `Feed`).
- Playback speed control (`0.5x`, `1x`, `1.25x`, `1.5x`, `2x`), mute persistence, loop vs auto-advance toggle, screen wake lock during active playback, and automatic pause + progress save when backgrounded.

---

## Supported Platforms & URL Formats

| Platform | Accepted Domains & Short Links | Direct Extraction Target | Embed Fallback |
| :--- | :--- | :--- | :--- |
| **TikTok** | `tiktok.com`, `tiktok.com/t/...`, `vm.tiktok.com`, `vt.tiktok.com`, `t.tiktok.com` | Rehydration JSON `playAddr` / `PlayAddr` + oEmbed metadata | `tiktok.com/player/v1/{id}` |
| **Instagram** | `instagram.com` (`/reel/`, `/reels/`, `/p/`, `/share/reel/`), `instagr.am`, `ddinstagram.com` | `/embed/captioned/` HTML & `data-sjs` JSON (`video_url`, captions, author) | Official Instagram embed |
| **YouTube Shorts** | `youtube.com/shorts/{id}`, `youtube.com/watch?v={id}`, `youtu.be/{id}`, `youtube-nocookie.com` | InnerTube `/youtubei/v1/player` progressive stream + oEmbed | `youtube-nocookie.com/embed/{id}` |
| **Facebook Reels** | `facebook.com` (`/reel/`, `/share/r/`, `/share/v/`), `fb.watch`, `fb.com` | `browser_native_hd_url` / `browser_native_sd_url` + OpenGraph tags | `facebook.com/plugins/video.php` |

---

## Architecture

```mermaid
flowchart LR
    Intake["Link Intake: Clipboard / Quick-Add / Android Share / hermiteyes Deep Link"] --> Store["Frontend Coordinator: React 19 + Zustand"]
    Store -->|IPC invoke| Resolver["Rust Resolver: reqwest + rustls + 4 Platform Extractors"]
    Resolver -->|Direct MP4 Stream| Proxy["hermitstream Protocol: HTTP 206 Byte-Range Proxy"]
    Resolver -->|No Direct Stream| Embed["Official Embed Fallback: Platform Iframe Player"]
    Resolver -->|Metadata + Thumb| Db["SQLite WAL + FTS5 Search + Watch History + Collections"]
    Db -->|Opt-In Download| Cache["Offline LRU Cache: Atomic .mp4 Storage"]
    Cache --> Proxy
    Proxy --> Player["Vertical Player: Feed Mode + Shortcuts + Wake Lock"]
    Embed --> Player
```

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **App Framework** | [Tauri v2](https://v2.tauri.app/), custom Kotlin/Rust mobile plugin (`tauri-plugin-share-receiver`) |
| **Rust Core** | `reqwest` (`0.12`, `rustls-tls`), `rusqlite` (`0.32`, bundled + FTS5), `tokio`, `scraper`, `regex`, `url`, `sha2`, `chrono`, `uuid`, `thiserror`, `tracing` |
| **Desktop & Mobile Plugins** | `tauri-plugin-deep-link`, `tauri-plugin-clipboard-manager`, `tauri-plugin-single-instance`, `tauri-plugin-global-shortcut` |
| **Frontend UI** | React `19`, TypeScript `5.8`, Vite `6`, Tailwind CSS `v4` (`@tailwindcss/vite`), Zustand `5`, `lucide-react` |

---

## Getting Started & Building from Source

### Prerequisites
- **Node.js** `20+` (`npm`)
- **Rust** stable toolchain via `rustup`
- **Windows:** WebView2 Runtime (preinstalled on Windows 10/11); GNU (`x86_64-pc-windows-gnu` MinGW-w64) or MSVC toolchain
- **Android (optional):** Android Studio SDK (`ANDROID_HOME`), NDK `27.x` (`NDK_HOME`), JDK (`JAVA_HOME`), and Rust Android targets (`aarch64-linux-android`, `armv7-linux-androideabi`, `i686-linux-android`, `x86_64-linux-android`)

### 1. Install Dependencies & Run Desktop Dev
```bash
git clone https://github.com/TrevorWade/Hermit-Eyes.git
cd Hermit-Eyes
npm install
npx tauri dev
```

### 2. Build Windows Release Installers
```bash
npx tauri build
```
Outputs are written under `src-tauri/target/release/bundle/` (NSIS `.exe` and `.msi`).

> [!NOTE]
> On Windows with the `x86_64-pc-windows-gnu` toolchain, if your local checkout path contains spaces (such as `Hermit Eyes`), GNU `windres` may fail when expanding unquoted `OUT_DIR` paths unless you create a gitignored root `.cargo/config.toml` pointing `[build] target-dir` to the 8.3 short path (for example `c:/apps/HERMIT~1/src-tauri/target`).

### 3. Build Android APK
```bash
npx tauri android init
npx tauri android build --apk --debug
```
For a release APK:
```bash
npx tauri android build --apk
```
Release builds produce an unsigned universal APK under `src-tauri/gen/android/app/build/outputs/apk/universal/release/` for signing with your keystore via `zipalign` and `apksigner`.

### 4. Run Tests & Lints
```bash
npx tsc --noEmit
npm run build
cd src-tauri
cargo test
cargo clippy --all-targets -- -D warnings
```

---

## Controls & Deep Links

### Desktop Keyboard Shortcuts
| Shortcut | Scope | Action |
| :--- | :--- | :--- |
| `Ctrl+Shift+H` | Global (Windows) | Focus Hermit Eyes and open Quick-Add |
| `Space` | Feed Player | Toggle play / pause |
| `J` / `ArrowDown` | Feed Player | Next clip in feed |
| `K` / `ArrowUp` | Feed Player | Previous clip in feed |
| `ArrowLeft` / `ArrowRight` | Feed Player | Seek backward / forward 5 seconds |
| `M` | Feed Player | Mute / unmute audio |

### Deep Link Scheme
Launch playback from external launchers, scripts, or browsers:
```text
hermiteyes://play?url=https%3A%2F%2Fwww.youtube.com%2Fshorts%2FdQw4w9WgXcQ
```

---

## Project Structure

```text
Hermit-Eyes/
├── .github/                  # CI workflow, issue templates, and PR template
├── assets/                   # Master 1024x1024 Hermit Eyes icon asset
├── docs/media/               # README hero banner, device showcase, and app screenshots
├── src/                      # React 19 + TypeScript + Tailwind v4 frontend
│   ├── components/           # Layout banner, Feed player, Library, Collections, History, Settings, Quick-Add
│   ├── lib/                  # Tauri IPC wrappers, link intake coordinator, formatting, wake lock
│   ├── stores/               # Zustand application state and error classification
│   └── types/                # Shared media, library, cache, and settings TypeScript contracts
└── src-tauri/                # Rust backend and Android/Windows native wiring
    ├── capabilities/         # Tauri v2 window and plugin permissions
    ├── icons/                # Cross-platform app icons and Android adaptive icons
    ├── plugins/
    │   └── tauri-plugin-share-receiver/  # Android ACTION_SEND Kotlin + Rust plugin
    └── src/
        ├── cache/            # Thumbnail download cache + atomic LRU offline .mp4 cache
        ├── db/               # SQLite WAL migrations, FTS5 triggers, collections, history
        ├── resolver/         # URL extraction + TikTok, Instagram, YouTube, Facebook extractors
        ├── desktop.rs        # Global shortcut and deep-link desktop setup
        ├── lib.rs            # Tauri command handlers and app initialization
        ├── models.rs         # Shared Rust/IPC structs and ResolverError variants
        └── proxy.rs          # Custom hermitstream URI protocol handler (HTTP 206 byte ranges)
```

---

## Privacy & Local-First Design
- **No account or backend server:** All link resolution runs directly on your device from Rust.
- **No telemetry:** Your library, watch history, notes, and offline cached videos remain exclusively on local disk in SQLite and your app data directory.

---

## License

Licensed under the [MIT License](LICENSE).
