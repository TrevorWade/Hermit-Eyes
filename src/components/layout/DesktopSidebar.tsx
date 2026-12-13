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
  { id: "feed", label: "Feed Player", icon: Clapperboard },
  { id: "library", label: "Library", icon: Library },
  { id: "collections", label: "Collections", icon: FolderHeart },
  { id: "history", label: "Watch History", icon: History },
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
  const capBytes = cacheStats?.cache_cap_bytes ?? settings.offline_cache_cap_mb * 1024 * 1024;
  const pct = capBytes > 0 ? Math.min(100, (usedBytes / capBytes) * 100) : 0;

  return (
    <aside
      className={`hidden shrink-0 flex-col border-r border-white/[0.08] bg-surface-1 transition-all duration-200 md:flex ${
        collapsed ? "w-[74px]" : "w-60"
      }`}
    >
      <div className="flex h-16 items-center justify-between border-b border-white/[0.08] px-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <img
            src="/hermit-eyes-icon.png"
            alt="Hermit Eyes"
            className="h-9 w-9 shrink-0 rounded-xl border border-neon-blue/30 bg-black object-contain shadow-[0_0_18px_rgba(56,189,248,0.22)]"
          />
          {!collapsed && (
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold tracking-tight text-white">
                Hermit Eyes
              </p>
              <p className="truncate text-[11px] text-slate-400">
                Short-Form Hub
              </p>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-black/50 text-slate-400 transition hover:border-neon-blue/40 hover:text-white"
        >
          {collapsed ? (
            <ChevronRight className="h-4 w-4" />
          ) : (
            <ChevronLeft className="h-4 w-4" />
          )}
        </button>
      </div>

      <div className="p-3">
        <button
          type="button"
          onClick={() => setQuickAddOpen(true)}
          title="Quick-Add Link"
          className={`flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-neon-blue via-neon-violet to-neon-pink px-3 py-2.5 text-xs font-semibold text-white shadow-[0_0_24px_rgba(56,189,248,0.28)] transition hover:brightness-110 ${
            collapsed ? "px-0" : ""
          }`}
        >
          <Plus className="h-4 w-4 shrink-0" />
          {!collapsed && <span>Add Link</span>}
        </button>
      </div>

      <nav className="flex-1 space-y-1 px-2.5 py-1">
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const isActive = activeView === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveView(id)}
              title={label}
              className={`group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-xs font-medium transition ${
                isActive
                  ? "border border-neon-blue/35 bg-neon-blue/10 text-white shadow-[0_0_20px_rgba(56,189,248,0.12)]"
                  : "border border-transparent text-slate-400 hover:bg-surface-2 hover:text-slate-100"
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
        <div className="m-3 space-y-2.5 rounded-2xl border border-white/[0.08] bg-surface-2 p-3">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-slate-300">Offline Cache</span>
            <span className="font-mono tabular-nums text-neon-blue">
              {formatBytes(usedBytes)}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-black">
            <div
              className="h-full rounded-full bg-gradient-to-r from-neon-blue to-neon-violet transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[10px] text-slate-500">
            <span className="tabular-nums">
              Cap {settings.offline_cache_cap_mb} MB
            </span>
            <span className="rounded border border-white/10 bg-black/70 px-1.5 py-0.5 font-mono text-slate-300">
              {settings.global_shortcut}
            </span>
          </div>
        </div>
      )}
    </aside>
  );
}
