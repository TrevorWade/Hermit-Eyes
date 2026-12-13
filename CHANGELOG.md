# Changelog

All notable changes to **Hermit Eyes** are documented in this file.

## [0.1.0] - 2026-12-13

### Added
- **Cross-Platform App Foundation (Phase 0):** Initialized Tauri v2 + React 19 + TypeScript + Tailwind CSS v4 project targeting Windows Desktop and Android, complete with custom Hermit Eyes icon set and Android adaptive icons.
- **Native Rust Link Resolver & Stream Proxy (Phase 1):** Built isolated extractors for TikTok (short links + rehydration JSON + `player/v1` fallback), Instagram (`/reel/`, `/p/`, `/embed/captioned/`), YouTube Shorts (InnerTube player + `youtube-nocookie` fallback), and Facebook Reels (`fb.watch` + native HD/SD streams + `plugins/video.php` fallback), backed by the `hermitstream` HTTP `206 Partial Content` byte-range proxy.
- **OS Share Intake & Deep Links (Phase 2):** Built custom Kotlin/Rust `tauri-plugin-share-receiver` for Android cold-start and warm-start `ACTION_SEND` intents, added `hermiteyes://` deep-link handling with `tauri-plugin-single-instance` on desktop, and wired Windows clipboard intake + global `Ctrl+Shift+H` Quick-Add hotkey.
- **SQLite FTS5 Persistence & Offline LRU Cache (Phase 3):** Implemented SQLite WAL storage with versioned migrations, `videos_fts` FTS5 prefix search triggers, custom Collections, Watch History, cached thumbnails, and atomic opt-in offline `.mp4` downloads with configurable storage caps and LRU eviction.
- **OLED Modular UI & `#2F91EB` Theme (Phase 4):** Implemented the `#000000` OLED interface with `#2F91EB` starry-eye branding, clickable header home banner, **Watch from Your Clipboard** launch screen, vertical feed player with speed/scrub/shortcuts/embed toggle, Library, Collections, History, and Settings views.
- **Hardening, Polish & Release Packaging (Phase 5):**
  - Unified terminology on **Collections** across desktop sidebar, mobile bottom navigation, and Collections view.
  - Added clean Instagram caption username spacing and hid blank/zero video duration badges across cards, drawers, and history rows.
  - Deduplicated consecutive and short-window (within 30 minutes) watch history replays.
  - Hardened Android back-button stack navigation, `HermitAndroid.setKeepScreenOn` wake lock, `visibilitychange` background pause + progress saving, duplicate URL library focusing, structured offline/error cards, Android `network_security_config.xml`, and R8 ProGuard keep rules.
  - Verified Windows release binaries (`.exe`, `.msi`, NSIS setup) and signed/tested universal Android release APK.
