import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Category, Track } from '../src/db/schema';
import type { LocalSoundtrackMatch } from '../src/sources/mbLocal';

const state = {
  tracks: new Map<string, Track>(),
  mbYears: new Map<string, number | null>(),
  stMatches: new Map<string, LocalSoundtrackMatch | null>(),
  composers: new Set<string>(),
  wdSongWorks: new Map<string, { work: string; workYear: number | null; songYear: number | null }>(),
  wdWorkYears: new Map<string, { qid: string; title: string; year: number | null }>(),
  dzTracks: new Map<number, { id: number; release_date?: string; album?: { id: number; title: string; release_date?: string } }>(),
  wdSongCalls: [] as { artist: string; title: string; lang: string }[],
  wdWorkCalls: [] as { title: string; lang: string }[],
  lang: 'en' as 'en' | 'pl',
};

vi.mock('../src/db/schema', async (orig) => {
  const real = await orig<typeof import('../src/db/schema')>();
  return {
    ...real,
    getSettings: async () => ({ ...real.DEFAULT_SETTINGS, lang: state.lang, wikiLang: state.lang }),
    db: {
      tracks: {
        bulkGet: async (ids: string[]) => ids.map((id) => state.tracks.get(id)),
        bulkPut: async (rows: Track[]) => {
          rows.forEach((r) => state.tracks.set(r.id, r));
        },
      },
    },
  };
});

vi.mock('../src/sources/mbLocal', () => ({
  localSoundtrackMatch: async (artist: string, title: string, opts?: { work?: string; album?: string }) =>
    state.stMatches.get(`${artist}|${title}|${opts?.album ?? ''}`) ?? state.stMatches.get(`${artist}|${title}`) ?? null,
  isKnownComposer: async (artist: string) => state.composers.has(artist),
}));

vi.mock('../src/sources/musicbrainz', () => ({
  firstReleaseYears: async (items: { artist: string; title: string; work?: string; album?: string }[]) =>
    items.map((it) => state.mbYears.get(`${it.artist}|${it.title}`) ?? null),
}));

vi.mock('../src/search/wikidata', () => ({
  findSongWork: async (artist: string, title: string, lang = 'en') => {
    state.wdSongCalls.push({ artist, title, lang });
    return state.wdSongWorks.get(`${lang}:${artist}|${title}`) ?? state.wdSongWorks.get(`${artist}|${title}`) ?? null;
  },
  lookupWorkReleaseYear: async (title: string, lang = 'en') => {
    state.wdWorkCalls.push({ title, lang });
    return state.wdWorkYears.get(title) ?? null;
  },
}));

vi.mock('../src/sources/deezer', () => ({
  getTrack: async (id: number) => state.dzTracks.get(id) ?? null,
}));

const { resolveTracksMetadata, reverifyCategory } = await import('../src/services/resolve');

beforeEach(() => {
  state.tracks.clear();
  state.mbYears.clear();
  state.stMatches.clear();
  state.composers.clear();
  state.wdSongWorks.clear();
  state.wdWorkYears.clear();
  state.dzTracks.clear();
  state.wdSongCalls.length = 0;
  state.wdWorkCalls.length = 0;
  state.lang = 'en';
});

describe('resolveTracksMetadata & reverifyCategory', () => {
  it('prefers recording year over work year (even when OST released later) and falls back to Wikidata work year when MB misses', async () => {
    state.mbYears.set('Marcin Przybyłowicz|Silver for Monsters', 2016); // OST released 1 year after 2015 game
    state.stMatches.set('Marcin Przybyłowicz|Silver for Monsters|The Witcher 3: Wild Hunt', {
      work: 'The Witcher 3: Wild Hunt',
      album: 'The Witcher 3: Wild Hunt',
      artist: 'Marcin Przybyłowicz',
      year: 2016,
      matchedBy: 'album+track',
    });
    // Second track misses MusicBrainz completely → falls back to Wikidata work year (confident, not uncertain).
    state.wdWorkYears.set('Hollow Knight', { qid: 'Q29043723', title: 'Hollow Knight', year: 2017 });
    state.stMatches.set('Christopher Larkin|Dirtmouth|Hollow Knight', {
      work: 'Hollow Knight',
      album: 'Hollow Knight',
      artist: 'Christopher Larkin',
      year: null,
      matchedBy: 'album+track',
    });

    const out = await resolveTracksMetadata([
      { artist: 'Marcin Przybyłowicz', title: 'Silver for Monsters', album: 'The Witcher 3: Wild Hunt', workYear: 2015, deezerYear: 2016 },
      { artist: 'Christopher Larkin', title: 'Dirtmouth', album: 'Hollow Knight', deezerYear: 2021 },
    ]);

    expect(out[0]).toMatchObject({ work: 'The Witcher 3: Wild Hunt', year: 2016, yearSource: 'musicbrainz', yearUncertain: false });
    expect(out[1]).toMatchObject({ work: 'Hollow Knight', year: 2017, yearSource: 'work', yearUncertain: false });
    expect(state.wdWorkCalls).toEqual([{ title: 'Hollow Knight', lang: 'en' }]);
  });

  it('skips work on licensed pop songs from Various Artists OSTs and pre-existing hits, while keeping explicit From tags', async () => {
    state.stMatches.set('Redbone|Come and Get Your Love|Guardians of the Galaxy: Awesome Mix Vol. 1 (Original Motion Picture Soundtrack)', {
      work: 'Guardians of the Galaxy: Awesome Mix Vol. 1',
      album: 'Guardians of the Galaxy: Awesome Mix Vol. 1 (Original Motion Picture Soundtrack)',
      artist: 'Various Artists',
      year: null,
      matchedBy: 'album',
      variousArtists: true,
    });
    state.mbYears.set('Redbone|Come and Get Your Love', 1974);
    state.mbYears.set('Kate Bush|Running Up That Hill', 1985);
    state.mbYears.set('Celine Dion|My Heart Will Go On', 1997);

    const out = await resolveTracksMetadata([
      {
        artist: 'Redbone',
        title: 'Come and Get Your Love',
        album: 'Guardians of the Galaxy: Awesome Mix Vol. 1 (Original Motion Picture Soundtrack)',
        deezerYear: 2014,
      },
      {
        artist: 'Kate Bush',
        title: 'Running Up That Hill',
        album: 'Stranger Things (Official Soundtrack)',
        deezerYear: 2022,
      },
      {
        artist: 'Celine Dion',
        title: 'My Heart Will Go On (From the Motion Picture "Titanic")',
        album: "Let's Talk About Love",
        deezerYear: 1997,
      },
    ]);

    expect(out[0]).toMatchObject({ work: undefined, year: 1974, yearSource: 'musicbrainz' });
    // Pre-existing 1985 song on a 2022 OST album → regex-only work is dropped.
    expect(out[1]).toMatchObject({ work: undefined, year: 1985, yearSource: 'musicbrainz' });
    // Explicit "(From ...)" tag is trusted.
    expect(out[2]).toMatchObject({ title: 'My Heart Will Go On', work: 'Titanic', year: 1997, yearSource: 'musicbrainz' });
  });

  it('queries Wikidata for song→work only in soundtrack context and respects preferred language', async () => {
    state.mbYears.set('LiSA|Gurenge', 2019);
    state.mbYears.set('Michael Jackson|Billie Jean', 1982);
    state.wdSongWorks.set('pl:LiSA|Gurenge', { work: 'Miecz zabójcy demonów – Kimetsu no Yaiba', workYear: 2019, songYear: 2019 });

    const out = await resolveTracksMetadata(
      [
        { artist: 'LiSA', title: 'Gurenge', album: 'Gurenge', context: ['Anime Openings'] },
        { artist: 'Michael Jackson', title: 'Billie Jean', album: 'Thriller', context: ['80s Pop Classics'] },
      ],
      { lang: 'pl' },
    );

    expect(out[0]).toMatchObject({ work: 'Miecz zabójcy demonów – Kimetsu no Yaiba', year: 2019 });
    expect(out[1]).toMatchObject({ work: undefined, year: 1982 });
    // Regular pop song never triggered a live Wikidata lookup!
    expect(state.wdSongCalls).toEqual([{ artist: 'LiSA', title: 'Gurenge', lang: 'pl' }]);
  });

  it('reverifyCategory fetches missing Deezer albums, preserves manual years & existing works, and reports summary', async () => {
    state.lang = 'pl';
    state.tracks.set('t1', {
      id: 't1',
      artist: 'C418',
      title: 'Sweden',
      year: 2020,
      yearSource: 'deezer',
      yearUncertain: true,
      deezerId: 10,
    });
    state.tracks.set('t2', {
      id: 't2',
      artist: 'Custom Artist',
      title: 'Manual Song',
      year: 1995,
      yearSource: 'manual',
      yearUncertain: false,
      work: 'My Game',
    });

    state.dzTracks.set(10, {
      id: 10,
      release_date: '2011-03-04',
      album: { id: 99, title: 'Minecraft - Volume Alpha', release_date: '2011-03-04' },
    });
    state.stMatches.set('C418|Sweden|Minecraft - Volume Alpha', {
      work: 'Minecraft',
      album: 'Minecraft - Volume Alpha',
      artist: 'C418',
      year: 2011,
      matchedBy: 'album+track',
    });
    state.mbYears.set('C418|Sweden', 2011);

    const cat: Category = {
      id: 'c1',
      name: 'Video Game Soundtracks',
      builtIn: false,
      trackIds: ['t1', 't2'],
      createdAt: Date.now(),
    };

    const summary = await reverifyCategory(cat);
    expect(summary).toEqual({ total: 2, yearsUpdated: 1, worksDetected: 1, uncertainBefore: 1, uncertainAfter: 0 });
    expect(state.tracks.get('t1')).toMatchObject({
      year: 2011,
      yearSource: 'musicbrainz',
      yearUncertain: false,
      work: 'Minecraft',
      album: 'Minecraft - Volume Alpha',
    });
    // Manual year and existing work are preserved untouched.
    expect(state.tracks.get('t2')).toMatchObject({
      year: 1995,
      yearSource: 'manual',
      yearUncertain: false,
      work: 'My Game',
    });
  });
});
