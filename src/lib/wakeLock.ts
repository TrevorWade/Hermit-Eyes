interface HermitAndroidBridge {
  setKeepScreenOn?: (enabled: boolean) => void;
}

declare global {
  interface Window {
    HermitAndroid?: HermitAndroidBridge;
    __hermitHandleBack?: () => boolean;
  }
}

let webWakeLockSentinel: WakeLockSentinel | null = null;
let lastRequestedState = false;

export async function setPlaybackWakeLock(active: boolean): Promise<void> {
  if (lastRequestedState === active) {
    return;
  }
  lastRequestedState = active;

  try {
    window.HermitAndroid?.setKeepScreenOn?.(active);
  } catch {
    // Ignore bridge unavailability outside Android WebView.
  }

  try {
    if (active) {
      if (
        !webWakeLockSentinel &&
        typeof navigator !== "undefined" &&
        "wakeLock" in navigator &&
        navigator.wakeLock?.request
      ) {
        webWakeLockSentinel = await navigator.wakeLock.request("screen");
        webWakeLockSentinel.addEventListener("release", () => {
          webWakeLockSentinel = null;
        });
      }
    } else if (webWakeLockSentinel) {
      const sentinel = webWakeLockSentinel;
      webWakeLockSentinel = null;
      await sentinel.release();
    }
  } catch {
    // Web Wake Lock may reject when battery saver is active or unsupported.
  }
}
