import {
  Clapperboard,
  FolderHeart,
  History,
  Library,
  Plus,
} from "lucide-react";
import { useAppStore, type AppView } from "../../stores/useAppStore";

export function MobileBottomNav() {
  const activeView = useAppStore((s) => s.activeView);
  const setActiveView = useAppStore((s) => s.setActiveView);
  const setActiveMedia = useAppStore((s) => s.setActiveMedia);
  const setQuickAddOpen = useAppStore((s) => s.setQuickAddOpen);

  const navItem = (
    id: AppView,
    label: string,
    Icon: typeof Clapperboard
  ) => {
    const active = activeView === id;
    return (
      <button
        type="button"
        onClick={() => setActiveView(id)}
        className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 py-1.5 text-[10px] font-medium transition ${
          active ? "text-neon-blue" : "text-slate-400"
        }`}
      >
        <Icon className={`h-4 w-4 ${active ? "text-neon-blue" : "text-slate-400"}`} />
        <span className="truncate">{label}</span>
      </button>
    );
  };

  return (
    <nav className="safe-pb fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.08] bg-surface-1/90 backdrop-blur-xl md:hidden">
      <div className="mx-auto flex max-w-lg items-center justify-around px-2 py-1">
        {navItem("feed", "Feed", Clapperboard)}
        {navItem("library", "Library", Library)}

        <button
          type="button"
          onClick={() => {
            setQuickAddOpen(false);
            setActiveMedia(null);
            setActiveView("feed");
          }}
          aria-label="Return to Watch Home"
          className="mx-1 flex h-11 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-r from-neon-blue via-neon-violet to-neon-pink text-white shadow-[0_0_24px_rgba(168,85,247,0.45)] active:scale-95"
        >
          <Plus className="h-5 w-5" />
        </button>

        {navItem("collections", "Folders", FolderHeart)}
        {navItem("history", "History", History)}
      </div>
    </nav>
  );
}
