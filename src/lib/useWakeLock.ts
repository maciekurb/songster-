import { useEffect } from 'react';

/**
 * Keep the screen awake while `active` is true (gameplay, model downloads, category builds).
 * Re-acquires automatically when returning to the tab (required by iOS Safari 18.4+ / Android Chrome).
 */
export function useWakeLock(active = true) {
  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let lock: { release(): Promise<void> } | null = null;
    const req = () => {
      if (disposed) return;
      (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock
        ?.request('screen')
        .then((l) => {
          if (disposed) l.release().catch(() => {});
          else lock = l;
        })
        .catch(() => {});
    };
    req();
    const onVis = () => document.visibilityState === 'visible' && req();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVis);
      lock?.release().catch(() => {});
    };
  }, [active]);
}
