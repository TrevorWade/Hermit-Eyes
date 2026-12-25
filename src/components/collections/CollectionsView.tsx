import { type FormEvent, useState } from "react";
import {
  Check,
  Edit3,
  FolderHeart,
  FolderPlus,
  Library,
  Loader2,
  Play,
  Trash2,
  X,
} from "lucide-react";
import { api, formatApiError } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";
import { useAppStore } from "../../stores/useAppStore";
import { PAGE_SIZE } from "../../types/media";
import {
  ActionButton,
  ConfirmActionButton,
  EmptyState,
} from "../ui/primitives";

const ACCENT_SWATCHES = [
  "#2F91EB",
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
  const upsertVideosInCache = useAppStore((s) => s.upsertVideosInCache);
  const playFromQueue = useAppStore((s) => s.playFromQueue);
  const pushToast = useAppStore((s) => s.pushToast);

  const [name, setName] = useState("");
  const [accentColor, setAccentColor] = useState(ACCENT_SWATCHES[0]);
  const [creating, setCreating] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [editingColor, setEditingColor] = useState(ACCENT_SWATCHES[0]);
  const [savingEdit, setSavingEdit] = useState(false);
  const [loadingFeedId, setLoadingFeedId] = useState<string | null>(null);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    try {
      const created = await createCollection(trimmed, accentColor);
      if (created) {
        setName("");
      }
    } finally {
      setCreating(false);
    }
  };

  const handleSaveRename = async (e: FormEvent, collectionId: string) => {
    e.preventDefault();
    const trimmed = editingName.trim();
    if (!trimmed || savingEdit) return;
    setSavingEdit(true);
    try {
      const ok = await renameCollection(collectionId, trimmed, editingColor);
      if (ok) {
        setEditingId(null);
      }
    } finally {
      setSavingEdit(false);
    }
  };

  const handlePlayCollection = async (
    collectionId: string,
    collectionName: string
  ) => {
    if (loadingFeedId) return;
    setLoadingFeedId(collectionId);
    try {
      const items = await api.listVideos(
        { collection_id: collectionId },
        "recent",
        PAGE_SIZE,
        0
      );
      if (items.length === 0) {
        pushToast(`"${collectionName}" has no videos yet.`, "info");
        return;
      }
      upsertVideosInCache(items);
      await playFromQueue(
        items.map((v) => v.id),
        0,
        collectionName
      );
    } catch (err) {
      pushToast(
        `Failed to start collection feed: ${formatApiError(err)}`,
        "error"
      );
    } finally {
      setLoadingFeedId(null);
    }
  };

  const handleFilterLibrary = async (collectionId: string) => {
    setActiveCollectionId(collectionId);
    setActiveView("library");
    await refreshLibrary();
  };

  return (
    <div className="mx-auto w-full max-w-6xl min-w-0 space-y-4 p-4 pb-[calc(6rem+env(safe-area-inset-bottom,0px))] md:p-6 md:pb-8">
      {/* Compact Header Row */}
      <div className="flex items-center gap-2.5">
        <h1 className="text-base font-semibold tracking-tight text-white sm:text-lg">
          Collections
        </h1>
        <span className="rounded-md border border-white/[0.08] bg-surface-1 px-2 py-0.5 font-mono text-[11px] tabular-nums text-slate-400">
          {collections.length}
        </span>
      </div>

      {/* Inline Create Bar */}
      <form
        onSubmit={handleCreate}
        className="flex flex-col gap-2.5 rounded-2xl border border-white/[0.08] bg-surface-1 p-2.5 sm:flex-row sm:items-center"
      >
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="New collection name..."
          aria-label="New collection name"
          className="h-11 min-w-0 flex-1 rounded-xl border border-white/[0.08] bg-black px-3 text-xs text-white placeholder-slate-400/80 outline-none transition-colors focus:border-neon-blue/60 md:h-9"
        />

        <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
          <div
            className="flex flex-wrap items-center md:gap-1"
            role="radiogroup"
            aria-label="Collection color"
          >
            {ACCENT_SWATCHES.map((swatch) => {
              const selected = accentColor === swatch;
              return (
                <button
                  key={swatch}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={`Select accent color ${swatch}`}
                  onClick={() => setAccentColor(swatch)}
                  className="flex h-11 w-11 items-center justify-center rounded-full md:h-6 md:w-6"
                >
                  <span
                    className={`h-4 w-4 rounded-full transition-transform ${
                      selected
                        ? "scale-110 ring-2 ring-white ring-offset-2 ring-offset-surface-1"
                        : "opacity-65 hover:opacity-100"
                    }`}
                    style={{ backgroundColor: swatch }}
                  />
                </button>
              );
            })}
          </div>

          <ActionButton
            type="submit"
            variant="primary"
            size="sm"
            disabled={!name.trim() || creating}
            className="min-h-[44px] md:min-h-0"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            <span>Create</span>
          </ActionButton>
        </div>
      </form>

      {/* Collection Grid or Empty State */}
      {collections.length === 0 ? (
        <EmptyState
          icon={<FolderHeart className="h-6 w-6 text-slate-400" />}
          title="No collections yet"
          description="Create a collection above or tag clips from the library."
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {collections.map((col) => {
            const isEditing = editingId === col.id;
            return (
              <div
                key={col.id}
                className="flex min-w-0 flex-col justify-between gap-3.5 rounded-2xl border border-white/[0.08] bg-surface-1 p-4 transition-colors hover:border-white/[0.14]"
              >
                <div className="space-y-2.5">
                  {isEditing ? (
                    <form
                      onSubmit={(e) => void handleSaveRename(e, col.id)}
                      className="space-y-2"
                    >
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          autoFocus
                          value={editingName}
                          onChange={(e) => setEditingName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              setEditingId(null);
                            }
                          }}
                          aria-label="Rename collection"
                          className="h-11 min-w-0 flex-1 rounded-lg border border-neon-blue/50 bg-black px-2.5 text-xs text-white outline-none md:h-8"
                        />
                        <button
                          type="submit"
                          disabled={!editingName.trim() || savingEdit}
                          title="Save"
                          aria-label="Save collection name"
                          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-emerald-500/45 bg-emerald-500/15 p-1.5 text-emerald-200 transition hover:bg-emerald-500/25 disabled:opacity-40 md:min-h-0 md:min-w-0"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          title="Cancel"
                          aria-label="Cancel rename"
                          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-white/[0.08] bg-surface-2 p-1.5 text-slate-400 transition hover:text-white md:min-h-0 md:min-w-0"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div
                        className="flex flex-wrap items-center md:gap-1"
                        role="radiogroup"
                        aria-label="Edit collection color"
                      >
                        {ACCENT_SWATCHES.map((swatch) => {
                          const selected = editingColor === swatch;
                          return (
                            <button
                              key={swatch}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              aria-label={`Select color ${swatch}`}
                              onClick={() => setEditingColor(swatch)}
                              className="flex h-11 w-11 items-center justify-center rounded-full md:h-6 md:w-6"
                            >
                              <span
                                className={`h-4 w-4 rounded-full transition-transform ${
                                  selected
                                    ? "scale-110 ring-2 ring-white ring-offset-2 ring-offset-surface-1"
                                    : "opacity-65 hover:opacity-100"
                                }`}
                                style={{ backgroundColor: swatch }}
                              />
                            </button>
                          );
                        })}
                      </div>
                    </form>
                  ) : (
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5 pt-0.5">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: col.accent_color }}
                        />
                        <h2 className="truncate text-sm font-semibold text-white">
                          {col.name}
                        </h2>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(col.id);
                            setEditingName(col.name);
                            setEditingColor(col.accent_color);
                          }}
                          title="Rename collection"
                          aria-label={`Rename ${col.name}`}
                          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-white/[0.08] bg-surface-2 p-1.5 text-slate-400 transition hover:border-white/20 hover:text-white md:min-h-0 md:min-w-0"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>

                        <ConfirmActionButton
                          compact
                          label={`Delete ${col.name}`}
                          confirmLabel="Delete?"
                          icon={<Trash2 className="h-3.5 w-3.5" />}
                          onConfirm={() => deleteCollection(col.id)}
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono tabular-nums text-slate-300">
                      {col.video_count}{" "}
                      {col.video_count === 1 ? "video" : "videos"}
                    </span>
                    <span className="text-[11px] tabular-nums text-slate-400">
                      {formatRelativeTime(col.created_at)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 border-t border-white/[0.06] pt-3">
                  <ActionButton
                    variant="primary"
                    size="sm"
                    disabled={col.video_count === 0 || loadingFeedId === col.id}
                    onClick={() => void handlePlayCollection(col.id, col.name)}
                    className="min-h-[44px] flex-1 md:min-h-0"
                  >
                    {loadingFeedId === col.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5 fill-current" />
                    )}
                    <span>Play Feed</span>
                  </ActionButton>
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleFilterLibrary(col.id)}
                    className="min-h-[44px] md:min-h-0"
                  >
                    <Library className="h-3.5 w-3.5 text-slate-300" />
                    <span>Browse</span>
                  </ActionButton>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
