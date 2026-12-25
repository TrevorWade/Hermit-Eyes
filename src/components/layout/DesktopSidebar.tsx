import {
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  FolderHeart,
  History,
  Library,
  Plus,
  Settings,
} from "lucide-react";
import { formatBytes } from "../../lib/format";
import { useAppStore, type AppView } from "../../stores/useAppStore";

const NAV_ITEMS: Array<{
  id: AppView;
  label: string;
  icon: typeof Clapperboard;
}> = [
  { id: "collections", label: "Collections", icon: FolderHeart },
  { id: "history", label: "History", icon: History },
  { id: "library", label: "Library", icon: Library },
  { id: "feed", label: "Feed", icon: Clapperboard },
  { id: "settings", label: "Settings", icon: Settings },
];

export function DesktopSidebar() {
  const activeView = useAppStore((s) => s.activeView);
  const setActiveView = useAppStore((s) => s.setActiveView);
  const collapsed = useAppStore((s) => s.sidebarCollapsed);
  const setCollapsed = useAppStore((s) => s.setSidebarCollapsed);
  const setQuickAddOpen = useAppStore((s) => s.setQuickAddOpen);
  const cacheStats = useAppStore((s) => s.cacheStats);
  const settings = useAppStore((s) => s.settings);

  const usedBytes = cacheStats?.cached_video_bytes ?? 0;
  const capBytes =
    cacheStats?.cache_cap_bytes ?? settings.offline_cache_cap_mb * 1024 * 1024;
  const pct = capBytes > 0 ? Math.min(100, (usedBytes / capBytes) * 100) : 0;
  const isHomeActive = activeView === "home";

  return (
    <aside
      aria-label="Sidebar"
      className={`hidden shrink-0 flex-col border-r border-white/[0.08] bg-surface-1 transition-all duration-200 md:flex ${
        collapsed ? "w-[68px]" : "w-56"
      }`}
    >
      <div className="flex h-16 items-center justify-between border-b border-white/[0.08] px-3">
        {!collapsed && (
          <button
            type="button"
            onClick={() => {
              setQuickAddOpen(false);
              setActiveView("home");
            }}
            aria-current={isHomeActive ? "page" : undefined}
            aria-label="Watch Home"
            className={`truncate rounded-lg px-2 py-1 text-left text-xs font-semibold tracking-tight transition ${
              isHomeActive
                ? "text-neon-blue"
                : "text-white hover:text-neon-blue"
            }`}
          >
            Watch Home
          </button>
        )}
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-black text-slate-400 transition hover:border-white/25 hover:text-white ${
            collapsed ? "mx-auto" : ""
          }`}
        >
          {collapsed ? (
            <ChevronRight className="h-4 w-4" />
          ) : (
            <ChevronLeft className="h-4 w-4" />
          )}
        </button>
      </div>

      <div className="p-2.5">
        <button
          type="button"
          onClick={() => setQuickAddOpen(true)}
          aria-label="Add video link"
          title="Paste a video link"
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-cta-fill px-3 py-2 text-xs font-semibold text-white transition hover:bg-cta-hover"
        >
          <Plus className="h-4 w-4 shrink-0" />
          {!collapsed && <span>Add Link</span>}
        </button>
      </div>

      <nav aria-label="Primary navigation" className="flex-1 space-y-1 px-2.5 py-1">
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const isActive = activeView === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveView(id)}
              aria-label={label}
              aria-current={isActive ? "page" : undefined}
              title={label}
              className={`group flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-xs font-medium transition ${
                isActive
                  ? "border border-white/15 bg-surface-2 text-white"
                  : "border border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-100"
              } ${collapsed ? "justify-center px-0" : ""}`}
            >
              <Icon
                className={`h-4 w-4 shrink-0 ${
                  isActive
                    ? "text-neon-blue"
                    : "text-slate-400 group-hover:text-slate-200"
                }`}
              />
              {!collapsed && <span className="truncate">{label}</span>}
            </button>
          );
        })}
      </nav>

      {!collapsed && (
        <button
          type="button"
          onClick={() => setActiveView("settings")}
          aria-label="Open storage settings"
          title="Manage offline cache and shortcuts"
          className="m-3 space-y-2 rounded-xl border border-white/[0.08] bg-black p-3 text-left transition hover:border-white/20"
        >
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">Offline Cache</span>
            <span className="font-mono tabular-nums text-slate-200">
              {formatBytes(usedBytes)}
            </span>
          </div>
          <div className="h-1 overflow-hidden rounded-full bg-surface-2">
            <div
              className="h-full rounded-full bg-neon-blue transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>
          <div className="space-y-0.5 text-[10px] text-slate-400">
            <div className="tabular-nums">
              {settings.offline_cache_cap_mb} MB cap
            </div>
            <div className="font-mono text-slate-400">
              Quick Add: {settings.global_shortcut}
            </div>
          </div>
        </button>
      )}
    </aside>
  );
}
