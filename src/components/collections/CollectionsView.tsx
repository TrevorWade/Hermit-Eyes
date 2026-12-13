import { FormEvent, useState } from "react";
import {
  Check,
  Edit3,
  FolderHeart,
  FolderPlus,
  Library,
  Play,
  Trash2,
  X,
} from "lucide-react";
import { api } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";
import { useAppStore } from "../../stores/useAppStore";

const ACCENT_SWATCHES = [
  "#38BDF8",
  "#A855F7",
  "#EC4899",
  "#10B981",
  "#F59E0B",
  "#F43F5E",
];

export function CollectionsView() {
  const collections = useAppStore((s) => s.collections);
  const createCollection = useAppStore((s) => s.createCollection);
  const renameCollection = useAppStore((s) => s.renameCollection);
  const deleteCollection = useAppStore((s) => s.deleteCollection);
  const setActiveCollectionId = useAppStore((s) => s.setActiveCollectionId);
  const setActiveView = useAppStore((s) => s.setActiveView);
  const refreshLibrary = useAppStore((s) => s.refreshLibrary);
  const playFromQueue = useAppStore((s) => s.playFromQueue);
  const pushToast = useAppStore((s) => s.pushToast);

  const [name, setName] = useState("");
  const [accentColor, setAccentColor] = useState(ACCENT_SWATCHES[0]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [editingColor, setEditingColor] = useState(ACCENT_SWATCHES[0]);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await createCollection(name.trim(), accentColor);
    setName("");
  };

  const handlePlayCollection = async (collectionId: string, collectionName: string) => {
    try {
      const items = await api.listVideos(
        { collection_id: collectionId },
        "recent",
        200,
        0
      );
      if (items.length === 0) {
        pushToast(`"${collectionName}" has no videos yet.`, "info");
        return;
      }
      await playFromQueue(
        items.map((v) => v.id),
        0,
        collectionName
      );
    } catch (err) {
      pushToast(`Failed to start collection feed: ${String(err)}`, "error");
    }
  };

  const handleFilterLibrary = async (collectionId: string) => {
    setActiveCollectionId(collectionId);
    setActiveView("library");
    await refreshLibrary();
  };

  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 space-y-5 p-4 pb-24 md:p-6">
      <div className="flex items-center gap-2.5">
        <FolderHeart className="h-5 w-5 text-neon-violet" />
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-white">
            Collections
          </h1>
          <p className="text-xs text-slate-400">
            Organize clips into color-coded folders and play any folder as a vertical feed.
          </p>
        </div>
      </div>

      {/* Create Form */}
      <form
        onSubmit={handleCreate}
        className="flex flex-col gap-3 rounded-2xl border border-white/[0.08] bg-surface-1 p-4 sm:flex-row sm:items-center"
      >
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="New collection name (e.g. Editing Inspo, Recipes, Workouts)..."
          className="min-w-0 flex-1 rounded-xl border border-white/[0.08] bg-black px-3.5 py-2.5 text-xs text-white placeholder-slate-500 outline-none focus:border-neon-violet/60"
        />

        <div className="flex items-center gap-1.5">
          {ACCENT_SWATCHES.map((swatch) => (
            <button
              key={swatch}
              type="button"
              onClick={() => setAccentColor(swatch)}
              aria-label={`Select accent color ${swatch}`}
              className={`h-6 w-6 rounded-full border-2 transition ${
                accentColor === swatch
                  ? "scale-110 border-white"
                  : "border-transparent opacity-75 hover:opacity-100"
              }`}
              style={{ backgroundColor: swatch }}
            />
          ))}
        </div>

        <button
          type="submit"
          disabled={!name.trim()}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-neon-violet to-neon-pink px-4 py-2.5 text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-45"
        >
          <FolderPlus className="h-4 w-4" />
          Create Collection
        </button>
      </form>

      {/* Grid */}
      {collections.length === 0 ? (
        <div className="rounded-3xl border border-white/[0.08] bg-surface-1 px-6 py-14 text-center">
          <p className="text-sm font-medium text-white">No collections created yet</p>
          <p className="mt-1 text-xs text-slate-400">
            Create a folder above or use the Collections button on any video card.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
          {collections.map((col) => {
            const isEditing = editingId === col.id;
            return (
              <div
                key={col.id}
                className="flex min-w-0 flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-white/[0.08] bg-surface-1 p-4"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    {isEditing ? (
                      <div className="flex min-w-0 flex-1 flex-col gap-2">
                        <input
                          type="text"
                          value={editingName}
                          onChange={(e) => setEditingName(e.target.value)}
                          className="w-full rounded-lg border border-neon-violet/50 bg-black px-2.5 py-1.5 text-xs text-white outline-none"
                        />
                        <div className="flex items-center gap-1.5">
                          {ACCENT_SWATCHES.map((swatch) => (
                            <button
                              key={swatch}
                              type="button"
                              onClick={() => setEditingColor(swatch)}
                              className={`h-5 w-5 rounded-full border-2 ${
                                editingColor === swatch
                                  ? "border-white"
                                  : "border-transparent opacity-70"
                              }`}
                              style={{ backgroundColor: swatch }}
                            />
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className="h-3.5 w-3.5 shrink-0 rounded-full"
                          style={{
                            backgroundColor: col.accent_color,
                            boxShadow: `0 0 12px ${col.accent_color}`,
                          }}
                        />
                        <h2 className="truncate text-sm font-semibold text-white">
                          {col.name}
                        </h2>
                      </div>
                    )}

                    <div className="flex shrink-0 items-center gap-1">
                      {isEditing ? (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              if (!editingName.trim()) return;
                              await renameCollection(
                                col.id,
                                editingName.trim(),
                                editingColor
                              );
                              setEditingId(null);
                            }}
                            className="rounded-lg border border-emerald-500/45 bg-emerald-500/15 p-1.5 text-emerald-200"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="rounded-lg border border-white/10 bg-surface-2 p-1.5 text-slate-400"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(col.id);
                              setEditingName(col.name);
                              setEditingColor(col.accent_color);
                            }}
                            title="Rename collection"
                            className="rounded-lg border border-white/[0.08] bg-surface-2 p-1.5 text-slate-400 hover:text-white"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          {confirmDeleteId === col.id ? (
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                void deleteCollection(col.id);
                              }}
                              onMouseLeave={() => setConfirmDeleteId(null)}
                              className="rounded-lg border border-rose-500/50 bg-rose-500/20 px-2 py-1 text-[10px] font-semibold text-rose-200"
                            >
                              Delete?
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(col.id)}
                              title="Delete collection"
                              className="rounded-lg border border-white/[0.08] bg-surface-2 p-1.5 text-slate-400 hover:border-rose-500/40 hover:text-rose-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span className="font-mono tabular-nums text-slate-300">
                      {col.video_count} {col.video_count === 1 ? "video" : "videos"}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Created {formatRelativeTime(col.created_at)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 border-t border-white/[0.06] pt-3">
                  <button
                    type="button"
                    onClick={() => void handlePlayCollection(col.id, col.name)}
                    disabled={col.video_count === 0}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-neon-blue to-neon-violet px-3 py-2 text-xs font-semibold text-white disabled:opacity-35"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    Play Feed
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleFilterLibrary(col.id)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-surface-2 px-3 py-2 text-xs text-slate-200 hover:border-neon-blue/40"
                  >
                    <Library className="h-3.5 w-3.5 text-neon-blue" />
                    Browse
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
