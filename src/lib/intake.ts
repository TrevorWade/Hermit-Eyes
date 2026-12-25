import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { readText as readPluginClipboard } from "@tauri-apps/plugin-clipboard-manager";
import { getCurrent, onOpenUrl } from "@tauri-apps/plugin-deep-link";
import type { Platform } from "../types/media";

export interface SharedItem {
  id: string;
  raw_text: string;
  extracted_url: string | null;
  mime_type: string;
  source: string;
  received_at_ms: number;
}

export type IntakeSource =
  | "android_share_cold"
  | "android_share_warm"
  | "deep_link_cold"
  | "deep_link_warm"
  | "clipboard"
  | "manual";

export interface IntakeEvent {
  id: string;
  source: IntakeSource;
  raw: string;
  targetUrl: string;
  deduplicated: boolean;
  timestamp: number;
}

const COLD_DEEP_LINK_STORAGE_KEY = "hermit_eyes_consumed_cold_links";
const DEDUP_WINDOW_MS = 5000;
const URL_REGEX = /https?:\/\/[^\s<>"'`]+/i;
const TRAILING_PUNCT = /[.,)\]}:;!?'" ]+$/;

function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

export function safeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export function normalizeComparableUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    parsed.hash = "";
    for (const key of Array.from(parsed.searchParams.keys())) {
      const lower = key.toLowerCase();
      if (
        lower.startsWith("utm_") ||
        lower === "si" ||
        lower === "fbclid" ||
        lower === "igshid"
      ) {
        parsed.searchParams.delete(key);
      }
    }
    if (parsed.pathname.length > 1) {
      parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    }
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

export function extractFirstHttpUrl(raw: string): string | null {
  const match = raw.match(URL_REGEX);
  if (!match) return null;
  const cleaned = match[0].replace(TRAILING_PUNCT, "");
  return safeExternalUrl(cleaned);
}

export function parseIncomingLink(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.toLowerCase().startsWith("hermiteyes://")) {
    try {
      const parsed = new URL(trimmed);
      const param =
        parsed.searchParams.get("url") ??
        parsed.searchParams.get("target") ??
        parsed.searchParams.get("u");
      if (param) {
        return extractFirstHttpUrl(param);
      }
      const embedded = extractFirstHttpUrl(parsed.pathname + parsed.search);
      if (embedded) return embedded;
    } catch {
      return extractFirstHttpUrl(trimmed);
    }
    return null;
  }

  return extractFirstHttpUrl(trimmed);
}

export function detectSupportedPlatformFromUrl(rawUrl: string): Platform | null {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    if (hostMatches(host, "tiktok.com")) return "tiktok";
    if (
      hostMatches(host, "instagram.com") ||
      hostMatches(host, "instagr.am") ||
      hostMatches(host, "ddinstagram.com")
    ) {
      return "instagram";
    }
    if (
      hostMatches(host, "youtube.com") ||
      hostMatches(host, "youtu.be") ||
      hostMatches(host, "youtube-nocookie.com")
    ) {
      return "youtube_shorts";
    }
    if (
      hostMatches(host, "facebook.com") ||
      hostMatches(host, "fb.watch") ||
      hostMatches(host, "fb.com")
    ) {
      return "facebook_reels";
    }
  } catch {
    return null;
  }
  return null;
}

export function extractSupportedVideoUrl(
  raw: string
): { url: string; platform: Platform } | null {
  const url = parseIncomingLink(raw);
  if (!url) return null;
  const platform = detectSupportedPlatformFromUrl(url);
  if (!platform) return null;
  return { url, platform };
}

export async function readClipboardTextSafe(): Promise<string> {
  try {
    const pluginText = await readPluginClipboard();
    if (typeof pluginText === "string") {
      return pluginText;
    }
  } catch {
    // Fallback to navigator clipboard when outside Tauri runtime.
  }

  if (navigator.clipboard?.readText) {
    return await navigator.clipboard.readText();
  }
  throw new Error("Clipboard read unavailable");
}

export interface WatchClipboardOptions {
  resolvingUrl: boolean;
  resolveAndPlay: (raw: string, source: string) => Promise<unknown>;
  pushToast: (
    message: string,
    tone?: "info" | "success" | "warning" | "error"
  ) => void;
  onFallbackManual: () => void;
  emptyMessage?: string;
  errorMessage?: string;
}

export async function watchFromClipboard({
  resolvingUrl,
  resolveAndPlay,
  pushToast,
  onFallbackManual,
  emptyMessage = "Your clipboard is empty. Copy a video link first, or paste it manually.",
  errorMessage,
}: WatchClipboardOptions): Promise<void> {
  if (resolvingUrl) return;
  try {
    const text = await readClipboardTextSafe();
    if (!text.trim()) {
      pushToast(emptyMessage, "warning");
      return;
    }
    await resolveAndPlay(text, "Clipboard");
  } catch {
    if (errorMessage) {
      pushToast(errorMessage, "info");
    }
    onFallbackManual();
  }
}

function getConsumedColdLinks(): Set<string> {
  try {
    const raw = sessionStorage.getItem(COLD_DEEP_LINK_STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function markColdLinkConsumed(rawUrl: string): void {
  try {
    const set = getConsumedColdLinks();
    set.add(rawUrl);
    sessionStorage.setItem(
      COLD_DEEP_LINK_STORAGE_KEY,
      JSON.stringify(Array.from(set).slice(-20))
    );
  } catch {
    // Ignore storage quota issues.
  }
}

export class LinkIntakeCoordinator {
  private recentMap = new Map<string, number>();
  private unlisteners: Array<() => void> = [];
  private disposed = false;

  constructor(
    private readonly onIntake: (event: IntakeEvent) => void,
    private readonly onQuickAddOpen: () => void
  ) {}

  async start(): Promise<void> {
    if (this.disposed) return;

    try {
      const unlistenShare = await listen<SharedItem>(
        "share-receiver://received",
        (event) => {
          const item = event.payload;
          const candidate = item.extracted_url ?? item.raw_text;
          this.emitCandidate("android_share_warm", candidate);
        }
      );
      this.registerCleanup(unlistenShare);
    } catch {
      // Event listener may be unavailable outside Tauri runtime.
    }

    if (this.disposed) return;

    try {
      const unlistenQuickAdd = await listen("quick-add://open", () => {
        if (!this.disposed) {
          this.onQuickAddOpen();
        }
      });
      this.registerCleanup(unlistenQuickAdd);
    } catch {
      // Event listener may be unavailable outside Tauri runtime.
    }

    if (this.disposed) return;

    try {
      const unlistenDeepLink = await onOpenUrl((urls) => {
        for (const u of urls) {
          this.emitCandidate("deep_link_warm", u);
        }
      });
      this.registerCleanup(unlistenDeepLink);
    } catch {
      // Deep link listener may be unavailable in non-Tauri browser preview.
    }

    if (this.disposed) return;

    // Drain any pending cold-start Android share intents.
    try {
      const pending = await invoke<SharedItem[]>(
        "plugin:share-receiver|get_pending_shares"
      );
      if (this.disposed) return;
      for (const item of pending) {
        const candidate = item.extracted_url ?? item.raw_text;
        this.emitCandidate("android_share_cold", candidate);
      }
    } catch {
      // No-op outside Tauri or when unavailable.
    }

    if (this.disposed) return;

    // Check cold-start deep links once per WebView session.
    try {
      const initialUrls = await getCurrent();
      if (this.disposed) return;
      if (initialUrls && initialUrls.length > 0) {
        const consumed = getConsumedColdLinks();
        for (const rawUrl of initialUrls) {
          if (this.disposed) return;
          if (consumed.has(rawUrl)) {
            continue;
          }
          markColdLinkConsumed(rawUrl);
          this.emitCandidate("deep_link_cold", rawUrl);
        }
      }
    } catch {
      // Ignore outside Tauri.
    }
  }

  emitCandidate(source: IntakeSource, raw: string): boolean {
    if (this.disposed) return false;
    const targetUrl = parseIncomingLink(raw);
    if (!targetUrl) return false;

    const now = Date.now();
    const lastSeen = this.recentMap.get(targetUrl);
    const deduplicated =
      typeof lastSeen === "number" && now - lastSeen < DEDUP_WINDOW_MS;

    this.recentMap.set(targetUrl, now);
    this.pruneRecent(now);

    this.onIntake({
      id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
      source,
      raw,
      targetUrl,
      deduplicated,
      timestamp: now,
    });

    return !deduplicated;
  }

  dispose(): void {
    this.disposed = true;
    for (const fn of this.unlisteners) {
      try {
        fn();
      } catch {
        // Ignore cleanup errors.
      }
    }
    this.unlisteners = [];
  }

  private registerCleanup(fn: UnlistenFn): void {
    if (this.disposed) {
      fn();
      return;
    }
    this.unlisteners.push(fn);
  }

  private pruneRecent(now: number): void {
    for (const [key, ts] of this.recentMap.entries()) {
      if (now - ts > DEDUP_WINDOW_MS * 4) {
        this.recentMap.delete(key);
      }
    }
  }
}

export function useLinkIntake(
  onLink: (event: IntakeEvent) => void,
  onQuickAddRequested: () => void
): void {
  const onLinkRef = useRef(onLink);
  const onQuickAddRef = useRef(onQuickAddRequested);

  onLinkRef.current = onLink;
  onQuickAddRef.current = onQuickAddRequested;

  useEffect(() => {
    const coordinator = new LinkIntakeCoordinator(
      (event) => onLinkRef.current(event),
      () => onQuickAddRef.current()
    );
    void coordinator.start().catch(() => {});
    return () => {
      coordinator.dispose();
    };
  }, []);
}
