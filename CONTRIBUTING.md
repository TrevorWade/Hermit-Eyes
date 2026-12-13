# Contributing to Hermit Eyes

Thanks for helping improve Hermit Eyes! Whether you are fixing an upstream platform extractor, polishing the OLED player UI, or tightening native desktop and Android support, this guide keeps changes straightforward to review and test.

## Development Prerequisites
- Node.js `20+` and `npm`
- Rust stable toolchain with `clippy` (`rustup component add clippy`)
- Platform tooling for Tauri v2 (`WebView2` on Windows; Android SDK + NDK `27.x` if touching `src-tauri/gen/android/` or Kotlin plugin code)

## Local Setup & Verification

Run all checks locally before opening a pull request:

```bash
npm ci
npx tsc --noEmit
npm run build

cd src-tauri
cargo test
cargo clippy --all-targets -- -D warnings
```

If you are on Windows using the `x86_64-pc-windows-gnu` toolchain in a folder path that contains spaces, create a local gitignored `.cargo/config.toml` at the repository root pointing `[build] target-dir` to your 8.3 short path so GNU `windres` builds cleanly.

## Working on Platform Extractors

Each supported platform lives in an isolated module implementing `PlatformExtractor` (`src-tauri/src/resolver/mod.rs`):
- `src-tauri/src/resolver/tiktok.rs`
- `src-tauri/src/resolver/instagram.rs`
- `src-tauri/src/resolver/youtube.rs`
- `src-tauri/src/resolver/facebook.rs`
- `src-tauri/src/resolver/url_utils.rs`

When updating or adding extraction logic:
1. Keep shared HTTP redirect, OpenGraph, and error-classification helpers in `url_utils.rs` rather than duplicating logic across extractors.
2. Preserve a reliable official embed fallback URL so playback never breaks when a platform gates direct `.mp4` streams.
3. Add deterministic offline fixture unit tests inside the module's `#[cfg(test)] mod tests` block using captured HTML or JSON snapshots (do not require live internet access in default `cargo test` runs).
4. Add or update URL detection cases in `url_utils::tests` whenever new domains or short-link prefixes are added.

## Pull Request Guidelines
- Keep PRs focused on a single bug fix, extractor update, or feature.
- Describe how you tested changes on Windows Desktop and/or Android.
- Confirm `tsc`, `vite build`, `cargo test`, and `cargo clippy --all-targets -- -D warnings` all pass without new warnings.
- Avoid committing local screenshots, build artifacts, or user-specific paths in configuration files.
