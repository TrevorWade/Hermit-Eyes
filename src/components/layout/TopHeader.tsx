import { useEffect, useState } from "react";
import {
  ClipboardPaste,
  Database,
  Loader2,
  Plus,
  Search,
  Settings,
  X,
} from "lucide-react";
import { readClipboardTextSafe } from "../../lib/intake";
import { useAppStore } from "../../stores/useAppStore";

export function TopHeader() {
  const health = useAppStore((s) => s.health);
  const activeView = useAppStore((s) => s.activeView);
  const setActiveView = useAppStore((s) => s.setActiveView);
  const searchQuery = useAppStore((s) => s.searchQuery);
  const setSearchQuery = useAppStore((s) => s.setSearchQuery);
  const refreshLibrary = useAppStore((s) => s.refreshLibrary);
  const setQuickAddOpen = useAppStore((s) => s.setQuickAddOpen);
  const resolveAndPlay = useAppStore((s) => s.resolveAndPlay);
  const resolvingUrl = useAppStore((s) => s.resolvingUrl);
  const pushToast = useAppStore((s) => s.pushToast);

  const [localSearch, setLocalSearch] = useState(searchQuery);

  useEffect(() => {
    setLocalSearch(searchQuery);
  }, [searchQuery]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (localSearch !== useAppStore.getState().searchQuery) {
        setSearchQuery(localSearch);
        void refreshLibrary();
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [localSearch, setSearchQuery, refreshLibrary]);

  const handlePasteAndPlay = async () => {
    try {
      const text = await readClipboardTextSafe();
      if (!text.trim()) {
        pushToast("Clipboard is empty.", "warning");
        return;
      }
      await resolveAndPlay(text, "Clipboard");
    } catch {
      setQuickAddOpen(true);
    }
  };

  return (
    <header className="safe-pt sticky top-0 z-30 shrink-0 border-b border-white/[0.08] bg-black/85 backdrop-blur-xl">
      {/* Desktop Top Bar */}
      <div className="hidden h-16 items-center justify-between gap-3 px-5 md:flex">
        <div className="relative flex max-w-md flex-1 items-center">
          <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-slate-500" />
          <input
            type="search"
            value={localSearch}
            onChange={(e) => {
              setLocalSearch(e.target.value);
              if (activeView !== "library" && e.target.value.trim()) {
                setActiveView("library");
              }
            }}
            placeholder="Instant FTS5 search by title, creator, handle, notes..."
            className="w-full rounded-xl border border-white/[0.08] bg-surface-1 py-2 pl-10 pr-8 text-xs text-white placeholder-slate-500 outline-none transition focus:border-neon-blue/60 focus:shadow-[0_0_0_2px_rgba(56,189,248,0.16)]"
          />
          {localSearch && (
            <button
              type="button"
              onClick={() => {
                setLocalSearch("");
                setSearchQuery("");
                void refreshLibrary();
              }}
              aria-label="Clear search"
              className="absolute right-2.5 rounded p-0.5 text-slate-400 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {health && (
            <span
              className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium lg:inline-flex ${
                health.fts5_enabled
                  ? "border-neon-blue/30 bg-neon-blue/10 text-sky-200"
                  : "border-amber-500/30 bg-amber-500/10 text-amber-200"
              }`}
            >
              <Database className="h-3 w-3" />
              {health.fts5_enabled ? "FTS5 Ready" : "SQLite Basic"}
            </span>
          )}

          <button
            type="button"
            onClick={() => void handlePasteAndPlay()}
            disabled={resolvingUrl}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-surface-2 px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-neon-blue/40 hover:text-white disabled:opacity-50"
          >
            {resolvingUrl ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-neon-blue" />
            ) : (
              <ClipboardPaste className="h-3.5 w-3.5 text-neon-blue" />
            )}
            Paste & Play
          </button>

          <button
            type="button"
            onClick={() => setQuickAddOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-neon-blue to-neon-violet px-3.5 py-2 text-xs font-semibold text-white shadow-[0_0_20px_rgba(56,189,248,0.22)] transition hover:brightness-110"
          >
            <Plus className="h-3.5 w-3.5" />
            Quick-Add
          </button>
        </div>
      </div>

      {/* Mobile Top Bar */}
      <div className="flex h-14 items-center justify-between gap-2 px-3.5 md:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <img
            src="/hermit-eyes-icon.png"
            alt="Hermit Eyes"
            className="h-8 w-8 shrink-0 rounded-xl border border-neon-blue/30 bg-black object-contain"
          />
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold tracking-tight text-white">
              Hermit Eyes
            </h1>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveView("library")}
            aria-label="Search library"
            className={`flex h-9 w-9 items-center justify-center rounded-xl border transition ${
              activeView === "library"
                ? "border-neon-blue/40 bg-neon-blue/15 text-neon-blue"
                : "border-white/[0.08] bg-surface-2 text-slate-300"
            }`}
          >
            <Search className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => void handlePasteAndPlay()}
            disabled={resolvingUrl}
            aria-label="Paste and play"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.08] bg-surface-2 text-neon-blue disabled:opacity-50"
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
            className={`flex h-9 w-9 items-center justify-center rounded-xl border transition ${
              activeView === "settings"
                ? "border-neon-violet/40 bg-neon-violet/15 text-neon-violet"
                : "border-white/[0.08] bg-surface-2 text-slate-300"
            }`}
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
