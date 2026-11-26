/**
 * MusicBrainz metadata lookups: checks the local v2 database shards first (public/mbdata/,
 * 8.5M+ songs on >= 2 releases + 98k soundtracks + 35k composers — instant, zero rate limit),
 * then falls back to the live MusicBrainz API for any missing tracks (e.g. single-release or
 * brand-new songs), with adaptive throttling, cross-tab locking, circuit breaking, and caching.
 */
import { traced } from '../services/trace';
import { cached, db } from '../db/schema';
import { localComposer, localSoundtrack, localSoundtrackYear, localYear } from './mbLocal';
import {
  REWORK_RE,
  albumFitsMedium,
  albumMatchesWork,
  artistMatches,
  cleanTrackTitle,
  cleanWorkTitle,
  compareSoundtrackAlbums,
  isGenericScoreTitle,
  titleMatches,
  type Medium,
} from '../lib/normalize';
import { yearOf } from '../lib/year';

const API = 'https://musicbrainz.org/ws/2';

/**
 * MusicBrainz allows ~1 request/s per IP and answers 503 "server is busy" beyond that; browser apps
 * can't send an identifying User-Agent, so they get throttled hardest. We pace adaptively (gap doubles
 * on 503, shrinks on success) and open a circuit after repeated 503s so a build falls back to other
 * year sources instead of hammering the server.
 */
const MIN_GAP = 1200;
const MAX_GAP = 10_000;
let gap = MIN_GAP;
let nextAt = 0;
let busyStreak = 0;
let pausedUntil = 0;

export class MbBusy extends Error {
  constructor() {
    super('MusicBrainz is busy');
  }
}

export function mbAvailable(): boolean {
  return Date.now() >= pausedUntil;
}

async function throttle() {
  const now = Date.now();
  const wait = Math.max(0, nextAt - now);
  nextAt = now + wait + gap;
  if (wait) await new Promise((r) => setTimeout(r, wait));
}

/** Raw HTTP request, traced with the number of attempts (503 = "server busy" retries). */
async function mb<T>(path: string): Promise<T> {
  const [endpoint, qs] = path.split('?');
  const params = Object.fromEntries(new URLSearchParams(qs ?? ''));
  const box = { attempts: 0 };
  return traced('musicbrainz', `GET ${endpoint}`, params, () => mbRaw<T>(path, box), {
    summarize: (r) => {
      const o = r as Record<string, unknown>;
      const list = (o.recordings ?? o['release-groups'] ?? o.releases ?? o.artists) as { title?: string; name?: string }[] | undefined;
      return { attempts: box.attempts, results: list?.length, first: list?.slice(0, 6).map((x) => x.title ?? x.name) };
    },
  });
}

async function mbRaw<T>(path: string, box: { attempts: number }): Promise<T> {
  // Up to 3 tries per request; the gap grows on every 503, so retries are spaced out.
  for (let attempt = 0; attempt < 3; attempt++) {
    box.attempts = attempt + 1;
    if (!mbAvailable()) throw new MbBusy();
    await throttle();
    // A stalled connection must not freeze the whole build: give up after 15 s and retry.
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15_000);
    let res: Response;
    try {
      res = await fetch(`${API}${path}${path.includes('?') ? '&' : '?'}fmt=json`, { headers: { Accept: 'application/json' }, signal: ctrl.signal });
    } catch (e) {
      if (ctrl.signal.aborted) {
        gap = Math.min(MAX_GAP, gap * 2);
        continue;
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 503 || res.status === 429) {
      gap = Math.min(MAX_GAP, gap * 2);
      if (++busyStreak >= 4) {
        // Give the server (and our IP's quota) a minute before trying again.
        pausedUntil = Date.now() + 60_000;
        busyStreak = 0;
        gap = MIN_GAP * 2;
      }
      continue;
    }
    if (!res.ok) throw new Error(`MusicBrainz HTTP ${res.status}`);
    busyStreak = 0;
    gap = Math.max(MIN_GAP, Math.round(gap * 0.8));
    return (await res.json()) as T;
  }
  throw new MbBusy();
}

/** Only one tab at a time talks to MusicBrainz (they share the per-IP quota). */
function withMbLock<T>(fn: () => Promise<T>): Promise<T> {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: { request<R>(name: string, cb: () => Promise<R>): Promise<R> } }) : undefined;
  return nav?.locks ? nav.locks.request('songster-musicbrainz', fn) : fn();
}

/** Titles like "Power Sector (A Locksmith's Folly)" or "Song - 2011 Remaster" search better without the suffix. */
export function queryTitle(title: string): string {
  return title.replace(/\s*[([].*?[)\]]/g, '').replace(/\s+-\s+.*$/, '').trim() || title;
}

interface MbRecording {
  title: string;
  score?: number;
  'first-release-date'?: string;
  'artist-credit'?: { name: string; artist?: { name: string } }[];
}

interface MbReleaseGroup {
  id: string;
  title: string;
  score?: number;
  'primary-type'?: string;
  'secondary-types'?: string[];
  'first-release-date'?: string;
  'artist-credit'?: { name: string }[];
}

function esc(s: string) {
  return s.replace(/([+\-&|!(){}[\]^"~*?:\\/])/g, '\\$1');
}

/**
 * Earliest first-release year per song:
 * - For tracks with soundtrack/album context, checks local soundtrack (`s/` & `c/`) shards FIRST so
 *   generic score titles ("Main Title", "Prologue", "Credits") match that specific soundtrack instead
 *   of colliding with an earlier soundtrack by the same composer in `y/`.
 * - Falls through to local `y/` shards for regular songs and licensed pop songs on Various Artists OSTs
 *   (skipping unscoped `y/` for generic score titles when work/album context exists).
 * - Falls back to the live MusicBrainz API only for tracks missing from the local database.
 */
export async function firstReleaseYears(
  items: { artist: string; title: string; work?: string; album?: string }[],
  onEach?: (done: number) => void,
  signal?: AbortSignal,
  onBusy?: (remaining: number) => void,
): Promise<(number | null)[]> {
  const out: (number | null)[] = new Array(items.length).fill(null);
  if (!items.length) return out;

  const cleanedItems = items.map((it) => ({ ...it, title: cleanTrackTitle(it.title) }));
  // Local MusicBrainz database first (instant, no rate limit).
  const todo: number[] = [];
  let done = 0;
  const BATCH = 25;
  for (let start = 0; start < cleanedItems.length; start += BATCH) {
    if (signal?.aborted) return out;
    const slice = cleanedItems.slice(start, start + BATCH);
    const local = await Promise.all(
      slice.map(async (it) => {
        const generic = isGenericScoreTitle(it.title);
        const hasContext = !!(it.work || it.album);
        // 1. Composer soundtrack match first (prevents generic-title collisions & covers single-release OSTs).
        if (hasContext) {
          const sy = await localSoundtrackYear(it.artist, it.title, { work: it.work, album: it.album }).catch(() => undefined);
          if (typeof sy === 'number') {
            // For non-generic titles, if a lead single dropped 1 year before the OST album, prefer it.
            if (!generic) {
              const ly = await localYear(it.artist, it.title).catch(() => undefined);
              if (typeof ly === 'number' && ly === sy - 1) return ly;
            }
            return sy;
          }
        }
        // 2. General songs shard `y/`. Skip unscoped `y/` for generic score titles when work/album is known
        //    so e.g. "Main Title" by John Williams never picks an unrelated earlier movie.
        if (!generic || !hasContext) {
          const y = await localYear(it.artist, it.title).catch(() => undefined);
          if (typeof y === 'number') return y;
        }
        return undefined;
      }),
    );
    local.forEach((y, j) => {
      const idx = start + j;
      if (typeof y === 'number') {
        out[idx] = y;
        done++;
      } else {
        todo.push(idx);
      }
    });
    if (done) onEach?.(done);
  }
  if (!todo.length) return out;

  // Fallback to live MusicBrainz API only for tracks missing from the local database.
  await withMbLock(async () => {
    for (const i of todo) {
      if (signal?.aborted) break;
      const item = cleanedItems[i];
      const hit = await cachedYear(item);
      if (hit !== undefined) out[i] = hit;
      else if (mbAvailable()) {
        const y = await lookupYear(item);
        if (y !== undefined) {
          out[i] = y;
          await storeYear(item, y);
        } else if (!mbAvailable()) onBusy?.(items.length - done);
      }
      onEach?.(++done);
    }
  });
  return out;
}

export async function lookupYear({
  artist,
  title,
  work,
  album,
}: {
  artist: string;
  title: string;
  work?: string;
  album?: string;
}): Promise<number | null | undefined> {
  const generic = isGenericScoreTitle(title);
  const scope = work ? cleanWorkTitle(work) : album ? cleanWorkTitle(album) : '';
  const query =
    generic && scope
      ? `recording:"${esc(queryTitle(title))}" AND artist:"${esc(artist)}" AND release:"${esc(scope)}"`
      : `recording:"${esc(queryTitle(title))}" AND artist:"${esc(artist)}"`;
  let recs: MbRecording[] | null = null;
  try {
    const r = await mb<{ recordings?: MbRecording[] }>(`/recording?query=${encodeURIComponent(query)}&limit=100`);
    recs = r.recordings ?? [];
  } catch {
    return undefined; // busy or network error: don't cache, move on
  }
  if (!recs) return undefined; // busy: don't cache failures
  const years = recs
    .filter(
      (r) =>
        (titleMatches(r.title, title, 0.85) || titleMatches(r.title, queryTitle(title), 0.85)) &&
        (r['artist-credit'] ?? []).some((c) => artistMatches(c.artist?.name ?? c.name, artist)),
    )
    .map((r) => yearOf(r['first-release-date']))
    .filter((y): y is number => !!y);
  return robustEarliest(years);
}

/**
 * Earliest year confirmed by at least two recordings within a year of each other.
 * Guards against single bad entries (e.g. a "long version" mis-dated years before the song existed).
 */
export function robustEarliest(years: number[]): number | null {
  if (!years.length) return null;
  const s = [...years].sort((a, b) => a - b);
  if (s.length <= 2) return s[0];
  for (const y of s) {
    if (s.filter((x) => x >= y && x <= y + 1).length >= 2) return y;
  }
  return s[0];
}

const keyOf = (x: { artist: string; title: string; work?: string; album?: string }) => {
  const base = `mby:${x.artist.toLowerCase()}|${x.title.toLowerCase()}`;
  if (isGenericScoreTitle(x.title) && (x.work || x.album)) {
    const scope = cleanWorkTitle(x.work || x.album || '').toLowerCase();
    return `${base}|${scope}`;
  }
  return base;
};

async function cachedYear(x: { artist: string; title: string; work?: string; album?: string }): Promise<number | null | undefined> {
  const hit = await db.cache.get(keyOf(x)).catch(() => undefined);
  return hit ? (hit.value as number | null) : undefined;
}

async function storeYear(x: { artist: string; title: string; work?: string; album?: string }, y: number | null) {
  await db.cache.put({ key: keyOf(x), value: y, at: Date.now() }).catch(() => {});
}

export interface MbSoundtrack {
  id: string;
  title: string;
  artist: string;
  year: number | null;
  tracks: { title: string; artist: string }[];
}

interface MbRelease {
  id: string;
  title: string;
  status?: string;
  date?: string;
  'artist-credit'?: { name: string }[];
  media?: { tracks?: { title: string; 'artist-credit'?: { name: string }[] }[] }[];
}

/**
 * Official soundtrack album and tracklist for a work (film / game / series), from local MusicBrainz
 * shards first, falling back to the live MusicBrainz API when missing.
 */
async function soundtrackTracklistRaw(work: string, composers: string[] = [], type?: Medium, year?: number | null): Promise<MbSoundtrack | null> {
  const local = await localSoundtrack(work, composers, type, year).catch(() => undefined);
  if (local) return local;
  if (!mbAvailable()) return null;
  return cached(`mbtl6:${type ?? ''}|${year ?? ''}|${work.toLowerCase()}|${composers.join(',').toLowerCase()}`, 30 * 864e5, () =>
    withMbLock(async () => {
      const q = `releasegroup:"${esc(work)}" AND secondarytype:soundtrack${composers[0] ? ` AND artist:"${esc(composers[0])}"` : ''}`;
      let groups = (await mb<{ 'release-groups'?: MbReleaseGroup[] }>(`/release-group?query=${encodeURIComponent(q)}&limit=15`))['release-groups'] ?? [];
      if (!groups.length && composers[0]) {
        const q2 = `releasegroup:"${esc(work)}" AND secondarytype:soundtrack`;
        groups = (await mb<{ 'release-groups'?: MbReleaseGroup[] }>(`/release-group?query=${encodeURIComponent(q2)}&limit=15`))['release-groups'] ?? [];
      }
      const ok = groups.filter((g) => albumMatchesWork(g.title, work) && albumFitsMedium(g.title, type) && (!REWORK_RE.test(g.title) || REWORK_RE.test(work)) && (g.score ?? 0) >= 60);
      const byComposer = (g: MbReleaseGroup) => composers.some((c) => (g['artist-credit'] ?? []).some((a) => artistMatches(a.name, c)));
      const best = ok.sort((a, b) =>
        compareSoundtrackAlbums(
          { title: a.title, byComposer: byComposer(a), year: yearOf(a['first-release-date']), extra: a.score },
          { title: b.title, byComposer: byComposer(b), year: yearOf(b['first-release-date']), extra: b.score },
          year,
        ),
      )[0];
      if (!best) return null;
      const rel = (await mb<{ releases?: MbRelease[] }>(`/release?release-group=${best.id}&inc=recordings+artist-credits&limit=10`)).releases ?? [];
      const pick = rel.filter((r) => r.status !== 'Bootleg').sort((a, b) => trackCount(b) - trackCount(a))[0];
      if (!pick) return null;
      const albumArtist = best['artist-credit']?.[0]?.name ?? composers[0] ?? '';
      return {
        id: best.id,
        title: best.title,
        artist: albumArtist,
        year: yearOf(best['first-release-date']),
        tracks: (pick.media ?? [])
          .flatMap((m) => m.tracks ?? [])
          .filter((t) => t.title && !/^\[.*\]$/.test(t.title.trim()) && !/^(track|piste|titel)\s*\d+$/i.test(t.title.trim())) // [untitled], Track 01
          .map((t) => {
            const a = t['artist-credit']?.[0]?.name;
            return { title: t.title, artist: a && !/^\[.*\]$/.test(a) ? a : albumArtist };
          }),
      };
    }),
  ).catch(() => null);
}

function trackCount(r: MbRelease): number {
  return (r.media ?? []).reduce((n, m) => n + (m.tracks?.length ?? 0), 0);
}

/** Soundtrack albums by a composer (e.g. "Kai Rosenkranz" → Gothic, Gothic II, Gothic 3, Risen…). */
async function composerSoundtracksRaw(name: string): Promise<{ artist: string; albums: { title: string; year: number | null }[] } | null> {
  const local = await localComposer(name).catch(() => undefined);
  if (local) return local;
  if (!mbAvailable()) return null;
  return cached(`mbcomp:${name.toLowerCase()}`, 30 * 864e5, () =>
    withMbLock(async () => {
      const artists = (await mb<{ artists?: { id: string; name: string; score?: number }[] }>(`/artist?query=${encodeURIComponent(`artist:"${esc(name)}"`)}&limit=3`)).artists ?? [];
      const a = artists.find((x) => artistMatches(x.name, name));
      if (!a) return null;
      const groups = (await mb<{ 'release-groups'?: MbReleaseGroup[] }>(`/release-group?artist=${a.id}&type=soundtrack&limit=100`))['release-groups'] ?? [];
      return {
        artist: a.name,
        albums: groups
          .map((g) => ({ title: g.title, year: yearOf(g['first-release-date']) }))
          .sort((x, y) => (x.year ?? 9999) - (y.year ?? 9999)),
      };
    }),
  ).catch(() => null);
}

// ---- traced exports (build log) ----
export const soundtrackTracklist = (...args: Parameters<typeof soundtrackTracklistRaw>): ReturnType<typeof soundtrackTracklistRaw> =>
  traced('musicbrainz', 'soundtrack tracklist', { work: args[0], composers: args[1], type: args[2] }, () => soundtrackTracklistRaw(...args), {
    summarize: (r) => (r ? { album: r.title, artist: r.artist, year: r.year, tracks: r.tracks.length, first: r.tracks.slice(0, 10).map((t) => t.title) } : r),
  }) as ReturnType<typeof soundtrackTracklistRaw>;

export const composerSoundtracks = (...args: Parameters<typeof composerSoundtracksRaw>): ReturnType<typeof composerSoundtracksRaw> =>
  traced('musicbrainz', "composer's soundtracks", { name: args[0] }, () => composerSoundtracksRaw(...args), {
    summarize: (r) => (r ? { artist: r.artist, albums: r.albums.map((a) => `${a.title}${a.year ? ` (${a.year})` : ''}`) } : r),
  }) as ReturnType<typeof composerSoundtracksRaw>;
