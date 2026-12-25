import { ClipboardPaste, Loader2, Search, Settings } from "lucide-react";
import { watchFromClipboard } from "../../lib/intake";
import { useAppStore } from "../../stores/useAppStore";

export function AppBannerHeader() {
  const activeView = useAppStore((s) => s.activeView);
  const setActiveView = useAppStore((s) => s.setActiveView);
  const setQuickAddOpen = useAppStore((s) => s.setQuickAddOpen);
  const requestLibrarySearchFocus = useAppStore(
    (s) => s.requestLibrarySearchFocus
  );
  const resolveAndPlay = useAppStore((s) => s.resolveAndPlay);
  const resolvingUrl = useAppStore((s) => s.resolvingUrl);
  const pushToast = useAppStore((s) => s.pushToast);

  const goHome = () => {
    setQuickAddOpen(false);
    setActiveView("home");
  };

  const handleSearch = () => {
    setActiveView("library");
    requestLibrarySearchFocus();
  };

  const handlePasteAndPlay = async () => {
    await watchFromClipboard({
      resolvingUrl,
      resolveAndPlay,
      pushToast,
      onFallbackManual: () => setQuickAddOpen(true),
      emptyMessage: "Clipboard is empty. Copy a video link first.",
    });
  };

  return (
    <header className="safe-pt safe-px sticky top-0 z-30 shrink-0 border-b border-white/[0.08] bg-black/95 backdrop-blur-md">
      <div className="flex h-14 items-center justify-between gap-2 px-3 md:relative md:h-16 md:justify-end md:px-5">
        {/* Clickable transparent starry-eye mark across all screens */}
        <button
          type="button"
          onClick={goHome}
          aria-label="Hermit Eyes Home"
          title="Return to Watch Home"
          className="group relative flex min-h-[44px] items-center justify-start rounded-full px-1 py-1 transition active:scale-95 md:absolute md:left-1/2 md:top-1/2 md:-translate-x-1/2 md:-translate-y-1/2 md:px-3"
        >
          <img
            src="/hermit-eyes-mark.svg"
            alt="Hermit Eyes"
            className="h-9 w-auto transition duration-200 group-hover:scale-105 md:h-11"
          />
        </button>

        {/* Right Compact Utilities */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={handleSearch}
            aria-label="Search library"
            title="Search Library"
            className={`flex h-11 w-11 items-center justify-center rounded-xl border transition md:h-9 md:w-9 ${
              activeView === "library"
                ? "border-neon-blue/50 bg-neon-blue/10 text-neon-blue"
                : "border-white/[0.08] bg-surface-1 text-slate-300 hover:border-white/20 hover:text-white"
            }`}
          >
            <Search className="h-4 w-4" />
          </button>

          {activeView !== "home" && (
            <button
              type="button"
              onClick={() => void handlePasteAndPlay()}
              disabled={resolvingUrl}
              aria-label="Watch copied link"
              title="Watch copied link"
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/[0.08] bg-surface-1 text-neon-blue transition hover:border-neon-blue/45 hover:bg-neon-blue/10 disabled:opacity-50 md:h-9 md:w-9"
            >
              {resolvingUrl ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ClipboardPaste className="h-4 w-4" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => setActiveView("settings")}
            aria-label="Settings"
            title="Settings"
            className={`flex h-11 w-11 items-center justify-center rounded-xl border transition md:hidden ${
              activeView === "settings"
                ? "border-neon-blue/50 bg-neon-blue/10 text-neon-blue"
                : "border-white/[0.08] bg-surface-1 text-slate-300 hover:border-white/20"
            }`}
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
