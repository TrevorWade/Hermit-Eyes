import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Bell, X } from "lucide-react";
import { CollectionsView } from "./components/collections/CollectionsView";
import { CollectionPickerModal } from "./components/common/CollectionPickerModal";
import { ToastHost } from "./components/common/ToastHost";
import { HistoryView } from "./components/history/HistoryView";
import { DesktopSidebar } from "./components/layout/DesktopSidebar";
import { MobileBottomNav } from "./components/layout/MobileBottomNav";
import { TopHeader } from "./components/layout/TopHeader";
import { LibraryView } from "./components/library/LibraryView";
import { VerticalFeedPlayer } from "./components/player/VerticalFeedPlayer";
import { QuickAddModal } from "./components/quickadd/QuickAddModal";
import { SettingsView } from "./components/settings/SettingsView";
import {
  extractSupportedVideoUrl,
  readClipboardTextSafe,
  useLinkIntake,
  type IntakeEvent,
  type IntakeSource,
} from "./lib/intake";
import { useAppStore } from "./stores/useAppStore";
import {
  PLATFORM_BADGE_CLASSES,
  PLATFORM_LABELS,
  type CacheProgressEvent,
  type Platform,
} from "./types/media";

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
  const health = useAppStore((s) => s.health);
  const settings = useAppStore((s) => s.settings);
  const activeMedia = useAppStore((s) => s.activeMedia);
  const setQuickAddOpen = useAppStore((s) => s.setQuickAddOpen);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const resolveAndPlay = useAppStore((s) => s.resolveAndPlay);
  const handleCacheProgressEvent = useAppStore(
    (s) => s.handleCacheProgressEvent
  );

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

  useLinkIntake(handleIncomingIntake, handleQuickAddOpen);

  const isDesktop =
    health != null &&
    health.target_os !== "android" &&
    health.target_os !== "ios";

  useEffect(() => {
    if (!isDesktop || !settings.clipboard_auto_detect) {
      setClipboardOffer(null);
      return;
    }

    const inspectClipboard = async () => {
      try {
        const text = await readClipboardTextSafe();
        const detected = extractSupportedVideoUrl(text);
        if (
          detected &&
          detected.url !== dismissedClipboardUrl &&
          detected.url !== activeMedia?.original_url &&
          detected.url !== activeMedia?.canonical_url
        ) {
          setClipboardOffer(detected);
        } else if (!detected) {
          setClipboardOffer(null);
        }
      } catch {
        // Ignore clipboard errors when unfocused.
      }
    };

    const onFocus = () => {
      void inspectClipboard();
    };

    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [
    isDesktop,
    settings.clipboard_auto_detect,
    dismissedClipboardUrl,
    activeMedia?.original_url,
    activeMedia?.canonical_url,
  ]);

  return (
    <div className="flex min-h-screen w-full overflow-x-hidden bg-black text-slate-100">
      <DesktopSidebar />

      <div className="flex min-h-screen min-w-0 flex-1 flex-col bg-black">
        <TopHeader />

        {clipboardOffer && (
          <div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-neon-violet/35 bg-surface-1 px-3.5 py-2.5 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <Bell className="h-4 w-4 shrink-0 text-neon-violet" />
              <span
                className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                  PLATFORM_BADGE_CLASSES[clipboardOffer.platform]
                }`}
              >
                {PLATFORM_LABELS[clipboardOffer.platform]}
              </span>
              <span className="truncate font-mono text-[11px] text-slate-300">
                {clipboardOffer.url}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const target = clipboardOffer.url;
                  setClipboardOffer(null);
                  setDismissedClipboardUrl(target);
                  void resolveAndPlay(target, "Clipboard");
                }}
                className="rounded-lg bg-neon-violet/25 px-2.5 py-1 text-[11px] font-semibold text-purple-100 hover:bg-neon-violet/35"
              >
                Play Detected Link
              </button>
              <button
                type="button"
                onClick={() => {
                  setDismissedClipboardUrl(clipboardOffer.url);
                  setClipboardOffer(null);
                }}
                aria-label="Dismiss clipboard offer"
                className="rounded-lg p-1 text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        <main className="flex min-w-0 flex-1 flex-col">
          {activeView === "feed" && <VerticalFeedPlayer />}
          {activeView === "library" && <LibraryView />}
          {activeView === "collections" && <CollectionsView />}
          {activeView === "history" && <HistoryView />}
          {activeView === "settings" && <SettingsView />}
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
