import { ClipboardPaste, Loader2, Search, Settings } from "lucide-react";
import { readClipboardTextSafe } from "../../lib/intake";
import { useAppStore } from "../../stores/useAppStore";

export function AppBannerHeader() {
  const activeView = useAppStore((s) => s.activeView);
  const setActiveView = useAppStore((s) => s.setActiveView);
  const setActiveMedia = useAppStore((s) => s.setActiveMedia);
  const setQuickAddOpen = useAppStore((s) => s.setQuickAddOpen);
  const resolveAndPlay = useAppStore((s) => s.resolveAndPlay);
  const resolvingUrl = useAppStore((s) => s.resolvingUrl);
  const pushToast = useAppStore((s) => s.pushToast);

  const goHome = () => {
    setQuickAddOpen(false);
    setActiveMedia(null);
    setActiveView("feed");
  };

  const handlePasteAndPlay = async () => {
    if (resolvingUrl) return;
    try {
      const text = await readClipboardTextSafe();
      if (!text.trim()) {
        pushToast("Clipboard is empty. Copy a video link first.", "warning");
        return;
      }
      await resolveAndPlay(text, "Clipboard");
    } catch {
      setQuickAddOpen(true);
    }
  };

  return (
    <header className="safe-pt safe-px sticky top-0 z-30 shrink-0 border-b border-white/[0.08] bg-black/95 backdrop-blur-md">
      <div className="flex h-14 items-center justify-between gap-2 px-3 md:relative md:h-16 md:px-5">
        {/* Left desktop brand label */}
        <div className="hidden min-w-0 items-center gap-2 md:flex">
          <button
            type="button"
            onClick={goHome}
            className="text-xs font-medium tracking-wide text-slate-400 transition hover:text-white"
          >
            HERMIT EYES
          </button>
        </div>

        {/* Clickable Starry-Eye Home Banner across all screens */}
        <button
          type="button"
          onClick={goHome}
          aria-label="Hermit Eyes Home"
          title="Return to Watch Home"
          className="group relative flex items-center justify-start rounded-full py-1 transition active:scale-95 md:absolute md:left-1/2 md:top-1/2 md:-translate-x-1/2 md:-translate-y-1/2 md:px-3"
        >
          <span className="pointer-events-none absolute inset-0 rounded-full bg-neon-blue/10 opacity-75 blur-xl transition group-hover:bg-neon-blue/25" />
          <div className="relative h-9 w-24 overflow-hidden sm:w-28 md:h-11 md:w-36">
            <img
              src="/hermit-eyes-icon.png"
              alt="Hermit Eyes"
              className="h-full w-full scale-[1.5] object-cover object-center transition duration-200 group-hover:scale-[1.6]"
            />
          </div>
        </button>

        {/* Right Compact Utilities */}
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveView("library")}
            aria-label="Search library"
            title="Search Library"
            className={`flex h-9 w-9 items-center justify-center rounded-xl border transition ${
              activeView === "library"
                ? "border-neon-blue/50 bg-neon-blue/10 text-neon-blue"
                : "border-white/[0.08] bg-surface-1 text-slate-300 hover:border-white/20 hover:text-white"
            }`}
          >
            <Search className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => void handlePasteAndPlay()}
            disabled={resolvingUrl}
            aria-label="Watch copied link"
            title="Watch copied link"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.08] bg-surface-1 text-neon-blue transition hover:border-neon-blue/45 hover:bg-neon-blue/10 disabled:opacity-50"
          >
            {resolvingUrl ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ClipboardPaste className="h-4 w-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveView("settings")}
            aria-label="Settings"
            title="Settings"
            className={`flex h-9 w-9 items-center justify-center rounded-xl border transition md:hidden ${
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
