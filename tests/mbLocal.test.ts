import { beforeAll, describe, expect, it, vi } from 'vitest';

// Same strings as checked against shard_of() in scripts/build-mb-index.py.
const VECTORS: [string, string][] = [
  ['Kai Rosenkranz', 'ka'],
  ['The Beatles', 'be'],
  ['Łzy', 'lz'],
  ['ゼルダの伝説', 'x59'],
  ['Кино', 'x15'],
  ['a-ha', 'ah'],
  ['2Pac', '2p'],
  ['A', 'a_'],
  ['  ', '__'],
];

const FILES: Record<string, unknown> = {
  'manifest.json': { version: 1, built: '2026-11-24', songs: 2, soundtracks: 3, composers: 1 },
  'y/mi.json': [['Michael Jackson', 'Billie Jean', 1982], ['Michael Jackson', 'Beat It', 1982]],
  's/go.json': [
    ['Gothic II', 'Kai Rosenkranz', 2002, ['The Harbor']],
    ['Gothic', 'Kai Rosenkranz', 2001, ['Main Theme', 'The Old Camp']],
    ['Gothic Remake OST', 'Kai Rosenkranz', 2026, ['Daylight over the Ring']],
  ],
  'c/ka.json': { 'Kai Rosenkranz': [['Gothic II', 2002], ['Gothic', 2001]] },
};

beforeAll(() => {
  vi.stubGlobal('fetch', async (url: string) => {
    const path = String(url).replace(/^.*mbdata\//, '');
    const body = FILES[path];
    return body
      ? new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
      : new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } });
  });
});

describe('offline MusicBrainz index', () => {
  it('shards names exactly like the Python builder', async () => {
    const { shardOf } = await import('../src/sources/mbLocal');
    for (const [s, k] of VECTORS) expect(shardOf(s)).toBe(k);
  });
  it('looks up years, tolerating remaster suffixes', async () => {
    const { localYear } = await import('../src/sources/mbLocal');
    expect(await localYear('Michael Jackson', 'Billie Jean - 2008 Remaster')).toBe(1982);
    expect(await localYear('Michael Jackson', 'Thriller')).toBeNull();
  });
  it('finds the exact soundtrack, not a sequel or remake', async () => {
    const { localSoundtrack } = await import('../src/sources/mbLocal');
    const st = await localSoundtrack('Gothic', ['Kai Rosenkranz']);
    expect(st?.title).toBe('Gothic');
    expect(st?.year).toBe(2001);
    expect(st?.tracks.map((t) => t.title)).toEqual(['Main Theme', 'The Old Camp']);
    expect((await localSoundtrack('Gothic Remake', []))?.title).toBe('Gothic Remake OST');
  });
  it("lists a composer's soundtracks oldest first", async () => {
    const { localComposer } = await import('../src/sources/mbLocal');
    const c = await localComposer('Kai Rosenkranz');
    expect(c?.albums.map((a) => a.title)).toEqual(['Gothic', 'Gothic II']);
  });
});
