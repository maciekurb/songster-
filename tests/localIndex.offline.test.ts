import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  configureLocalIndex,
  fetchLocalIndexJson,
  isLocalHostUnreachable,
  resetLocalHostState,
  shardIndex,
} from '../src/sources/localIndex';
import { localYear, mbIndex, resetMbLocalCache } from '../src/sources/mbLocal';

describe('local static index resilience when hosting server is unreachable', () => {
  beforeEach(() => {
    resetMbLocalCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    resetMbLocalCache();
    vi.unstubAllGlobals();
  });

  it('opens the host circuit breaker on network error and skips doomed fetches while falling back to live MusicBrainz', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      const s = String(url);
      calls.push(s);
      if (s.startsWith('https://musicbrainz.org/ws/2/recording')) {
        return new Response(
          JSON.stringify({
            recordings: [
              { title: 'Take On Me', 'first-release-date': '1984-10-19', 'artist-credit': [{ name: 'a-ha' }] },
              { title: 'Take On Me', 'first-release-date': '1985-04-05', 'artist-credit': [{ name: 'a-ha' }] },
            ],
          }),
          { headers: { 'content-type': 'application/json' } },
        );
      }
      throw new TypeError('Failed to fetch');
    });

    const { firstReleaseYears } = await import('../src/sources/musicbrainz');
    const years = await firstReleaseYears([
      { artist: 'a-ha', title: 'Take On Me' },
      { artist: 'Nirvana', title: 'Smells Like Teen Spirit' },
    ]);

    expect(isLocalHostUnreachable()).toBe(true);
    // Only the initial probe to mbdata/manifest.json should hit fetch(); subsequent tracks skip immediately.
    const localCalls = calls.filter((u) => u.includes('mbdata/'));
    expect(localCalls.length).toBeLessThanOrEqual(2);
    expect(years[0]).toBe(1984);
  });

  it('times out fast when the hosting server silently drops packets instead of hanging', async () => {
    configureLocalIndex({ timeoutMs: 60, cooldownMs: 5000 });
    vi.stubGlobal('fetch', (_url: string, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    });

    const t0 = Date.now();
    const res = await fetchLocalIndexJson('./mbdata/manifest.json');
    const elapsed = Date.now() - t0;

    expect(res).toEqual({ status: 'unreachable' });
    expect(isLocalHostUnreachable()).toBe(true);
    expect(elapsed).toBeLessThan(1000);
  });

  it('still serves already-cached shards from Cache Storage even while hosting server is unreachable', async () => {
    configureLocalIndex({ timeoutMs: 50, cooldownMs: 10_000 });
    const cacheEntries = new Map<string, Response>([
      [
        'mbdata/manifest.json',
        new Response(
          JSON.stringify({ version: 2, built: '2026-11-26', songs: 1, yBuckets: 2048, soundtracks: 0, composers: 0 }),
          { headers: { 'content-type': 'application/json' } },
        ),
      ],
      [
        'mbdata/y/2d3.json',
        new Response(JSON.stringify({ 'michael jackson': { 'billie jean': 1982 } }), {
          headers: { 'content-type': 'application/json' },
        }),
      ],
    ]);

    vi.stubGlobal('caches', {
      match: async (req: string) => {
        const key = String(req).replace(/^\.?\/+/, '');
        const hit = cacheEntries.get(key);
        return hit ? hit.clone() : undefined;
      },
    });
    const fetchSpy = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', fetchSpy);

    // First call triggers network failure -> opens circuit breaker -> falls back to Cache Storage.
    const m = await mbIndex();
    expect(m?.version).toBe(2);
    expect(isLocalHostUnreachable()).toBe(true);

    // Cached shard hits Cache Storage directly with zero extra network calls.
    const callsBefore = fetchSpy.mock.calls.length;
    expect(await localYear('Michael Jackson', 'Billie Jean')).toBe(1982);
    expect(fetchSpy.mock.calls.length).toBe(callsBefore);

    // Uncached shard returns null immediately with zero extra network calls.
    expect(await localYear('Daft Punk', 'Get Lucky')).toBeNull();
    expect(fetchSpy.mock.calls.length).toBe(callsBefore);
  });

  it('recovers automatically once the hosting server becomes reachable again after cooldown', async () => {
    configureLocalIndex({ timeoutMs: 50, cooldownMs: 25 });
    let serverUp = false;
    vi.stubGlobal('fetch', async (url: string) => {
      if (!serverUp) throw new TypeError('Failed to fetch');
      if (String(url).endsWith('manifest.json')) {
        return new Response(JSON.stringify({ version: 1, built: '2026-11-26', count: 1 }), {
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ tt0111161: { v: 2900000 } }), {
        headers: { 'content-type': 'application/json' },
      });
    });

    const idx = shardIndex<{ v: number }>('imdb');
    // Server down: returns null/undefined without permanently poisoning manifest cache.
    expect(await idx.manifest()).toBeNull();
    expect(await idx.get('61', 'tt0111161')).toBeUndefined();

    // Server comes back after cooldown.
    serverUp = true;
    await new Promise((r) => setTimeout(r, 40));

    expect((await idx.manifest())?.version).toBe(1);
    expect(await idx.get('61', 'tt0111161')).toEqual({ v: 2900000 });
  });

  it('treats HTML SPA fallbacks as missing without tripping the unreachable-host breaker', async () => {
    vi.stubGlobal('fetch', async () => new Response('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } }));
    const res = await fetchLocalIndexJson('./imdb/manifest.json');
    expect(res).toEqual({ status: 'missing' });
    expect(isLocalHostUnreachable()).toBe(false);
  });
});
