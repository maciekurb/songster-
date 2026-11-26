import { useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';

export type OfflineStatus = 'checking' | 'ready' | 'dev' | 'unsupported' | 'error';

export interface PwaState {
  status: OfflineStatus;
  /** True when the browser granted persistent storage (protects caches & IndexedDB from eviction). */
  persisted: boolean | null;
  /** True when running as an installed standalone PWA. */
  standalone: boolean;
  /** Number of precached app shell assets currently in Cache Storage. */
  cachedAssets: number;
  /** Browser network indicator (device internet, independent of hosting server reachability). */
  online: boolean;
  /** True once the service worker finishes caching the app on this visit. */
  justCached: boolean;
  /** Registration error if SW registration failed and no active SW exists. */
  error?: string;
}

type Listener = (s: PwaState) => void;

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return window.matchMedia?.('(display-mode: standalone)').matches === true || nav.standalone === true;
}

let state: PwaState = {
  status: 'checking',
  persisted: null,
  standalone: detectStandalone(),
  cachedAssets: 0,
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  justCached: false,
};

const listeners = new Set<Listener>();
let initialized = false;

function emit(patch: Partial<PwaState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l(state));
}

export function getPwaState(): PwaState {
  return state;
}

export function subscribePwa(fn: Listener): () => void {
  listeners.add(fn);
  fn(state);
  return () => void listeners.delete(fn);
}

export function usePwaState(): PwaState {
  const [cur, setCur] = useState<PwaState>(state);
  useEffect(() => subscribePwa(setCur), []);
  return cur;
}

async function countPrecachedAssets(): Promise<number> {
  if (typeof caches === 'undefined') return 0;
  try {
    const names = await caches.keys();
    let count = 0;
    for (const name of names) {
      if (!/precache/i.test(name)) continue;
      const cache = await caches.open(name);
      const keys = await cache.keys();
      count += keys.length;
    }
    return count;
  } catch {
    return 0;
  }
}

async function refreshCacheInfo() {
  const cachedAssets = await countPrecachedAssets();
  emit({ cachedAssets });
}

export async function requestPersistentStorage(): Promise<boolean | null> {
  if (typeof navigator === 'undefined' || !navigator.storage) return null;
  try {
    const already = await navigator.storage.persisted?.();
    if (already) {
      emit({ persisted: true });
      return true;
    }
    const granted = (await navigator.storage.persist?.()) ?? null;
    emit({ persisted: granted });
    return granted;
  } catch {
    return null;
  }
}

async function hasActiveServiceWorker(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
  if (navigator.serviceWorker.controller) return true;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    return !!reg?.active;
  } catch {
    return false;
  }
}

/**
 * Register the offline Service Worker, request persistent storage, and track offline readiness.
 * Safe when the hosting server is unreachable: an already-active SW remains in control and
 * failed background update checks never downgrade the ready state.
 */
export function initPwa(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  const syncOnline = () => emit({ online: navigator.onLine });
  window.addEventListener('online', syncOnline);
  window.addEventListener('offline', syncOnline);

  const mq = window.matchMedia?.('(display-mode: standalone)');
  mq?.addEventListener?.('change', () => emit({ standalone: detectStandalone() }));

  void requestPersistentStorage();

  if (import.meta.env.DEV) {
    emit({ status: 'dev' });
    return;
  }

  if (!('serviceWorker' in navigator)) {
    emit({ status: 'unsupported' });
    return;
  }

  const markReady = (justCached = false) => {
    emit({
      status: 'ready',
      error: undefined,
      ...(justCached ? { justCached: true } : {}),
    });
    void refreshCacheInfo();
    void requestPersistentStorage();
  };

  navigator.serviceWorker.addEventListener('controllerchange', () => markReady(false));

  void hasActiveServiceWorker().then((active) => {
    if (active) markReady(false);
  });

  registerSW({
    immediate: true,
    onOfflineReady() {
      markReady(true);
    },
    onRegisteredSW(_swUrl, reg) {
      if (!reg) return;
      if (reg.active) {
        markReady(false);
        return;
      }
      const watch = (worker: ServiceWorker | null) => {
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'activated') markReady(false);
        });
      };
      watch(reg.installing);
      watch(reg.waiting);
      reg.addEventListener('updatefound', () => watch(reg.installing));
    },
    async onRegisterError(err) {
      // If an active SW is already installed, a registration error on revisit only means the
      // hosting server is unreachable for an update check — the cached app is still fully ready.
      if (await hasActiveServiceWorker()) {
        markReady(false);
        return;
      }
      emit({
        status: 'error',
        error: err instanceof Error ? err.message : String(err),
      });
    },
  });
}
