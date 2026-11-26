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
  'manifest.json': { version: 1, built: '2026-11-24', songs: 2, soundtracks: 6, composers: 2 },
  'y/mi.json': [['Michael Jackson', 'Billie Jean', 1982], ['Michael Jackson', 'Beat It', 1982]],
  's/go.json': [
    ['Gothic II', 'Kai Rosenkranz', 2002, ['The Harbor']],
    ['Gothic', 'Kai Rosenkranz', 2001, ['Main Theme', 'The Old Camp']],
    ['Gothic Remake OST', 'Kai Rosenkranz', 2026, ['Daylight over the Ring']],
  ],
  's/cy.json': [
    ['Cyberpunk 2077: Original Score', 'Marcin Przybyłowicz, P.T. Adamczyk & Paul Leonard-Morgan', 2020, ['V', 'The Rebel Path']],
    ['Cyberpunk 2077: Original Score 2.0', 'Marcin Przybyłowicz, P.T. Adamczyk & Paul Leonard-Morgan', 2022, ['The Rebel Path (Cello mix)']],
    ['Cyberpunk 2077: Radio, Vol. 1', 'Various Artists', 2020, ['Night City']],
  ],
  'c/ka.json': { 'Kai Rosenkranz': [['Gothic II', 2002], ['Gothic', 2001], ['Risen', 2009]] },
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
  it('looks up years, tolerating remaster and soundtrack suffixes', async () => {
    const { localYear } = await import('../src/sources/mbLocal');
    expect(await localYear('Michael Jackson', 'Billie Jean - 2008 Remaster')).toBe(1982);
    expect(await localYear('Michael Jackson', 'Billie Jean (From "Moonwalker" Soundtrack)')).toBe(1982);
    expect(await localYear('Michael Jackson', 'Billie Jean - From "Moonwalker"')).toBe(1982);
    expect(await localYear('Michael Jackson', 'Thriller')).toBeNull();
  });
  it('resolves soundtrack track years from offline s/ and c/ shards without misdating Various Artists compilations', async () => {
    const { localSoundtrackYear } = await import('../src/sources/mbLocal');
    // Direct composer + track match in s/ shard (ignores 2026 Remake OST).
    expect(await localSoundtrackYear('Kai Rosenkranz', 'The Old Camp (From "Gothic" Soundtrack)', { work: 'Gothic' })).toBe(2001);
    // Co-composed soundtrack matches 2nd credited composer and picks earliest release (2020 over 2022).
    expect(
      await localSoundtrackYear('P.T. Adamczyk', 'The Rebel Path', {
        album: 'Cyberpunk 2077 (Original Score)',
      }),
    ).toBe(2020);
    // Never trusts Various Artists compilations for arbitrary pop artists (avoids misdating licensed classics).
    expect(
      await localSoundtrackYear('Some Pop Band', 'Night City', {
        work: 'Cyberpunk 2077',
        album: 'Cyberpunk 2077: Radio, Vol. 1',
      }),
    ).toBeNull();
    // Falls back to c/ composer shard when s/ doesn't have the work.
    expect(await localSoundtrackYear('Kai Rosenkranz', 'Harbor Town', { work: 'Risen' })).toBe(2009);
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
    expect(c?.albums.map((a) => a.title)).toEqual(['Gothic', 'Gothic II', 'Risen']);
  });
});
