import { checkAbort } from '../../lib/net';
import { normArtist } from '../../lib/normalize';
import { searxSearch, wikipediaRef } from '../../search/searxng';
import {
  PLATFORM_PC,
  RateLimited,
  artistsBy,
  findDeveloper,
  findEntity,
  findFranchise,
  franchiseWorks,
  songsByYears,
  verifyWorks,
  worksByDeveloper,
  worksByGenre,
  type Work,
  type WorkType,
} from '../../search/wikidata';
import { billboardYearEnd, getPage, searchWiki, songsFromTables, type WikiPage } from '../../search/wikipedia';
import { artistTop, findArtist, playlistTracks, searchPlaylists } from '../../sources/deezer';
import { appleMostPlayed } from '../../sources/appleRss';
import { COUNTRY_QIDS } from '../../services/plan';
import { describeIntent } from './understand';
import { EntityPool, SongPool } from '../util';
import { perEntity, type Ctx, type Entity } from '../types';

const MAX_PAGES = 4;

export interface Discovery {
  entities: Entity[];
  /** True when the entities are a closed set (a series, a studio, one work, one artist). */
  closed: boolean;
}

/** How many entities the build needs (before spares). */
export function entitiesNeeded(ctx: Ctx): number {
  return Math.ceil(ctx.target / perEntity(ctx.intent, ctx.target));
}

/** Step 2: gather candidate works or artists (with any songs already known for them). */
export async function discover(ctx: Ctx): Promise<Discovery> {
  switch (ctx.intent.mode) {
    case 'single_work':
      return discoverSingleWork(ctx);
    case 'works':
      return discoverWorks(ctx);
    case 'artist':
      return discoverArtist(ctx);
    default:
      return discoverSongs(ctx);
  }
}

const fromWork = (w: Work, origin: string): Omit<Entity, 'key'> => ({
  kind: 'work',
  title: w.title,
  qid: w.qid || undefined,
  year: w.year,
  composers: w.composers,
  developers: w.developers,
  sitelinks: w.popularity,
  songs: [],
  origin,
});

async function discoverSingleWork(ctx: Ctx): Promise<Discovery> {
  const { intent } = ctx;
  const type = intent.workType as WorkType;
  const name = intent.name!;
  let found: Work | null = null;
  for (const lang of [...new Set(['en', intent.lang])]) {
    found = (await verifyWorks([name], type, lang).catch(() => new Map<string, Work | null>())).get(name) ?? null;
    if (found) break;
  }
  if (found) ctx.log(`Wikidata: “${found.title}” (${found.year ?? '?'})${found.composers.length ? `, music by ${found.composers.join(', ')}` : ''}`);
  else ctx.log(`“${name}” was not found on Wikidata; searching its soundtrack by name`);
  const e = found ? fromWork(found, 'wikidata') : { kind: 'work' as const, title: name, year: null, composers: [], sitelinks: 0, songs: [], origin: 'prompt' };
  return { entities: [{ ...e, key: EntityPool.key('work', e.title) }], closed: true };
}

async function discoverWorks(ctx: Ctx): Promise<Discovery> {
  const { intent, log } = ctx;
  const type = intent.workType as WorkType;
  const pool = new EntityPool();
  const needed = entitiesNeeded(ctx);
  const want = Math.min(300, Math.ceil(needed * 2.5));

  // A studio and/or a series: a closed set of works.
  let devQid: string | null = null;
  if (intent.developer) {
    const dev = await findDeveloper(intent.developer, 'en').catch(() => null);
    devQid = dev?.id ?? null;
    log(dev ? `Wikidata: developer “${dev.label}”` : `No Wikidata developer found for “${intent.developer}”`);
  }
  const byDev = (w: Work) => !devQid || !w.developers?.length || w.developers.includes(devQid);
  const trySeries = async (name: string) => {
    const fr = await findFranchise(name, type, 'en').catch(() => null);
    if (!fr) return false;
    const list = (await franchiseWorks(fr.id, type, 'en').catch(() => [])).filter(byDev);
    list.forEach((w) => pool.add(fromWork(w, `series ${fr.label}`)));
    log(`Wikidata: “${fr.label}” (${fr.description}) has ${list.length} ${type}s`);
    return list.length > 0;
  };
  let closed = false;
  if (intent.franchise) closed = await trySeries(intent.franchise);
  if (!closed && devQid) {
    const list = await worksByDeveloper(devQid, type, 'en').catch(() => []);
    list.forEach((w) => pool.add(fromWork(w, 'developer')));
    closed = list.length > 0;
    if (closed) log(`Wikidata: ${list.length} ${type}s by this developer`);
  }

  if (!closed) {
    try {
      const suffix = type === 'tv series' ? 'television series' : type;
      const genreQid = intent.genre ? await resolveGenre(intent.genre, suffix) : null;
      // Not a genre? Maybe it names a series after all ("Witcher games").
      if (intent.genre && !genreQid) closed = await trySeries(intent.genre);
      if (!closed && (!intent.genre || genreQid)) {
        const list = await worksByGenre({
          type,
          genreQid,
          platformQid: intent.pcOnly ? PLATFORM_PC : null,
          max: Math.min(300, intent.yearFrom ? want * 2 : want),
          lang: 'en',
        });
        list.forEach((w) => pool.add(fromWork(w, genreQid ? `wikidata genre ${intent.genre}` : 'wikidata popular')));
        log(`Wikidata: ${list.length} ${type}s${intent.genre ? ` (${intent.genre})` : ''}`);
      }
    } catch (e) {
      log(`Wikidata failed: ${e instanceof Error ? e.message : e}`);
    }
  }

  return { entities: pool.values(), closed };
}

async function discoverArtist(ctx: Ctx): Promise<Discovery> {
  const name = ctx.intent.name!;
  const a = await findArtist(name);
  const songs = new SongPool();
  if (a) {
    (await artistTop(a.id, 60).catch(() => [])).forEach((t) => songs.add({ artist: t.artist.name, title: t.title_short ?? t.title, dz: t, source: 'deezer top' }));
    ctx.log(`Deezer: ${a.name} (${a.nb_fan ?? 0} fans), ${songs.size} top tracks`);
  } else ctx.log(`Deezer has no artist “${name}”`);
  const e: Entity = { kind: 'artist', key: normArtist(a?.name ?? name), title: a?.name ?? name, year: null, composers: [], sitelinks: 0, dzArtistId: a?.id, fans: a?.nb_fan, songs: songs.values(), origin: 'prompt' };
  return { entities: [e], closed: true };
}

async function discoverSongs(ctx: Ctx): Promise<Discovery> {
  const { intent, log, signal } = ctx;
  const songs = new SongPool();
  const artists = new EntityPool();
  const now = new Date().getFullYear();
  const countryQid = intent.country ? (COUNTRY_QIDS[intent.country] ?? (await findEntity(intent.country).catch(() => null))?.id ?? null) : null;
  const genreQid = intent.genre ? await resolveGenre(intent.genre, 'music') : null;

  // Apple Marketing Tools RSS charts for current/trending hits.
  const wantsCurrent =
    (intent.yearTo !== undefined && intent.yearTo >= now - 1) ||
    /\b(trending|current|latest|new|now|charts?|top hits|dzisiaj|nowości|aktualne)\b/i.test(ctx.prompt);
  if (wantsCurrent) {
    const chart = await appleMostPlayed(intent.country, intent.lang, 100).catch(() => []);
    let added = 0;
    for (const s of chart) {
      if (intent.yearFrom && s.year && s.year < intent.yearFrom) continue;
      if (intent.yearTo && s.year && s.year > intent.yearTo) continue;
      if (songs.add({ artist: s.artist, title: s.title, chartYear: s.year ?? now, source: 'apple rss' })) added++;
    }
    if (added) log(`Apple Top Charts RSS: ${added} current songs`);
  }

  // Artists of the genre (and country): the backbone of "one song per artist" categories.
  if (genreQid) {
    try {
      const list = await artistsBy({ genreQid, countryQid, max: 150, lang: intent.lang });
      list.forEach((a) => artists.add({ kind: 'artist', title: a.name, qid: a.qid, year: null, composers: [], sitelinks: a.popularity, mbid: a.mbid, songs: [], origin: 'wikidata artists' }));
      log(`Wikidata: ${list.length} ${intent.genre} artists${intent.country ? ` from ${intent.country}` : ''}`);
    } catch (e) {
      log(e instanceof RateLimited ? 'Wikidata query service is busy, skipping artists' : `Wikidata artists failed: ${e instanceof Error ? e.message : e}`);
    }
  }

  // Popular singles in the range (with the genre / country filter).
  if (intent.yearFrom || countryQid || genreQid) {
    try {
      const list = await songsByYears({ yearFrom: intent.yearFrom ?? 1950, yearTo: intent.yearTo ?? now, genreQid, countryQid, max: Math.min(250, ctx.target * 2), lang: intent.lang });
      list.forEach((s) => songs.add({ artist: s.performers[0], altArtists: s.performers.slice(1), title: s.title, strongYear: s.year, strongSource: 'wikidata', source: 'wikidata' }));
      log(`Wikidata: ${list.length} singles`);
    } catch (e) {
      log(e instanceof RateLimited ? 'Wikidata query service is busy, skipping singles' : `Wikidata singles failed: ${e instanceof Error ? e.message : e}`);
    }
  }

  // US year-end charts for short ranges without a country.
  if (intent.yearFrom && intent.yearTo && intent.yearTo - intent.yearFrom <= 15 && !intent.country && intent.yearFrom >= 1946) {
    const perYear = Math.ceil((ctx.target * 1.5) / (intent.yearTo - intent.yearFrom + 1));
    let n = 0;
    for (let y = intent.yearFrom; y <= Math.min(intent.yearTo, now - 1); y++) {
      checkAbort(signal);
      (await billboardYearEnd(y).catch(() => [])).slice(0, perYear).forEach((r) => songs.add({ artist: r.artist, title: r.title, chartYear: y, source: `billboard ${y}` }) && n++);
    }
    log(`Billboard Year-End charts: ${n} songs`);
  }

  // Wikipedia song tables in the prompt's language.
  const pages = await fetchPages(ctx);
  let fromTables = 0;
  for (const p of pages) songsFromTables(p.tables).forEach((r) => songs.add({ artist: r.artist, title: r.title, source: `wikipedia: ${p.title}` }) && fromTables++);
  if (fromTables) log(`Wikipedia song tables: ${fromTables} songs`);

  // Human-curated Deezer playlists matching the topic.
  const lists = (await searchPlaylists(ctx.prompt, 15).catch(() => []))
    .filter((p) => p.nb_tracks >= 15 && playlistMatches(p.title, ctx.prompt, intent.genre))
    .sort((a, b) => (b.fans ?? 0) - (a.fans ?? 0))
    .slice(0, 3);
  for (const pl of lists) {
    (await playlistTracks(pl.id, 150).catch(() => [])).forEach((t) => songs.add({ artist: t.artist.name, title: t.title_short ?? t.title, dz: t, source: `deezer playlist ${pl.title}` }));
  }
  if (lists.length) log(`Deezer playlists: ${lists.map((l) => l.title).join(', ')}`);

  // One entity per artist; known songs hang off their artist.
  for (const s of songs.values()) artists.add({ kind: 'artist', title: s.artist, year: null, composers: [], sitelinks: 0, songs: [s], origin: s.source });
  log(`${artists.size} artists, ${songs.size} songs found`);
  return { entities: artists.values(), closed: false };
}

/** Wikipedia (and SearXNG if set) pages for the intent's queries, in the prompt's language. */
async function fetchPages(ctx: Ctx): Promise<WikiPage[]> {
  const { intent, settings, signal, log } = ctx;
  const titles: { lang: string; title: string }[] = [];
  const seen = new Set<string>();
  const push = (lang: string, title: string) => {
    const k = `${lang}:${title}`;
    if (!seen.has(k)) seen.add(k) && titles.push({ lang, title });
  };
  if (settings.searxngUrl) {
    for (const q of intent.queries.slice(0, 2)) {
      const res = await searxSearch(settings.searxngUrl, q).catch(() => []);
      res.forEach((r) => {
        const ref = wikipediaRef(r.url);
        if (ref) push(ref.lang, ref.title);
      });
    }
  }
  const LIST = intent.lang === 'pl' ? /^lista|^list of|najlepsz|najpopularniejsz|dyskografia/i : /^list of|year-end|best-selling|discography/i;
  for (const q of intent.queries.slice(0, 3)) {
    checkAbort(signal);
    const res = await searchWiki(q, intent.lang, 5).catch(() => []);
    res.sort((a, b) => Number(LIST.test(b)) - Number(LIST.test(a)));
    res.slice(0, 2).forEach((t) => push(intent.lang, t));
  }
  const pages: WikiPage[] = [];
  for (const t of titles.slice(0, MAX_PAGES)) {
    checkAbort(signal);
    const p = await getPage(t.title, t.lang).catch(() => null);
    if (p) pages.push(p);
  }
  log(`Read ${pages.length} Wikipedia pages (${intent.lang}): ${pages.map((p) => p.title).join(', ') || 'none'}`);
  ctx.tracer.decision('wikipedia pages', { source: 'wikipedia', input: { lang: intent.lang, queries: intent.queries, plan: describeIntent(intent) }, output: pages.map((p) => p.title) });
  return pages;
}

async function resolveGenre(genre: string, suffix: string): Promise<string | null> {
  for (const label of [`${genre} ${suffix}`, genre]) {
    const e = await findEntity(label).catch(() => null);
    if (e && /genre|style|music|film|game|television|type of/i.test(e.description ?? '')) return e.id;
  }
  return null;
}

const GENERIC = new Set(['movies', 'movie', 'films', 'film', 'songs', 'song', 'music', 'hits', 'hit', 'games', 'game', 'soundtrack', 'soundtracks', 'best', 'top', 'the', 'and', 'from', 'series', 'piosenki', 'przeboje', 'muzyka', 'filmy', 'gry', 'lat', 'lata']);

/** A playlist must mention the topic (genre / prompt words), not just "songs". */
export function playlistMatches(title: string, prompt: string, genre?: string): boolean {
  const words = `${prompt} ${genre ?? ''}`
    .toLowerCase()
    .split(/[^a-z0-9ąćęłńóśźż]+/)
    .filter((w) => w.length >= 3 && !GENERIC.has(w));
  if (!words.length) return true;
  const t = title.toLowerCase();
  return words.some((w) => t.includes(w) || (w.length > 5 && t.includes(w.slice(0, 5))));
}
