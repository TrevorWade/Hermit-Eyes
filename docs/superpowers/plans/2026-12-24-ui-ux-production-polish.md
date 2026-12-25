# Hermit Eyes UI/UX, Accessibility & Visual Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Resolve every WCAG 2.1 AA contrast/accessibility blocker, mobile touch-target/ergonomics issue, Stitch design-critique finding, and cross-platform polish gap so Hermit Eyes looks and behaves like production-ready Windows and Android software.

**Architecture:** Execute sequentially *after* `docs/superpowers/plans/2026-12-24-under-the-hood-hardening.md`. Start from global accessible design tokens and primitives (`index.css`, `primitives.tsx`), add reusable modal focus management and live-region toasts (`useModalFocus.ts`, `ToastHost.tsx`), redesign navigation and Watch Home using a crisp transparent SVG starry-eye mark (`public/hermit-eyes-mark.svg`), upgrade mobile/desktop player ergonomics, polish Library/Collections/History/Settings views, and verify everything visually via Stitch canvas re-capture.

**Tech Stack:** React 19, TypeScript 5.8, Tailwind CSS v4, `lucide-react`, Vitest + Testing Library, Stitch Canvas (`projects/1227282610527693344`).

**Spec:** [production_audit_report.md](file:///C:/Users/trevo/.gemini/antigravity/brain/fc624d9e-77e4-4de9-b3cb-8cb0ee6d4b9e/production_audit_report.md) and Stitch Critique Canvas `https://stitch.google.com/projects/1227282610527693344` (pinned comments on nodes `node_6415191834436588068`, `node_14776331706063743322`, `node_3312928079064516241`). Prerequisite: Plan 1 (`2026-12-24-under-the-hood-hardening.md`) completed.

## Global Constraints

- **WCAG 2.1 AA Contrast:** Normal text (< 18.67px bold / 24px regular) must meet **≥ 4.5:1**; UI icons/active text on `#000000`/`#09090d`/`#111118` keep `#2F91EB` (**5.70–6.37:1**), while primary filled buttons use **`--color-cta-fill: #1a6bbf`** (**5.39:1** with `#FFFFFF`) and hover **`#1f78d4`** (**4.59:1**). Readable secondary metadata uses `text-slate-400` (**7.15–7.98:1**), never `text-slate-500` (**3.95–4.41:1**).
- **Mobile Touch Targets:** Every interactive control on Android/narrow viewports (`< 768px`) must have at least **`44×44px`** hit area (`min-h-[44px] min-w-[44px]`, preferring `48px` on primary nav/actions); desktop may stay denser via `md:` overrides.
- **Safe Areas:** Fixed overlays (`ToastHost`, `MobileBottomNav`) and scrollable view bottoms must incorporate `env(safe-area-inset-bottom, 0px)`.
- **Design Consistency:** Standardize modals to `rounded-2xl` + `#1A6BBF` / `#2F91EB` tokens (remove purple modal drift in `CollectionPickerModal` and pink warning/error icons in `ToastHost`).
- **Windows shell rule:** Run `npx.cmd` (not `npx.ps1`) in PowerShell 5.1.
- **Every task ends green** (`npm run lint`, `npx.cmd tsc --noEmit`, `npm run test`) with its own commit.

## Review Focus

- **Keyboard-only `Tab` escaping open modals or failing to return focus on close:** both `QuickAddModal` and `CollectionPickerModal` must trap `Tab`/`Shift+Tab`, close on `Escape`, and restore focus to the opener—pinned in Task 2 tests.
- **Android center `+` button and active `Watch Home` vs `Feed` nav confusion:** tapping `+` on mobile must open `QuickAddModal` (`aria-label="Add video link"`), and `Feed` must not appear active (`aria-current="page"`) while viewing Watch Home—pinned in Task 3 tests.
- **Broken leading slash wrap on narrow mobile viewports (`/ YouTube Shorts / Facebook Reels`):** platform list must use a 2×2 badge grid on mobile with zero literal slash characters—pinned in Task 3 tests.
- **Instagram embed flashing bright `bg-white` or hanging silently offline:** embed fallback must use dark `bg-surface-2` with loading/timeout state and an "Open Original" link—pinned in Task 4 tests.
- **Desktop-only settings (`Clipboard Auto-Detect`, `Global Hotkey`) appearing broken on Android:** must be hidden/gated on `!isDesktop` with a concise Android Share Sheet hint—pinned in Task 5 tests.

---

### Task 1: Accessible OLED Design Tokens, `:focus-visible`, Reduced Motion & Primitive Hardening

**Files:**
- Modify: `src/index.css`
- Modify: `src/components/ui/primitives.tsx`
- Modify: `src/components/history/HistoryView.tsx` (remove invisible `focus-visible:outline-none` override)
- Modify: `src/components/library/VideoCard.tsx` (remove `focus-visible:outline-none` override)
- Test: `src/components/ui/__tests__/primitives.test.tsx`

**Interfaces:**
- Produces CSS tokens in `src/index.css`:
  - `--color-cta-fill: #1a6bbf;`
  - `--color-cta-hover: #1f78d4;`
  - Global `:focus-visible { outline: 2px solid #2f91eb; outline-offset: 2px; }`
  - Global `@media (prefers-reduced-motion: reduce)` rule disabling non-essential animations/transitions.
- Produces updated props in `src/components/ui/primitives.tsx`:
  - `SegmentedControl` adds optional `ariaLabel?: string`, renders `role="group"` + `aria-label` + `aria-pressed={active}`.
  - `ConfirmActionButton` adds optional `ariaLabel?: string`, auto-resets armed state after `4000ms`, cancels on `onBlur` (when focus leaves) and `Escape`.

- [ ] **Step 1: Write failing tests in `src/components/ui/__tests__/primitives.test.tsx`**

- Primary `Button` uses `bg-cta-fill` (not `bg-neon-blue`).
- `SegmentedControl` exposes `role="group"`, `aria-label`, and `aria-pressed="true"` on the active option.
- `ConfirmActionButton` with `compact` has an accessible name via `aria-label`, enters armed state on first click, cancels on `Escape`, cancels on `blur`, and auto-resets after `4000ms` (using fake timers).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx.cmd vitest run src/components/ui/__tests__/primitives.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement token, focus-visible, reduced-motion, and primitive updates**

- In `src/index.css`: add `--color-cta-fill: #1a6bbf;` and `--color-cta-hover: #1f78d4;` under `@theme`; add global `:focus-visible` outline and `@media (prefers-reduced-motion: reduce)`.
- In `src/components/ui/primitives.tsx`: switch primary `Button` fill to `bg-cta-fill hover:bg-cta-hover` and lift secondary button/input border to `border-white/15`–`border-white/20`. Update `SegmentedControl` and `ConfirmActionButton` as specified above.
- Remove `focus-visible:outline-none` from `HistoryView.tsx` and `VideoCard.tsx` so the crisp global `#2f91eb` focus ring renders clearly.

- [ ] **Step 4: Run tests, lint, and typecheck**

Run: `npx.cmd vitest run src/components/ui/__tests__/primitives.test.tsx; npm run lint; npx.cmd tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/index.css src/components/ui/primitives.tsx src/components/history/HistoryView.tsx src/components/library/VideoCard.tsx src/components/ui/__tests__/primitives.test.tsx
git commit -m "fix(a11y): add AA CTA tokens, global focus-visible, reduced-motion, and hardened primitives"
```

---

### Task 2: Modal Focus Traps, Dialog ARIA, Landmarks & Live `ToastHost`

**Files:**
- Create: `src/hooks/useModalFocus.ts`
- Modify: `src/components/quickadd/QuickAddModal.tsx`
- Modify: `src/components/common/CollectionPickerModal.tsx`
- Modify: `src/components/common/ToastHost.tsx`
- Modify: `src/App.tsx`
- Modify: `src/components/settings/SettingsView.tsx` (replace inner `<header>` with `<div>`)
- Modify: `src/components/player/VerticalFeedPlayer.tsx` (ensure `<h1>` exists during active playback)
- Test: `src/hooks/__tests__/useModalFocus.test.tsx`
- Test: `src/components/common/__tests__/ToastHost.test.tsx`
- Modify: `src/components/common/__tests__/CollectionPickerModal.test.tsx`

**Interfaces:**
- Produces (`src/hooks/useModalFocus.ts`):
  - `export function useModalFocus(open: boolean, containerRef: RefObject<HTMLElement | null>, onClose: () => void, initialFocusRef?: RefObject<HTMLElement | null>): void`

- [ ] **Step 1: Write failing tests**

- `useModalFocus.test.tsx`: focuses `initialFocusRef` (or first focusable element) on open, wraps `Tab` from last -> first and `Shift+Tab` from first -> last, calls `onClose` on `Escape`, and restores focus to the trigger element on close.
- `ToastHost.test.tsx`: container has `aria-live="polite"`; `error`/`warning` toasts render `role="alert"` with `text-rose-300`/`text-amber-300` (not `text-neon-pink`); `info`/`success` toasts render `role="status"`; container includes `safe-area-inset-bottom` offset; dismiss button has `min-h-[44px] min-w-[44px]` on mobile.
- `CollectionPickerModal.test.tsx`: exposes `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, `aria-label="Close collection picker"`, `aria-label="New collection name"`, `role="checkbox"` + `aria-checked` on collection rows, closes on `Escape`, auto-selects a newly created collection, and uses `rounded-2xl` + `bg-cta-fill` (no `neon-violet` / `rounded-3xl`).

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx.cmd vitest run src/hooks/__tests__/useModalFocus.test.tsx src/components/common/__tests__/ToastHost.test.tsx src/components/common/__tests__/CollectionPickerModal.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement `useModalFocus` and update modals, `ToastHost`, and landmarks**

- Wire `useModalFocus` into `QuickAddModal.tsx` and `CollectionPickerModal.tsx`. Update `CollectionPickerModal` to `rounded-2xl`, `bg-cta-fill`/`hover:bg-cta-hover`, `#2F91EB` accent, auto-select newly created collection (Plan 1's `createCollection` should return `Promise<Collection | null>`—or match by name/id after creation if needed; keep consistent with Plan 1).
- Upgrade `ToastHost.tsx` with `aria-live="polite"`, `role="alert"` vs `role="status"`, matching amber/rose icons, `bottom-[calc(5rem+env(safe-area-inset-bottom,0px))] md:bottom-5` (and top offset below header during active mobile playback when `activeMedia && activeView === "feed"`), and larger mobile dismiss hit target.
- In `App.tsx`: add keyboard skip link (`<a href="#main-content" className="sr-only focus:not-sr-only ...">Skip to main content</a>`), `id="main-content"` on `<main>`, and `aria-label` on landmarks (`DesktopSidebar` `<aside aria-label="Sidebar">` & `<nav aria-label="Primary navigation">`, `MobileBottomNav` `<nav aria-label="Bottom navigation">`, `PlayerDrawer` `<aside aria-label="Video details and queue">`).
- In `SettingsView.tsx`: replace nested `<header>` inside `<main>` with `<div>`.
- In `VerticalFeedPlayer.tsx`: render `sr-only` (or promoted visible title) `<h1>` when `activeMedia` is playing so every view maintains proper heading hierarchy.
- Promote readable `text-slate-500` hints in `QuickAddModal.tsx` and `App.tsx` to `text-slate-400`.

- [ ] **Step 4: Run tests, lint, and typecheck**

Run: `npx.cmd vitest run; npm run lint; npx.cmd tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/hooks/ src/components/quickadd/QuickAddModal.tsx src/components/common/CollectionPickerModal.tsx src/components/common/ToastHost.tsx src/components/settings/SettingsView.tsx src/components/player/VerticalFeedPlayer.tsx src/App.tsx
git commit -m "fix(a11y): add modal focus traps, dialog ARIA, landmarks, and live ToastHost"
```

---

### Task 3: Navigation Mental Model, Clean Brand Assets & Watch Home Redesign

**Files:**
- Create: `public/hermit-eyes-mark.svg` (transparent-background horizontal starry-eye mark — zero black matte rectangle!)
- Modify: `src/stores/useAppStore.ts` (update `AppView` to include `"home"`, default `activeView: "home"`, plus `librarySearchFocusToken` counter for header Search focus)
- Modify: `src/components/layout/AppBannerHeader.tsx`
- Modify: `src/components/layout/DesktopSidebar.tsx`
- Modify: `src/components/layout/MobileBottomNav.tsx`
- Modify: `src/components/player/ClipboardHomeHero.tsx`
- Modify: `src/App.tsx` (render `<ClipboardHomeHero />` on `"home"` or empty `"feed"`, update `__hermitHandleBack` fallback to `"home"`)
- Modify: `src/components/library/LibraryView.tsx` (focus search input when `librarySearchFocusToken` increments)
- Test: `src/components/layout/__tests__/MobileBottomNav.test.tsx`
- Test: `src/components/player/__tests__/ClipboardHomeHero.test.tsx`

**Interfaces:**
- Produces (`src/stores/useAppStore.ts`):
  - `export type AppView = "home" | "feed" | "library" | "collections" | "history" | "settings";`
  - `librarySearchFocusToken: number`, `requestLibrarySearchFocus: () => void`

- [ ] **Step 1: Write failing tests**

- `MobileBottomNav.test.tsx`:
  - Center blue `+` button has `aria-label="Add video link"`, `h-11 w-12` (≥44px height), and opens `QuickAddModal` (`quickAddOpen === true`) instead of clearing `activeMedia`.
  - Bottom-nav labels use `text-[11px]` (≥11px floor) and the active tab sets `aria-current="page"`.
  - When `activeView === "home"`, `Feed` does NOT have `aria-current="page"`.
- `ClipboardHomeHero.test.tsx`:
  - Renders supported platforms in a `grid-cols-2` layout on mobile with **zero** literal `/` slash separators.
  - Does **not** render the duplicate `hermit-eyes-icon.png` inside the card.
  - Shows a live detected clipboard preview pill (platform tag + truncated URL) when a supported URL is passed/detected.
  - Shows a **"Continue Watching / Recent Clips"** shelf on desktop/mobile when saved videos exist, rather than burying `Play Saved Library (N)` inside a tiny card.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx.cmd vitest run src/components/layout/__tests__/MobileBottomNav.test.tsx src/components/player/__tests__/ClipboardHomeHero.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement brand SVG, navigation alignment, and Watch Home redesign**

- Create `public/hermit-eyes-mark.svg`: crisp symmetric glowing starry-blue (`#2F91EB` + soft white/sky core radial glow) dual-eye vector mark on a transparent viewBox (`viewBox="0 0 180 64"`) with generous margin so it blends seamlessly into `#000000` with zero rectangular seam.
- `AppBannerHeader.tsx`: render `/hermit-eyes-mark.svg` cleanly (no `scale-[1.5] overflow-hidden` cropping box); drop redundant desktop `HERMIT EYES` text label; make mobile icon buttons `h-11 w-11 md:h-9 md:w-9`; hide the header clipboard paste button when on empty Watch Home (`activeView === "home" || (activeView === "feed" && !activeMedia)`); wire Search button to navigate to `"library"` + call `requestLibrarySearchFocus()`.
- `DesktopSidebar.tsx`: add explicit `aria-label` + `aria-expanded={!collapsed}` on collapse toggle; add `aria-label` on `+ Add Link` and nav buttons; add `aria-current="page"` on active view (highlighting `Watch Home` when `activeView === "home"`, not `Feed`); use `bg-cta-fill hover:bg-cta-hover` on `+ Add Link`; make Offline Cache card clickable (opens Settings) and label hotkey clearly (`Quick Add: Ctrl+Shift+H`); bump `text-slate-500` to `text-slate-400`.
- `MobileBottomNav.tsx`: wire center `+` button to `setQuickAddOpen(true)` (`aria-label="Add video link"`, `bg-cta-fill`); bump nav labels to `text-[11px]`; set `aria-current="page"`; ensure `min-h-[48px]` tap area per tab.
- `ClipboardHomeHero.tsx`: remove duplicate starry-eye card icon; replace slash-delimited inline list with clean 2×2 mobile badge grid (`grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:justify-center`); add live clipboard-detected preview pill; promote primary CTA to `bg-cta-fill hover:bg-cta-hover`; render a responsive **"Recent Clips / Continue Watching"** horizontal/grid shelf when `videos.length > 0`, or a concise 3-step **"How it works"** strip (Copy -> Paste/Share -> Watch Offline) on true first-run to eliminate the empty desktop OLED void.
- `App.tsx`: render `<ClipboardHomeHero />` for `activeView === "home"`; update `window.__hermitHandleBack` so pressing Back from non-home views returns to `"home"`.

- [ ] **Step 4: Run tests, lint, and typecheck**

Run: `npx.cmd vitest run; npm run lint; npx.cmd tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add public/hermit-eyes-mark.svg src/stores/useAppStore.ts src/App.tsx src/components/layout/ src/components/player/ClipboardHomeHero.tsx src/components/library/LibraryView.tsx
git commit -m "feat(ui): fix nav mental model, transparent SVG brand mark, and Watch Home redesign"
```

---

### Task 4: Mobile & Desktop Video Player Ergonomics, Buffering & Embed Fallback

**Files:**
- Modify: `src/components/player/DirectVideoStage.tsx`
- Modify: `src/components/player/EmbedFallbackPlayer.tsx`
- Modify: `src/components/player/PlayerControls.tsx`
- Modify: `src/components/player/PlayerDrawer.tsx`
- Modify: `src/components/player/PlayerActionBar.tsx`
- Modify: `src/components/player/VerticalFeedPlayer.tsx`
- Modify: `src/components/player/OfflineProgressButton.tsx`
- Test: `src/components/player/__tests__/PlayerControls.test.tsx`
- Test: `src/components/player/__tests__/EmbedFallbackPlayer.test.tsx`

- [ ] **Step 1: Write failing tests**

- `PlayerControls.test.tsx`:
  - Seek range input has `min-h-[44px]` hit area (`h-11`).
  - Mobile player icon buttons have `h-11 w-11 md:h-8 md:w-8` (≥44px on mobile).
  - Overflow menu renders `role="menu"` with `role="menuitem"` children and restores focus to the trigger button on `Escape`.
  - Caption text uses `text-sm` (≥14px).
  - `captionsUnavailable` renders an inline touch-visible message (not relying solely on `title`).
- `EmbedFallbackPlayer.test.tsx`:
  - Uses `bg-surface-2` (NOT `bg-white`) for Instagram embed container.
  - Shows loading state until iframe `onLoad` fires, and after timeout shows fallback message + safe "Open Original" link.
  - Applies `sandbox` attribute on `<iframe>`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx.cmd vitest run src/components/player/__tests__/PlayerControls.test.tsx src/components/player/__tests__/EmbedFallbackPlayer.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement player ergonomics, buffering, embed hardening, and drawer polish**

- `DirectVideoStage.tsx`: wire `onWaiting`, `onStalled`, `onPlaying`, `onCanPlay` to show a crisp translucent buffering spinner; apply `touch-action: pan-x` / clean vertical-swipe handling inside the stage so swiping clips never fights Android scroll or pull-to-refresh.
- `EmbedFallbackPlayer.tsx`: switch Instagram container from `bg-white` to `bg-surface-2`, add dark loading overlay cleared by `onLoad`, 8s timeout fallback with safe `Open Original` link, and minimal platform-appropriate `sandbox` flags (keep scripts/same-origin/presentation/popups required by official embeds—document exact tokens for live device QA).
- `PlayerControls.tsx`: enlarge mobile hit targets (`h-11 w-11 md:h-8 md:w-8`), expand seek bar hit target to `h-11` keeping the visual track thin (`h-[3px]`), add `role="menu"`/`role="menuitem"` + `Escape` focus return on overflow menu, bump caption size to `text-sm`, surface caption-unavailable message on touch.
- `PlayerActionBar.tsx`: enlarge Prev/Next mobile hit targets to `h-11 w-11 md:h-8 md:w-8`, add `aria-expanded` on drawer toggle, enlarge compact `OfflineProgressButton` mobile hit height to `min-h-[44px] md:min-h-0`.
- `PlayerDrawer.tsx`: add explicit `<label>`/`aria-label="Personal notes"` on textarea, `aria-expanded` on collapsible sections, replace `"FTS5"` jargon with plain `"searchable library"`, update shortcut legend to include `C` (captions) and `↑/↓` (prev/next), promote `text-slate-500` to `text-slate-400`.
- `VerticalFeedPlayer.tsx`: adjust mobile bottom padding to `pb-[calc(6rem+env(safe-area-inset-bottom,0px))] md:pb-8`.

- [ ] **Step 4: Run tests, lint, and typecheck**

Run: `npx.cmd vitest run; npm run lint; npx.cmd tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/player/
git commit -m "feat(player): improve mobile touch targets, swipe handling, buffering, and embed fallback"
```

---

### Task 5: Library, Collections, History & Settings Polish, Touch Targets & Safe Areas

**Files:**
- Modify: `src/components/library/LibraryView.tsx`
- Modify: `src/components/library/VideoCard.tsx`
- Modify: `src/components/collections/CollectionsView.tsx`
- Modify: `src/components/history/HistoryView.tsx`
- Modify: `src/components/settings/SettingsView.tsx`
- Modify: `src/components/settings/SettingsSection.tsx`
- Test: `src/components/settings/__tests__/SettingsView.test.tsx`
- Test: `src/components/library/__tests__/LibraryView.test.tsx`
- Test: `src/components/collections/__tests__/CollectionsView.test.tsx`

- [ ] **Step 1: Write failing tests**

- `SettingsView.test.tsx`: when `health.target_os === "android"`, `"Clipboard Auto-Detect"` and `"Global Hotkey"` controls are NOT rendered and an Android Share Sheet status card renders instead; when `target_os === "windows"`, both controls render cleanly.
- `LibraryView.test.tsx`: when `offlineOnly === true` and `videos.length === 0`, renders `"No videos saved offline yet"`; when `hasMoreVideos === true`, renders `"Load More"` button that calls `loadMoreVideos`.
- `CollectionsView.test.tsx`: edit color swatches expose `role="radiogroup"`, `role="radio"`, `aria-checked`; `Play Feed` button shows a loading spinner while loading that collection.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx.cmd vitest run src/components/settings/__tests__/SettingsView.test.tsx src/components/library/__tests__/LibraryView.test.tsx src/components/collections/__tests__/CollectionsView.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement polish across all 4 views**

- Promote remaining `text-slate-500` readable metadata to `text-slate-400` and `placeholder-slate-600` to `placeholder-slate-400/80`.
- Apply `pb-[calc(6rem+env(safe-area-inset-bottom,0px))] md:pb-8` on `LibraryView`, `CollectionsView`, `HistoryView`, `SettingsView`.
- Lift mobile hit areas to ≥44×44px (keeping desktop compact via `md:`): filter chips/sort select in `LibraryView`, card action icons in `VideoCard`, color swatch wrappers (transparent hit padding around visual `h-5 w-5` dot) and card action icons in `CollectionsView`, dismiss buttons in `App.tsx`.
- `VideoCard.tsx`: fix misleading 100% progress bar when `watch_count > 0 && last_position_secs === 0` (render subtle watched badge or 0% unless duration completed).
- `SettingsView.tsx`: match heading scale `text-base sm:text-lg`; gate desktop-only `Clipboard Auto-Detect` and `Global Hotkey` behind `isDesktop` and show Android Share Sheet instructions on Android.
- `LibraryView.tsx`: tailored `offlineOnly` empty state and `"Load More"` pagination button wired to `hasMoreVideos`/`loadMoreVideos`.
- `CollectionsView.tsx`: `role="radiogroup"`/`role="radio"`/`aria-checked` on edit color swatches; spinner inside `Play Feed` while `loadingFeedId === col.id`.

- [ ] **Step 4: Run tests, lint, and typecheck**

Run: `npx.cmd vitest run; npm run lint; npx.cmd tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/library/ src/components/collections/ src/components/history/ src/components/settings/ src/App.tsx
git commit -m "fix(ui): polish Library, Collections, History, Settings touch targets, states, and mobile gating"
```

---

### Task 6: Final Full-Stack Verification & Stitch Design System Refresh

**Files:**
- None in repo required (unless updating `README.md` / `docs/media/` screenshots on user approval).
- Updates Stitch Canvas `projects/1227282610527693344` (`DESIGN.md` + updated desktop capture + resolves verified comment threads).

- [ ] **Step 1: Run full automated verification suite**

Run:
```powershell
npm run lint; $l=$LASTEXITCODE
npx.cmd tsc --noEmit; $t=$LASTEXITCODE
npm run test; $v=$LASTEXITCODE
npm run build; $b=$LASTEXITCODE
Push-Location src-tauri; cargo test; $ct=$LASTEXITCODE; cargo clippy --all-targets -- -D warnings; $cc=$LASTEXITCODE; Pop-Location
Write-Output "lint=$l tsc=$t test=$v build=$b cargo_test=$ct clippy=$cc"
```
Expected: all `0`.

- [ ] **Step 2: Capture updated Watch Home HTML and update Stitch Canvas**

- Capture `http://localhost:1420/` (with Vite started & killed cleanly in `try/finally`) to scratch dir (`home-v2.html`).
- Update `DESIGN.md` on Stitch project `1227282610527693344` with the new AA CTA tokens (`#1a6bbf` / `#1f78d4`), `slate-400` metadata, `rounded-2xl` modal standard, `>= 44px` mobile touch targets, `prefers-reduced-motion`, and transparent SVG logo mark.
- Save `screens/home-v2.html` on the project, place on canvas next to `screens/home.html`, and reply to / resolve the 4 pinned critique threads on `1227282610527693344` describing each fix.
- Verify `git status --short` shows no stray temp files or `.stitch/` artifacts.

- [ ] **Step 3: Report verification summary**

Summarize all passing checks, link the updated Stitch Canvas inline via `project_preview`, and remind the user to verify R8/TalkBack/Android gestures/embed sandbox tokens on a physical Android device + Windows WebView2 build before tagging the release.
