/**
 * Reader for small static JSON indexes in public/<name>/ (built by scripts/build-*-index.py):
 * a manifest.json plus shards <xx>.json, each a map from id to a compact row. Shards are fetched
 * on demand and kept in memory (and by the service worker). `undefined` = index not installed.
 *
 * Resilient when the hosting server is unreachable:
 * - Fast timeout (2.5 s) so dead LAN / unreachable servers never stall deck building.
 * - Circuit breaker (30 s) after a network error or timeout: while open, reads directly from
 *   browser Cache Storage (`caches.match`) so already-cached shards still hit in <1 ms while
 *   uncached shards return immediately and let callers fall back to live APIs.
 * - Unreachable failures are never permanently memoized, so local shards resume automatically
 *   when the hosting server becomes reachable again.
 */
export interface IndexManifest {
  version: number;
  built: string;
  count: number;
}

export type LocalFetchResult<T> =
  | { status: 'ok'; data: T }
  | { status: 'missing' }
  | { status: 'unreachable' };

const DEFAULT_TIMEOUT_MS = 2500;
const DEFAULT_COOLDOWN_MS = 30_000;

let timeoutMs = DEFAULT_TIMEOUT_MS;
let cooldownMs = DEFAULT_COOLDOWN_MS;
let hostUnreachableUntil = 0;

export function isLocalHostUnreachable(): boolean {
  return Date.now() < hostUnreachableUntil;
}

export function resetLocalHostState(): void {
  hostUnreachableUntil = 0;
  timeoutMs = DEFAULT_TIMEOUT_MS;
  cooldownMs = DEFAULT_COOLDOWN_MS;
}

export function configureLocalIndex(opts: { timeoutMs?: number; cooldownMs?: number }): void {
  if (typeof opts.timeoutMs === 'number') timeoutMs = opts.timeoutMs;
  if (typeof opts.cooldownMs === 'number') cooldownMs = opts.cooldownMs;
}

async function parseJsonResponse<T>(res: Response): Promise<T | null> {
  // The dev server / SPA fallback answers missing files with index.html (200 text/html).
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return null;
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function matchCachedJson<T>(url: string): Promise<T | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const resolved = typeof location !== 'undefined' ? new URL(url, location.href).href : url;
    const hit = await caches.match(resolved);
    if (!hit) return null;
    return await parseJsonResponse<T>(hit);
  } catch {
    return null;
  }
}

/**
 * Fetch a same-origin static JSON index file with Cache Storage fast-path,
 * bounded timeout, and an automatic host-unreachable circuit breaker.
 */
export async function fetchLocalIndexJson<T>(url: string): Promise<LocalFetchResult<T>> {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (offline || isLocalHostUnreachable()) {
    const cached = await matchCachedJson<T>(url);
    return cached !== null ? { status: 'ok', data: cached } : { status: 'unreachable' };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    const data = await parseJsonResponse<T>(res);
    return data !== null ? { status: 'ok', data } : { status: 'missing' };
  } catch {
    hostUnreachableUntil = Date.now() + cooldownMs;
    const cached = await matchCachedJson<T>(url);
    return cached !== null ? { status: 'ok', data: cached } : { status: 'unreachable' };
  } finally {
    clearTimeout(timer);
  }
}

export function shardIndex<Row>(name: string) {
  const base = `${import.meta.env?.BASE_URL ?? './'}${name}`;
  let manifestP: Promise<IndexManifest | null> | null = null;
  const shards = new Map<string, Promise<Record<string, Row> | null>>();
  return {
    manifest(): Promise<IndexManifest | null> {
      if (!manifestP) {
        const p = fetchLocalIndexJson<IndexManifest>(`${base}/manifest.json`).then((res) => {
          if (res.status === 'unreachable') {
            if (manifestP === p) manifestP = null;
            return null;
          }
          return res.status === 'ok' && res.data.version === 1 ? res.data : null;
        });
        manifestP = p;
      }
      return manifestP;
    },
    /** The row for `id` in shard `shard`: Row, null (not in the index), undefined (no index). */
    async get(shard: string, id: string): Promise<Row | null | undefined> {
      if (!(await this.manifest())) return undefined;
      if (!shards.has(shard)) {
        const p = fetchLocalIndexJson<Record<string, Row>>(`${base}/${shard}.json`).then((res) => {
          if (res.status === 'unreachable') {
            if (shards.get(shard) === p) shards.delete(shard);
            return null;
          }
          return res.status === 'ok' ? res.data : null;
        });
        shards.set(shard, p);
      }
      const data = await shards.get(shard)!;
      return data?.[id] ?? null;
    },
    reset(): void {
      manifestP = null;
      shards.clear();
    },
  };
}
