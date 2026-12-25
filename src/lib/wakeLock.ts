interface HermitAndroidBridge {
  setKeepScreenOn?: (enabled: boolean) => void;
}

declare global {
  interface Window {
    HermitAndroid?: HermitAndroidBridge;
    __hermitHandleBack?: () => boolean;
    __hermitClosePlayerOverlay?: () => boolean;
  }
}

let webWakeLockSentinel: WakeLockSentinel | null = null;
let lastRequestedState = false;
let requestGen = 0;

export async function setPlaybackWakeLock(active: boolean): Promise<void> {
  if (lastRequestedState === active) {
    return;
  }
  lastRequestedState = active;
  const gen = ++requestGen;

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
        const sentinel = await navigator.wakeLock.request("screen");
        if (!lastRequestedState || gen !== requestGen) {
          await sentinel.release();
          return;
        }
        webWakeLockSentinel = sentinel;
        sentinel.addEventListener("release", () => {
          if (webWakeLockSentinel === sentinel) {
            webWakeLockSentinel = null;
          }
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
