import { FormEvent, useEffect, useState } from "react";
import { Check, FolderPlus, X } from "lucide-react";
import { useAppStore } from "../../stores/useAppStore";

export function CollectionPickerModal() {
  const videoId = useAppStore((s) => s.collectionPickerVideoId);
  const setVideoId = useAppStore((s) => s.setCollectionPickerVideoId);
  const videosById = useAppStore((s) => s.videosById);
  const activeMedia = useAppStore((s) => s.activeMedia);
  const collections = useAppStore((s) => s.collections);
  const saveVideoCollections = useAppStore((s) => s.saveVideoCollections);
  const createCollection = useAppStore((s) => s.createCollection);

  const targetVideo = videoId
    ? videosById[videoId] ??
      (activeMedia?.id === videoId ? activeMedia : null)
    : null;

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [newName, setNewName] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!videoId) {
      setSelectedIds([]);
      return;
    }
    const state = useAppStore.getState();
    const initial =
      state.videosById[videoId] ??
      state.videos.find((v) => v.id === videoId) ??
      (state.activeMedia?.id === videoId ? state.activeMedia : null);
    setSelectedIds(initial?.collection_ids ?? []);
  }, [videoId]);

  if (!videoId || !targetVideo) return null;

  const toggleId = (cid: string) => {
    setSelectedIds((prev) =>
      prev.includes(cid) ? prev.filter((id) => id !== cid) : [...prev, cid]
    );
  };

  const handleQuickCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const created = await createCollection(newName.trim(), "#A855F7");
    if (created) {
      setNewName("");
    }
  };

  const handleSave = async () => {
    setSaving(true);
    const ok = await saveVideoCollections(videoId, selectedIds);
    setSaving(false);
    if (ok) {
      setVideoId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-sm md:items-center md:p-4"
      onClick={() => setVideoId(null)}
    >
      <div
        className="safe-pb w-full max-w-md rounded-t-3xl border border-white/15 bg-surface-1 p-5 shadow-[0_0_50px_rgba(168,85,247,0.22)] md:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white">
              Add to Collections
            </h2>
            <p className="truncate text-xs text-slate-400">
              {targetVideo.title}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setVideoId(null)}
            className="rounded-xl border border-white/[0.08] bg-surface-2 p-2 text-slate-400 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-60 space-y-1.5 overflow-y-auto py-1">
          {collections.length === 0 ? (
            <p className="rounded-xl border border-white/[0.08] bg-surface-2 px-3 py-4 text-center text-xs text-slate-400">
              No collections yet. Create one below.
            </p>
          ) : (
            collections.map((col) => {
              const checked = selectedIds.includes(col.id);
              return (
                <button
                  key={col.id}
                  type="button"
                  onClick={() => toggleId(col.id)}
                  className={`flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left text-xs transition ${
                    checked
                      ? "border-neon-violet/50 bg-neon-violet/15 text-white"
                      : "border-white/[0.08] bg-surface-2 text-slate-300 hover:border-white/20"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: col.accent_color }}
                    />
                    <span className="truncate font-medium">{col.name}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono text-[11px] tabular-nums text-slate-400">
                      {col.video_count}
                    </span>
                    <span
                      className={`flex h-5 w-5 items-center justify-center rounded-md border ${
                        checked
                          ? "border-neon-violet bg-neon-violet text-white"
                          : "border-white/20 bg-black/50"
                      }`}
                    >
                      {checked && <Check className="h-3.5 w-3.5" />}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        <form onSubmit={handleQuickCreate} className="mt-3 flex gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="New collection name..."
            className="min-w-0 flex-1 rounded-xl border border-white/[0.08] bg-black px-3 py-2 text-xs text-white placeholder-slate-500 outline-none focus:border-neon-violet/60"
          />
          <button
            type="submit"
            disabled={!newName.trim()}
            className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-white/[0.08] bg-surface-2 px-3 py-2 text-xs font-medium text-slate-200 hover:border-neon-violet/50 disabled:opacity-40"
          >
            <FolderPlus className="h-3.5 w-3.5 text-neon-violet" />
            Create
          </button>
        </form>

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={() => setVideoId(null)}
            className="rounded-xl border border-white/[0.08] bg-surface-2 px-4 py-2 text-xs text-slate-300 hover:text-white"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="rounded-xl bg-gradient-to-r from-neon-blue to-neon-violet px-4 py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save Membership"}
          </button>
        </div>
      </div>
    </div>
  );
}
