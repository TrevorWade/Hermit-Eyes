import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { AlertCircle, Bell, WifiOff, X } from "lucide-react";
import { CollectionsView } from "./components/collections/CollectionsView";
import { CollectionPickerModal } from "./components/common/CollectionPickerModal";
import { ErrorBoundary } from "./components/common/ErrorBoundary";
import { ToastHost } from "./components/common/ToastHost";
import { HistoryView } from "./components/history/HistoryView";
import { AppBannerHeader } from "./components/layout/AppBannerHeader";
import { DesktopSidebar } from "./components/layout/DesktopSidebar";
import { MobileBottomNav } from "./components/layout/MobileBottomNav";
import { LibraryView } from "./components/library/LibraryView";
import { ClipboardHomeHero } from "./components/player/ClipboardHomeHero";
import { VerticalFeedPlayer } from "./components/player/VerticalFeedPlayer";
import { QuickAddModal } from "./components/quickadd/QuickAddModal";
import { SettingsView } from "./components/settings/SettingsView";
import { PlatformTag } from "./components/ui/primitives";
import {
  extractSupportedVideoUrl,
  normalizeComparableUrl,
  readClipboardTextSafe,
  useLinkIntake,
  watchFromClipboard,
  type IntakeEvent,
  type IntakeSource,
} from "./lib/intake";
import { useAppStore } from "./stores/useAppStore";
import type { CacheProgressEvent, Platform, VideoRecord } from "./types/media";

const SOURCE_LABELS: Record<IntakeSource, string> = {
  android_share_cold: "Android Share",
  android_share_warm: "Android Share",
  deep_link_cold: "Deep Link",
  deep_link_warm: "Deep Link",
  clipboard: "Clipboard",
  manual: "Manual",
};

function App() {
  const activeView = useAppStore((s) => s.activeView);
  const setActiveView = useAppStore((s) => s.setActiveView);
  const health = useAppStore((s) => s.health);
  const settings = useAppStore((s) => s.settings);
  const activeMedia = useAppStore((s) => s.activeMedia);
  const setActiveMedia = useAppStore((s) => s.setActiveMedia);
  const quickAddOpen = useAppStore((s) => s.quickAddOpen);
  const setQuickAddOpen = useAppStore((s) => s.setQuickAddOpen);
  const collectionPickerVideoId = useAppStore(
    (s) => s.collectionPickerVideoId
  );
  const setCollectionPickerVideoId = useAppStore(
    (s) => s.setCollectionPickerVideoId
  );
  const setOfflineOnly = useAppStore((s) => s.setOfflineOnly);
  const refreshLibrary = useAppStore((s) => s.refreshLibrary);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const bootstrapError = useAppStore((s) => s.bootstrapError);
  const resolveAndPlay = useAppStore((s) => s.resolveAndPlay);
  const resolvingUrl = useAppStore((s) => s.resolvingUrl);
  const lastResolveError = useAppStore((s) => s.lastResolveError);
  const clearResolveError = useAppStore((s) => s.clearResolveError);
  const playFirstAvailable = useAppStore((s) => s.playFirstAvailable);
  const playFromQueue = useAppStore((s) => s.playFromQueue);
  const videos = useAppStore((s) => s.videos);
  const watchHistory = useAppStore((s) => s.watchHistory);
  const pushToast = useAppStore((s) => s.pushToast);
  const handleCacheProgressEvent = useAppStore(
    (s) => s.handleCacheProgressEvent
  );

  const [isOnline, setIsOnline] = useState(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [offlineBannerDismissed, setOfflineBannerDismissed] = useState(false);
  const [dismissedBootstrapError, setDismissedBootstrapError] = useState<
    string | null
  >(null);

  const [clipboardOffer, setClipboardOffer] = useState<{
    url: string;
    platform: Platform;
  } | null>(null);
  const [dismissedClipboardUrl, setDismissedClipboardUrl] = useState<
    string | null
  >(null);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      setOfflineBannerDismissed(false);
    };
    const handleOffline = () => {
      setIsOnline(false);
      setOfflineBannerDismissed(false);
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  useEffect(() => {
    window.__hermitHandleBack = () => {
      if (quickAddOpen) {
        setQuickAddOpen(false);
        return true;
      }
      if (collectionPickerVideoId) {
        setCollectionPickerVideoId(null);
        return true;
      }
      if (activeView === "feed" && activeMedia) {
        if (window.__hermitClosePlayerOverlay?.()) {
          return true;
        }
        setActiveMedia(null);
        setActiveView("home");
        return true;
      }
      if (activeView !== "home") {
        setActiveView("home");
        return true;
      }
      return false;
    };
    return () => {
      delete window.__hermitHandleBack;
    };
  }, [
    quickAddOpen,
    collectionPickerVideoId,
    activeView,
    activeMedia,
    setQuickAddOpen,
    setCollectionPickerVideoId,
    setActiveMedia,
    setActiveView,
  ]);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | null = null;

    void listen<CacheProgressEvent>("cache://progress", (event) => {
      if (active) {
        handleCacheProgressEvent(event.payload);
      }
    })
      .then((fn) => {
        if (active) {
          unlisten = fn;
        } else {
          fn();
        }
      })
      .catch(() => {
        // Ignore outside Tauri runtime.
      });

    return () => {
      active = false;
      if (unlisten) unlisten();
    };
  }, [handleCacheProgressEvent]);

  const handleIncomingIntake = useCallback(
    (event: IntakeEvent) => {
      if (event.deduplicated) return;
      void resolveAndPlay(event.targetUrl, SOURCE_LABELS[event.source]);
    },
    [resolveAndPlay]
  );

  const handleQuickAddOpen = useCallback(() => {
    setQuickAddOpen(true);
  }, [setQuickAddOpen]);

  const handleWatchFromClipboard = useCallback(async () => {
    await watchFromClipboard({
      resolvingUrl,
      resolveAndPlay,
      pushToast,
      onFallbackManual: () => setQuickAddOpen(true),
      errorMessage:
        "Could not read clipboard automatically. Paste your link here.",
    });
  }, [resolvingUrl, resolveAndPlay, pushToast, setQuickAddOpen]);

  const handlePlayOffer = useCallback(
    (target: string) => {
      setClipboardOffer(null);
      setDismissedClipboardUrl(target);
      void resolveAndPlay(target, "Clipboard");
    },
    [resolveAndPlay]
  );

  const handleDismissOffer = useCallback(() => {
    setClipboardOffer((current) => {
      if (current) {
        setDismissedClipboardUrl(current.url);
      }
      return null;
    });
  }, []);

  const recentVideos: VideoRecord[] = (() => {
    const seen = new Set<string>();
    const combined: VideoRecord[] = [];
    for (const entry of watchHistory) {
      if (!seen.has(entry.video.id)) {
        seen.add(entry.video.id);
        combined.push(entry.video);
      }
      if (combined.length >= 6) return combined;
    }
    for (const video of videos) {
      if (!seen.has(video.id)) {
        seen.add(video.id);
        combined.push(video);
      }
      if (combined.length >= 6) return combined;
    }
    return combined;
  })();

  const handleOpenRecentVideo = useCallback(
    (videoId: string) => {
      const ids = recentVideos.map((v) => v.id);
      const startIndex = Math.max(0, ids.indexOf(videoId));
      void playFromQueue(ids, startIndex, "Recent Clips");
    },
    [recentVideos, playFromQueue]
  );

  useLinkIntake(handleIncomingIntake, handleQuickAddOpen);

  const isDesktop =
    health != null &&
    health.target_os !== "android" &&
    health.target_os !== "ios";

  const dismissedClipboardUrlRef = useRef(dismissedClipboardUrl);
  dismissedClipboardUrlRef.current = dismissedClipboardUrl;
  const activeMediaRef = useRef(activeMedia);
  activeMediaRef.current = activeMedia;

  useEffect(() => {
    if (!isDesktop || !settings.clipboard_auto_detect) {
      setClipboardOffer(null);
      return;
    }

    let active = true;

    const inspectClipboard = async () => {
      try {
        const text = await readClipboardTextSafe();
        if (!active) return;
        const detected = extractSupportedVideoUrl(text);
        if (!detected) {
          setClipboardOffer(null);
          return;
        }

        const normalizedDetected = normalizeComparableUrl(detected.url);
        const dismissed = dismissedClipboardUrlRef.current;
        const original = activeMediaRef.current?.original_url;
        const canonical = activeMediaRef.current?.canonical_url;

        const matchesDismissed =
          dismissed != null &&
          normalizeComparableUrl(dismissed) === normalizedDetected;
        const matchesActive =
          (original != null &&
            normalizeComparableUrl(original) === normalizedDetected) ||
          (canonical != null &&
            normalizeComparableUrl(canonical) === normalizedDetected);

        if (!matchesDismissed && !matchesActive) {
          setClipboardOffer(detected);
        } else {
          setClipboardOffer(null);
        }
      } catch {
        // Ignore clipboard errors when unfocused.
      }
    };

    void inspectClipboard();

    const onFocus = () => {
      void inspectClipboard();
    };

    window.addEventListener("focus", onFocus);
    return () => {
      active = false;
      window.removeEventListener("focus", onFocus);
    };
  }, [isDesktop, settings.clipboard_auto_detect]);

  // Clear stale clipboard offer when the user opens that same URL via another path.
  useEffect(() => {
    if (!clipboardOffer || !activeMedia) return;
    const normalizedOffer = normalizeComparableUrl(clipboardOffer.url);
    const matchesActive =
      normalizeComparableUrl(activeMedia.original_url) === normalizedOffer ||
      normalizeComparableUrl(activeMedia.canonical_url) === normalizedOffer;
    if (matchesActive) {
      setDismissedClipboardUrl(clipboardOffer.url);
      setClipboardOffer(null);
    }
  }, [activeMedia, clipboardOffer]);

  return (
    <div className="flex min-h-screen w-full overflow-x-hidden bg-black text-slate-100">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-cta-fill focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Skip to main content
      </a>

      <DesktopSidebar />

      <div className="flex min-h-screen min-w-0 flex-1 flex-col bg-black">
        <AppBannerHeader />

        {bootstrapError && dismissedBootstrapError !== bootstrapError && (
          <div
            role="alert"
            className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-100"
          >
            <div className="flex min-w-0 items-center gap-2">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-300" />
              <span className="break-words">{bootstrapError}</span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setDismissedBootstrapError(null);
                  void bootstrap();
                }}
                className="min-h-[44px] rounded-lg border border-rose-400/40 bg-black/50 px-2.5 py-1 text-[11px] font-medium text-rose-100 hover:bg-black/80 md:min-h-0"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={() => setDismissedBootstrapError(bootstrapError)}
                aria-label="Dismiss startup error"
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg p-1 text-rose-200 hover:text-white md:min-h-0 md:min-w-0"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {!isOnline && !offlineBannerDismissed && (
          <div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-100">
            <div className="flex min-w-0 items-center gap-2">
              <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-300" />
              <span className="truncate">
                Offline mode active. Offline-saved videos remain playable.
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setOfflineOnly(true);
                  setActiveView("library");
                  void refreshLibrary();
                }}
                className="min-h-[44px] rounded-lg border border-amber-400/40 bg-black/50 px-2.5 py-1 text-[11px] font-medium text-amber-100 hover:bg-black/80 md:min-h-0"
              >
                Browse Offline Videos
              </button>
              <button
                type="button"
                onClick={() => setOfflineBannerDismissed(true)}
                aria-label="Dismiss offline banner"
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg p-1 text-amber-200 hover:text-white md:min-h-0 md:min-w-0"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {clipboardOffer && activeView !== "home" && (
          <div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.1] bg-surface-1 px-3.5 py-2 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <Bell className="h-3.5 w-3.5 shrink-0 text-neon-blue" />
              <PlatformTag platform={clipboardOffer.platform} />
              <span className="truncate font-mono text-[11px] text-slate-300">
                {clipboardOffer.url}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => handlePlayOffer(clipboardOffer.url)}
                className="min-h-[44px] rounded-lg bg-cta-fill px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-cta-hover md:min-h-0"
              >
                Play Copied Link
              </button>
              <button
                type="button"
                onClick={handleDismissOffer}
                aria-label="Dismiss clipboard offer"
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg p-1 text-slate-400 hover:text-white md:min-h-0 md:min-w-0"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        <main
          id="main-content"
          tabIndex={-1}
          className="safe-px flex min-w-0 flex-1 flex-col"
        >
          <ErrorBoundary
            key={activeView}
            fallbackTitle="Unable to display this view"
          >
            {activeView === "home" && (
              <ClipboardHomeHero
                resolvingUrl={resolvingUrl}
                savedVideoCount={videos.length}
                lastError={lastResolveError}
                onWatchFromClipboard={() => void handleWatchFromClipboard()}
                onOpenQuickAdd={() => setQuickAddOpen(true)}
                onPlaySavedLibrary={() => void playFirstAvailable()}
                onDismissError={clearResolveError}
                onRetryLastError={(raw) => void resolveAndPlay(raw, "Retry")}
                onOpenOfflineLibrary={() => {
                  clearResolveError();
                  setOfflineOnly(true);
                  setActiveView("library");
                  void refreshLibrary();
                }}
                clipboardOffer={clipboardOffer}
                onPlayOffer={handlePlayOffer}
                onDismissOffer={handleDismissOffer}
                recentVideos={recentVideos}
                onOpenVideo={handleOpenRecentVideo}
              />
            )}
            {activeView === "feed" && <VerticalFeedPlayer />}
            {activeView === "library" && <LibraryView />}
            {activeView === "collections" && <CollectionsView />}
            {activeView === "history" && <HistoryView />}
            {activeView === "settings" && <SettingsView />}
          </ErrorBoundary>
        </main>
      </div>

      <MobileBottomNav />
      <QuickAddModal />
      <CollectionPickerModal />
      <ToastHost />
    </div>
  );
}

export default App;
