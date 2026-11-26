/**
 * End-to-end deterministic pipeline runs with fake data sources (no network, no IndexedDB, zero AI).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../src/db/schema';

interface W { qid: string; title: string; year: number | null; composers: string[]; views: number; type: 'video game' | 'film' }
const WORKS: W[] = [
  { qid: 'Q1', title: 'Mass Effect', year: 2007, composers: ['Jack Wall'], views: 900, type: 'video game' },
  { qid: 'Q2', title: 'The Witcher 3: Wild Hunt', year: 2015, composers: ['Marcin Przybyłowicz'], views: 5000, type: 'video game' },
  { qid: 'Q3', title: "Baldur's Gate 3", year: 2023, composers: ['Borislav Slavov'], views: 4000, type: 'video game' },
  { qid: 'Q4', title: 'Cyberpunk 2077', year: 2020, composers: ['Marcin Przybyłowicz'], views: 3000, type: 'video game' },
  { qid: 'Q5', title: 'Skyrim', year: 2011, composers: ['Jeremy Soule'], views: 2000, type: 'video game' },
  { qid: 'Q10', title: 'Halloween', year: 1978, composers: ['John Carpenter'], views: 3000, type: 'film' },
  { qid: 'Q11', title: 'The Shining', year: 1980, composers: ['Wendy Carlos'], views: 2500, type: 'film' },
  { qid: 'Q12', title: 'A Nightmare on Elm Street', year: 1984, composers: ['Charles Bernstein'], views: 2000, type: 'film' },
  { qid: 'Q13', title: 'Scream', year: 1996, composers: ['Marco Beltrami'], views: 1800, type: 'film' },
  { qid: 'Q14', title: 'The Thing', year: 1982, composers: ['Ennio Morricone'], views: 1500, type: 'film' },
  { qid: 'Q15', title: 'Mystery Horror', year: null, composers: ['Nobody Known'], views: 9000, type: 'film' },
];
const ARTISTS = [
  { qid: 'A1', name: 'Taco Hemingway', fans: 900_000 },
  { qid: 'A2', name: 'Quebonafide', fans: 800_000 },
  { qid: 'A3', name: 'Paktofonika', fans: 400_000 },
  { qid: 'A4', name: 'Sokół', fans: 300_000 },
];
let nextId = 1000;
const track = (artist: string, artistId: number, title: string, rank: number, album?: { id: number; title: string; release_date: string }) => ({
  id: nextId++,
  title,
  preview: `https://cdn/preview/${nextId}`,
  rank,
  artist: { id: artistId, name: artist },
  album: album ?? { id: nextId, title: 'Album', release_date: '2019-01-01' },
});
const workTracks = (w: W) => {
  const album = { id: Number(w.qid.slice(1)) * 10, title: `${w.title} (Original ${w.type === 'film' ? 'Motion Picture' : 'Game'} Soundtrack)`, release_date: `${w.year ?? 2000}-01-01` };
  return [
    track(w.composers[0], 1, `${w.title} Battle`, 900, album),
    track(w.composers[0], 1, `${w.title} Main Theme`, 500, album),
    ...Array.from({ length: 8 }, (_, i) => track(w.composers[0], 1, `${w.title} Cue ${i + 1}`, 100 - i, album)),
  ];
};
const calls = { searchWiki: [] as { q: string; lang: string }[], albums: [] as string[] };

vi.mock('../src/db/schema', async (orig) => {
  const real = await orig<typeof import('../src/db/schema')>();
  const table = () => ({ bulkGet: async (ids: string[]) => ids.map(() => undefined), bulkPut: async () => {}, put: async () => {}, add: async () => 1, orderBy: () => ({ reverse: () => ({ offset: () => ({ primaryKeys: async () => [] }) }) }), bulkDelete: async () => {} });
  return { ...real, db: { tracks: table(), categories: table(), buildLogs: table(), cache: table() }, cached: (_k: string, _t: number, fn: () => unknown) => fn(), getSettings: async () => real.DEFAULT_SETTINGS };
});
vi.mock('../src/search/wikidata', () => ({
  PLATFORM_PC: 'Q1406',
  RateLimited: class extends Error {},
  findEntity: async (label: string) => (/poland/i.test(label) ? { id: 'Q36', label } : { id: `G:${label}`, label, description: 'music genre' }),
  findDeveloper: async () => null,
  findFranchise: async () => null,
  franchiseWorks: async () => [],
  worksByDeveloper: async () => [],
  worksByGenre: async (o: { type: string; genreQid?: string | null }) =>
    WORKS.filter((w) => w.type === o.type && (o.type === 'video game' || !o.genreQid || /horror/.test(o.genreQid))).map((w) => ({ qid: w.qid, title: w.title, year: w.year, composers: w.composers, popularity: 10 })),
  verifyWorks: async (titles: string[]) => new Map(titles.map((t) => [t, ((w) => (w ? { qid: w.qid, title: w.title, year: w.year, composers: w.composers, popularity: 10 } : null))(WORKS.find((w) => w.title === t))])),
  workExtras: async (ids: string[]) => new Map(ids.map((id) => [id, { wiki: { en: WORKS.find((w) => w.qid === id)?.title ?? ARTISTS.find((a) => a.qid === id)?.name ?? id } }])),
  artistsBy: async () => ARTISTS.map((a) => ({ qid: a.qid, name: a.name, popularity: 20 })),
  songsByYears: async () => [
    { qid: 'S1', title: 'Następna stacja', performers: ['Taco Hemingway'], year: 2016, popularity: 5 },
    { qid: 'S2', title: 'Tamagotchi', performers: ['Taco Hemingway'], year: 2018, popularity: 5 },
    { qid: 'S3', title: 'Jestem Bogiem', performers: ['Paktofonika'], year: 2000, popularity: 9 },
  ],
  lookupWorkReleaseYear: async () => null,
  findSongWork: async () => null,
}));
vi.mock('../src/search/wikipedia', () => ({
  searchWiki: async (q: string, lang: string) => {
    calls.searchWiki.push({ q, lang });
    return [];
  },
  getPage: async () => null,
  songsFromTables: () => [],
  billboardYearEnd: async () => [],
}));
vi.mock('../src/search/pageviews', () => ({
  pageviews: async (title: string) => WORKS.find((w) => w.title === title)?.views ?? 100,
}));
vi.mock('../src/sources/deezer', () => ({
  searchAlbums: async (q: string) => {
    calls.albums.push(q);
    const w = WORKS.find((x) => q.startsWith(x.title));
    if (!w) return [];
    const t = workTracks(w)[0];
    return [{ id: t.album.id, title: t.album.title, release_date: t.album.release_date, artist: { id: 1, name: w.composers[0] } }];
  },
  albumTracks: async (id: number) => {
    const w = WORKS.find((x) => Number(x.qid.slice(1)) * 10 === id);
    return w ? workTracks(w) : [];
  },
  findArtist: async (name: string) => {
    const a = ARTISTS.find((x) => x.name === name);
    return a ? { id: Number(a.qid.slice(1)), name: a.name, nb_fan: a.fans } : null;
  },
  artistTop: async (id: number) => {
    const a = ARTISTS[id - 1];
    return [track(a.name, id, `${a.name} hit`, 900_000), track(a.name, id, `${a.name} second`, 500_000)];
  },
  findTrack: async (artist: string, title: string) => track(artist, 99, title, 700_000),
  searchPlaylists: async () => [],
  playlistTracks: async () => [],
  getTrack: async () => null,
}));
vi.mock('../src/sources/itunes', () => ({ findItunes: async () => null }));
vi.mock('../src/sources/youtube', () => ({ searchYouTube: async () => null }));
vi.mock('../src/sources/musicbrainz', () => ({ soundtrackTracklist: async () => null, firstReleaseYears: async (items: unknown[]) => items.map(() => null) }));
vi.mock('../src/sources/mbLocal', () => ({ localYear: async () => undefined, localSoundtrackMatch: async () => undefined, isKnownComposer: async () => false }));
vi.mock('../src/sources/listenbrainz', () => ({ artistPopularity: async () => new Map() }));
vi.mock('../src/sources/imdbLocal', () => ({ imdbVotes: async () => undefined }));
vi.mock('../src/sources/steamLocal', () => ({ steamStats: async () => undefined }));

const { buildCategory } = await import('../src/pipeline');
const { db } = await import('../src/db/schema');

let saved: { artist: string; title: string; work?: string; year: number | null }[] = [];
beforeEach(() => {
  calls.searchWiki = [];
  calls.albums = [];
  saved = [];
  db.tracks.bulkPut = (async (t: typeof saved) => {
    saved = t;
  }) as never;
});

const run = (prompt: string, target: number) => buildCategory({ name: prompt, prompt, target, settings: { ...DEFAULT_SETTINGS } });

describe('zero-AI pipeline end to end (fake sources)', () => {
  it('RPG games soundtracks: one main theme per game, most viewed games first', async () => {
    const { category } = await run('RPG games soundtracks', 4);
    expect(category.trackIds).toHaveLength(4);
    expect(saved.map((t) => t.work)).toEqual(['The Witcher 3: Wild Hunt', "Baldur's Gate 3", 'Cyberpunk 2077', 'Skyrim']);
    expect(saved.every((t) => /Main Theme/.test(t.title))).toBe(true);
    expect(new Set(saved.map((t) => t.work)).size).toBe(saved.length);
  });

  it('Polski rap: Polish wiki, one song per artist', async () => {
    await run('Polski rap', 4);
    expect(calls.searchWiki.length).toBeGreaterThan(0);
    expect(calls.searchWiki.every((c) => c.lang === 'pl')).toBe(true);
    const artists = saved.map((t) => t.artist);
    expect(new Set(artists).size).toBe(artists.length);
    expect(artists).toHaveLength(4);
    expect(saved[0]).toMatchObject({ artist: 'Taco Hemingway' });
    expect(['Następna stacja', 'Tamagotchi']).toContain(saved[0].title);
  });

  it('Horror films 1980-1989: every work inside the years, unknown years dropped', async () => {
    await run('Horror films 1980-1989', 5);
    expect(saved.map((t) => t.work).sort()).toEqual(['A Nightmare on Elm Street', 'The Shining', 'The Thing']);
    expect(saved.every((t) => t.year! >= 1980 && t.year! <= 1989)).toBe(true);
  });

  it('supports built-in fixed SearchPlans cleanly', async () => {
    const { category } = await buildCategory({
      name: 'Built-in RPG',
      prompt: 'rpg',
      target: 3,
      builtIn: true,
      plan: { kind: 'works', workType: 'video game', genre: 'role-playing', queries: ['rpg'] },
      settings: { ...DEFAULT_SETTINGS },
    });
    expect(category.builtIn).toBe(true);
    expect(category.trackIds).toHaveLength(3);
  });
});
