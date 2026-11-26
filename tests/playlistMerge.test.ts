import { beforeEach, describe, expect, it, vi } from 'vitest';
import { extractWorkFromTrack, fuzzyScore } from '../src/lib/normalize';
import type { DzTrack } from '../src/sources/deezer';

const makeTrack = (id: number, artist: string, title: string, rank: number, releaseDate = '2015-01-01', preview = `https://cdn/${id}`, albumTitle = 'Album'): DzTrack => ({
  id,
  title,
  preview,
  rank,
  artist: { id: id * 10, name: artist },
  album: { id: id * 100, title: albumTitle, release_date: releaseDate, cover_medium: `https://img/${id}` },
});

const PLAYLISTS: Record<number, DzTrack[]> = {
  101: [
    makeTrack(1, 'Jeremy Soule', 'Dragonborn', 300_000, '2011-11-11', 'https://cdn/1', 'The Elder Scrolls V: Skyrim (Original Game Soundtrack)'),
    makeTrack(2, 'C418', 'Sweden', 250_000, '2011-03-04', 'https://cdn/2', 'Minecraft - Volume Alpha'),
    makeTrack(3, 'Jeremy Soule', 'Secunda', 200_000, '2011-11-11', 'https://cdn/3', 'The Elder Scrolls V: Skyrim (Original Game Soundtrack)'),
  ],
  202: [
    makeTrack(4, 'Smash Mouth', 'All Star', 950_000, '2020-01-01', 'https://cdn/4', 'Astro Lounge'), // remaster date in Deezer, true year 1999 in MB
    makeTrack(5, 'Hans Zimmer', 'Time', 800_000, '2010-07-16', 'https://cdn/5', 'Inception (Music from the Motion Picture)'),
    makeTrack(6, 'No Preview Artist', 'Silent Track', 999_999, '2010-01-01', ''),
  ],
  303: [
    makeTrack(7, 'KANA-BOON', 'Silhouette', 700_000, '2014-11-26', 'https://cdn/7', 'TIME'),
    makeTrack(8, 'Linked Horizon', 'Guren no Yumiya', 600_000, '2013-07-10', 'https://cdn/8', 'Attack on Titan Original Soundtrack'),
    makeTrack(9, 'Hans Zimmer', 'Time', 820_000, '2010-07-16', 'https://cdn/9', 'Inception (Music from the Motion Picture)'), // duplicate shared across playlists 202 + 303
  ],
  404: Array.from({ length: 320 }, (_, i) =>
    makeTrack(
      1000 + i,
      `Artist ${i + 1}`,
      `Mega Hit ${i + 1}`,
      500_000 - i,
      i < 280 ? '2005-06-01' : '1995-06-01',
      `https://cdn/${1000 + i}`,
      `Album ${i + 1}`,
    ),
  ),
};

const playlistTrackCalls: { id: number; max?: number }[] = [];

const MB_YEARS: Record<string, number> = {
  'smash mouth|all star': 1999,
  'hans zimmer|time': 2010,
  'jeremy soule|dragonborn': 2011,
  'c418|sweden': 2011,
  'kana-boon|silhouette': 2014,
  'linked horizon|guren no yumiya': 2013,
};

let savedTracks: { id: string; artist: string; title: string; work?: string; year: number | null; yearSource: string | null }[] = [];

vi.mock('../src/db/schema', async (orig) => {
  const real = await orig<typeof import('../src/db/schema')>();
  const table = () => ({
    bulkGet: async (ids: string[]) => ids.map(() => undefined),
    bulkPut: async (rows: typeof savedTracks) => {
      savedTracks = rows;
    },
    put: async () => {},
    add: async () => 42,
    orderBy: () => ({ reverse: () => ({ offset: () => ({ primaryKeys: async () => [] }) }) }),
    bulkDelete: async () => {},
  });
  return { ...real, db: { tracks: table(), categories: table(), buildLogs: table(), cache: table() } };
});

vi.mock('../src/sources/deezer', () => ({
  playlistTracks: async (id: number, max?: number) => {
    playlistTrackCalls.push({ id, max });
    return PLAYLISTS[id] ?? [];
  },
  getTrack: async () => null,
}));

vi.mock('../src/sources/musicbrainz', () => ({
  firstReleaseYears: async (items: { artist: string; title: string }[]) =>
    items.map((it) => MB_YEARS[`${it.artist.toLowerCase()}|${it.title.toLowerCase()}`] ?? null),
}));

vi.mock('../src/sources/mbLocal', () => ({
  localSoundtrackMatch: async () => undefined,
  isKnownComposer: async () => false,
}));

vi.mock('../src/search/wikidata', () => ({
  findSongWork: async () => null,
  lookupWorkReleaseYear: async () => null,
}));

const { importDeezerPlaylists, mergePlaylistTracks } = await import('../src/pipeline');

beforeEach(() => {
  savedTracks = [];
  playlistTrackCalls.length = 0;
});

describe('human-curated playlist merge', () => {
  it('deduplicates, promotes multi-playlist consensus hits, balances across playlists, and skips tracks without previews', () => {
    const merged = mergePlaylistTracks(
      [
        { label: 'Games', tracks: PLAYLISTS[101] },
        { label: 'Movies', tracks: PLAYLISTS[202] },
        { label: 'Anime', tracks: PLAYLISTS[303] },
      ],
      { onePerArtist: true, limit: 6 },
    );

    // Track without preview is excluded.
    expect(merged.some((m) => m.track.title === 'Silent Track')).toBe(false);
    // "Time" appeared in both Movies and Anime → promoted first with hits=2 and higher-ranked copy.
    expect(merged[0]).toMatchObject({ hits: 2, playlists: ['Movies', 'Anime'] });
    expect(merged[0].track).toMatchObject({ title: 'Time', rank: 820_000 });
    // Round-robin interleaving ensures Games ("Dragonborn") isn't drowned out by higher-rank pop tracks.
    expect(merged.slice(1, 4).map((m) => m.track.title)).toEqual(['Dragonborn', 'All Star', 'Silhouette']);
    // onePerArtist=true drops Jeremy Soule's second track ("Secunda").
    expect(merged.some((m) => m.track.title === 'Secunda')).toBe(false);
  });

  it('imports merged playlists, resolves true MusicBrainz years, and filters by original year range', async () => {
    const { category, logId } = await importDeezerPlaylists(
      [
        { id: 101, title: 'Games' },
        { id: 202, title: 'Movies' },
        { id: 303, title: 'Anime' },
      ],
      '90s Kids Mix',
      { target: 20, onePerArtist: true, yearFrom: 2001, yearTo: 2014 },
    );

    expect(logId).toBe(42);
    expect(category.name).toBe('90s Kids Mix');
    expect(category.query).toBe('deezer:101,202,303');
    // "All Star" had Deezer remaster date 2020, but MusicBrainz resolved it to 1999 → dropped by 2001–2014 filter!
    expect(savedTracks.some((t) => t.title === 'All Star')).toBe(false);
    expect(savedTracks.map((t) => t.title)).toEqual(['Time', 'Dragonborn', 'Silhouette', 'Sweden', 'Guren no Yumiya']);
    expect(savedTracks.every((t) => t.year! >= 2001 && t.year! <= 2014 && t.yearSource === 'musicbrainz')).toBe(true);
    // Automatically extracts underlined game/movie/anime work titles from soundtrack albums.
    expect(savedTracks.find((t) => t.title === 'Dragonborn')?.work).toBe('The Elder Scrolls V: Skyrim');
    expect(savedTracks.find((t) => t.title === 'Time')?.work).toBe('Inception');
    expect(savedTracks.find((t) => t.title === 'Guren no Yumiya')?.work).toBe('Attack on Titan');
    expect(savedTracks.find((t) => t.title === 'Silhouette')?.work).toBeUndefined();
  });

  it('imports all playable tracks from a large playlist (>250) when target is null', async () => {
    const { category } = await importDeezerPlaylists(
      [{ id: 404, title: 'Mega 320' }],
      'Mega 320',
      { target: null, onePerArtist: true },
    );

    expect(playlistTrackCalls).toEqual([{ id: 404, max: Infinity }]);
    expect(category.trackIds).toHaveLength(320);
    expect(savedTracks).toHaveLength(320);
  });

  it('imports all matching tracks (>250) when target is null with a year filter', async () => {
    const { category } = await importDeezerPlaylists(
      [{ id: 404, title: 'Mega 320' }],
      'Mega 2000s',
      { target: null, onePerArtist: true, yearFrom: 2000, yearTo: 2009 },
    );

    expect(category.trackIds).toHaveLength(280);
    expect(savedTracks).toHaveLength(280);
  });

  it('extracts work titles cleanly and ignores generic compilations', () => {
    expect(extractWorkFromTrack('Geralt of Rivia', 'The Witcher 3: Wild Hunt (Original Game Soundtrack)')).toBe('The Witcher 3: Wild Hunt');
    expect(extractWorkFromTrack('Let It Go (From "Frozen"/Soundtrack Version)', 'Frozen')).toBe('Frozen');
    expect(extractWorkFromTrack('My Heart Will Go On (From the Motion Picture "Titanic")', "Let's Talk About Love")).toBe('Titanic');
    expect(extractWorkFromTrack('Main Title (Theme from Star Wars)', 'Greatest Movie Themes')).toBe('Star Wars');
    expect(extractWorkFromTrack('Main Theme', 'Best Video Game Soundtracks')).toBeUndefined();
    expect(extractWorkFromTrack('Billie Jean', 'Thriller')).toBeUndefined();
  });

  it('fuzzy-matches queries with typos and diacritics', () => {
    const hay = "The Witcher 3: Wild Hunt · Baldur's Gate 3 · Cyberpunk 2077 · Diablo II · Need for Speed";
    expect(fuzzyScore('witchr', hay)).toBeGreaterThan(0.7);
    expect(fuzzyScore('cybepunk', hay)).toBeGreaterThan(0.7);
    expect(fuzzyScore('baldurs gate', hay)).toBe(1);
    expect(fuzzyScore('need for speed', hay)).toBe(1);
    expect(fuzzyScore('taylor swift', hay)).toBe(0);
  });
});
