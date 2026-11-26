import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Exact outputs from scripts/build-mb-index.py: [raw, artist_key, y_shard(2048), shard_of]
const ARTIST_VECTORS: [string, string, string, string][] = [
  ['Michael Jackson', 'michael jackson', '2d3', 'mi'],
  ['The Beatles', 'beatles', '41b', 'be'],
  ['Daft Punk feat. Pharrell Williams', 'daft punk', '0dc', 'da'],
  ['Queen & David Bowie', 'queen', '0c9', 'qu'],
  ['Łzy', 'lzy', '66e', 'lz'],
  ['Dawid Podsiadło', 'dawid podsiadlo', '36d', 'da'],
  ['Beyoncé', 'beyonce', '13e', 'be'],
  ['a-ha', 'a ha', '0df', 'ah'],
  ['2Pac', '2pac', '25b', '2p'],
  ['AC/DC', 'ac dc', '28e', 'ac'],
  ['Кино', 'кино', '35a', 'x15'],
  ['宇多田ヒカル', '宇多田ヒカル', '592', 'x54'],
  ['ゼルダの伝説', 'ゼルダの伝説', '7c4', 'x59'],
  ['A', 'a', '12c', 'a_'],
  ['  ', '', '5c5', '__'],
];

// Exact outputs from scripts/build-mb-index.py: [raw, title_key]
const TITLE_VECTORS: [string, string][] = [
  ['Billie Jean - 2008 Remaster', 'billie jean'],
  ['Billie Jean (From "Moonwalker" Soundtrack)', 'billie jean'],
  ['Billie Jean - From "Moonwalker"', 'billie jean'],
  ['Bohemian Rhapsody - Remastered 2011', 'bohemian rhapsody'],
  ['Группа крови', 'группа крови'],
  ['紅蓮華', '紅蓮華'],
  ['constructor', 'constructor'],
  ['toString', 'tostring'],
];

const FILES: Record<string, unknown> = {
  'manifest.json': { version: 2, built: '2026-11-26', songs: 4, minCount: 2, yBuckets: 2048, soundtracks: 6, composers: 2 },
  'y/2d3.json': { 'michael jackson': { 'billie jean': 1982, 'beat it': 1982 } },
  'y/0dc.json': { 'daft punk': { 'get lucky': 2013 } },
  'y/35a.json': { 'кино': { 'группа крови': 1988 } },
  'y/75e.json': { 'john williams': { 'main title': 1975 } },
  's/go.json': [
    ['Gothic II', 'Kai Rosenkranz', 2002, ['The Harbor']],
    ['Gothic', 'Kai Rosenkranz', 2001, ['Main Theme', 'The Old Camp']],
    ['Gothic Remake OST', 'Kai Rosenkranz', 2026, ['Daylight over the Ring']],
  ],
  's/st.json': [
    ['Star Wars (Original Motion Picture Soundtrack)', 'John Williams', 1977, ['Main Title', 'Imperial Attack']],
  ],
  's/mi.json': [
    ['Minecraft - Volume Alpha', 'C418', 2011, ['Sweden', 'Subwoofer Lullaby']],
  ],
  's/cy.json': [
    ['Cyberpunk 2077: Original Score', 'Marcin Przybyłowicz, P.T. Adamczyk & Paul Leonard-Morgan', 2020, ['V', 'The Rebel Path']],
    ['Cyberpunk 2077: Original Score 2.0', 'Marcin Przybyłowicz, P.T. Adamczyk & Paul Leonard-Morgan', 2022, ['The Rebel Path (Cello mix)']],
    ['Cyberpunk 2077: Radio, Vol. 1', 'Various Artists', 2020, ['Night City']],
  ],
  'c/ka.json': { 'Kai Rosenkranz': [['Gothic II', 2002], ['Gothic', 2001], ['Risen', 2009]] },
};

const fetchedUrls: string[] = [];

beforeAll(() => {
  vi.stubGlobal('fetch', async (url: string) => {
    const s = String(url);
    fetchedUrls.push(s);
    if (s.startsWith('https://musicbrainz.org/ws/2/recording')) {
      return new Response(
        JSON.stringify({
          recordings: [
            { title: 'Indie Single', 'first-release-date': '2024-05-10', 'artist-credit': [{ name: 'Niche Band' }] },
            { title: 'Indie Single', 'first-release-date': '2024-06-01', 'artist-credit': [{ name: 'Niche Band' }] },
          ],
        }),
        { headers: { 'content-type': 'application/json' } },
      );
    }
    const path = s.replace(/^.*mbdata\//, '');
    const body = FILES[path];
    return body
      ? new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
      : new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } });
  });
});

beforeEach(async () => {
  fetchedUrls.length = 0;
  const { resetMbLocalCache } = await import('../src/sources/mbLocal');
  resetMbLocalCache();
});

describe('local MusicBrainz database (v2 grouped hash shards)', () => {
  it('matches Python builder keys, FNV-1a buckets, and prefix shards byte-for-byte', async () => {
    const { artistKey, titleKey, yShardOf, shardOf } = await import('../src/sources/mbLocal');
    for (const [raw, akey, yshard, pshard] of ARTIST_VECTORS) {
      expect(artistKey(raw)).toBe(akey);
      expect(yShardOf(raw, 2048)).toBe(yshard);
      expect(shardOf(raw)).toBe(pshard);
    }
    for (const [raw, tkey] of TITLE_VECTORS) {
      expect(titleKey(raw)).toBe(tkey);
    }
  });

  it('looks up years across remasters, soundtrack suffixes, featured artists, and non-Latin scripts', async () => {
    const { localYear } = await import('../src/sources/mbLocal');
    expect(await localYear('Michael Jackson', 'Billie Jean - 2008 Remaster')).toBe(1982);
    expect(await localYear('Michael Jackson', 'Billie Jean (From "Moonwalker" Soundtrack)')).toBe(1982);
    expect(await localYear('Michael Jackson', 'Billie Jean - From "Moonwalker"')).toBe(1982);
    expect(await localYear('Daft Punk feat. Pharrell Williams', 'Get Lucky (Radio Edit)')).toBe(2013);
    expect(await localYear('Кино', 'Группа крови')).toBe(1988);
    expect(await localYear('Michael Jackson', 'Thriller')).toBeNull();
    // Prototype-safety: Object.prototype keys must never match.
    expect(await localYear('Michael Jackson', 'constructor')).toBeNull();
    expect(await localYear('Michael Jackson', 'toString')).toBeNull();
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

  it('resolves local hits without hitting musicbrainz.org, and falls back to live API only for missing tracks', async () => {
    const { firstReleaseYears } = await import('../src/sources/musicbrainz');
    // All local hits → zero live MusicBrainz API calls.
    const localOnly = await firstReleaseYears([
      { artist: 'Michael Jackson', title: 'Billie Jean' },
      { artist: 'Kai Rosenkranz', title: 'The Old Camp', work: 'Gothic' },
    ]);
    expect(localOnly).toEqual([1982, 2001]);
    expect(fetchedUrls.some((u) => u.includes('musicbrainz.org'))).toBe(false);

    // Track missing from local shards → falls back to live MusicBrainz API.
    const mixed = await firstReleaseYears([
      { artist: 'Michael Jackson', title: 'Beat It' },
      { artist: 'Niche Band', title: 'Indie Single' },
    ]);
    expect(mixed).toEqual([1982, 2024]);
    const apiCalls = fetchedUrls.filter((u) => u.includes('musicbrainz.org'));
    expect(apiCalls).toHaveLength(1);
    expect(apiCalls[0]).toContain('Indie%20Single');
  });

  it('prevents generic score title collisions across works and detects works from non-OST album titles', async () => {
    const { localSoundtrackMatch, yShardOf } = await import('../src/sources/mbLocal');
    const { firstReleaseYears } = await import('../src/sources/musicbrainz');
    // Put John Williams' y/ shard under its real FNV-1a bucket so the collision test exercises y/.
    FILES[`y/${yShardOf('John Williams', 2048)}.json`] = { 'john williams': { 'main title': 1975 } };

    // "Main Title" on Star Wars must resolve to 1977 from s/, NOT 1975 (Jaws) from y/!
    const [starWarsYear] = await firstReleaseYears([
      { artist: 'John Williams', title: 'Main Title', album: 'Star Wars' },
    ]);
    expect(starWarsYear).toBe(1977);
    expect(fetchedUrls.some((u) => u.includes('musicbrainz.org'))).toBe(false);

    // Album without "Soundtrack"/"OST" in its name ("Minecraft - Volume Alpha") still detects work "Minecraft".
    const mc = await localSoundtrackMatch('C418', 'Sweden', { album: 'Minecraft - Volume Alpha' });
    expect(mc).toMatchObject({ work: 'Minecraft', year: 2011, matchedBy: 'album+track' });

    // Reverse composer lookup finds unambiguous work even from a generic compilation album.
    const rev = await localSoundtrackMatch('Kai Rosenkranz', 'The Old Camp', { album: 'Best RPG Music' });
    expect(rev).toMatchObject({ work: 'Gothic', year: 2001, matchedBy: 'composer-tracklist' });

    // Reverse composer lookup refuses generic score titles without album/work context.
    expect(await localSoundtrackMatch('Kai Rosenkranz', 'Main Theme', { album: 'Best RPG Music' })).toBeNull();

    // Various Artists compilation is flagged so callers don't stamp `work` on licensed pop tracks.
    const va = await localSoundtrackMatch('Some Pop Band', 'Night City', { album: 'Cyberpunk 2077: Radio, Vol. 1' });
    expect(va).toMatchObject({ variousArtists: true, year: null });
  });
});
