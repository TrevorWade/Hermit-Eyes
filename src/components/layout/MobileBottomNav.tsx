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
          active ? "text-neon-blue" : "text-slate-400 hover:text-slate-200"
        }`}
      >
        <Icon className="h-4 w-4" />
        <span className="truncate">{label}</span>
      </button>
    );
  };

  return (
    <nav
      aria-label="Bottom navigation"
      className="safe-pb safe-px fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.08] bg-black/92 backdrop-blur-lg md:hidden"
    >
      <div className="mx-auto flex max-w-lg items-center justify-around px-2 py-1.5">
        {navItem("collections", "Collections", FolderHeart)}
        {navItem("history", "History", History)}

        <button
          type="button"
          onClick={() => {
            setQuickAddOpen(false);
            setActiveMedia(null);
            setActiveView("feed");
          }}
          aria-label="Return to Watch Home"
          className="mx-1 flex h-10 w-12 shrink-0 items-center justify-center rounded-xl bg-neon-blue text-white shadow-[0_0_18px_rgba(47,145,235,0.32)] transition active:scale-95"
        >
          <Plus className="h-5 w-5 stroke-[2.4]" />
        </button>

        {navItem("library", "Library", Library)}
        {navItem("feed", "Feed", Clapperboard)}
      </div>
    </nav>
  );
}
