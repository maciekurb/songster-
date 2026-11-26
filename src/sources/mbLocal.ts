/**
 * Offline MusicBrainz index (public/mbdata, built by scripts/build-mb-index.py from the CC0 dump).
 * Small JSON shards are fetched on demand and cached (service worker + memory). Every function
 * returns `undefined` when the index isn't installed, so callers fall back to the live API.
 */
import { traced } from '../services/trace';
import {
  REWORK_RE,
  VARIOUS_ARTISTS_RE,
  albumFitsMedium,
  albumMatchesWork,
  artistMatches,
  cleanTrackTitle,
  compareSoundtrackAlbums,
  normArtist,
  titleMatches,
  trackKey,
  workFromAlbum,
  type Medium,
} from '../lib/normalize';

export interface MbIndexManifest {
  version: number;
  built: string;
  songs: number;
  soundtracks: number;
  composers: number;
}

export interface LocalSoundtrack {
  id: string;
  title: string;
  artist: string;
  year: number | null;
  tracks: { title: string; artist: string }[];
}

const BASE = `${import.meta.env.BASE_URL ?? './'}mbdata`;

/** Must match shard_of() in scripts/build-mb-index.py. */
export function shardOf(s: string): string {
  const t = s.toLowerCase().normalize('NFD').replace(/ł/g, 'l').replace(/[̀-ͯ]/g, '').trim().replace(/^the\s+/, '');
  const latin = t.replace(/[^a-z0-9]/g, '');
  if (latin) return (latin + '_').slice(0, 2);
  const first = [...t].find((c) => !/\s/.test(c));
  return first ? `x${first.codePointAt(0)! % 97}` : '__';
}

async function getJson<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${BASE}/${path}`);
    // The dev server / SPA fallback answers missing files with index.html.
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

let manifestP: Promise<MbIndexManifest | null> | null = null;
export function mbIndex(): Promise<MbIndexManifest | null> {
  return (manifestP ??= getJson<MbIndexManifest>('manifest.json').then((m) => (m && m.version === 1 ? m : null)));
}

const shards = new Map<string, Promise<unknown>>();
function shard<T>(kind: 'y' | 's' | 'c', key: string): Promise<T | null> {
  const k = `${kind}/${key}`;
  if (!shards.has(k)) shards.set(k, getJson<T>(`${k}.json`));
  return shards.get(k) as Promise<T | null>;
}

type YearRow = [string, string, number];
const yearMaps = new Map<string, Map<string, number>>();

/** Original release year from the index: number, null (not in index), undefined (no index). */
async function localYearRaw(artist: string, title: string): Promise<number | null | undefined> {
  if (!(await mbIndex())) return undefined;
  const cleaned = cleanTrackTitle(title);
  const key = shardOf(artist);
  let map = yearMaps.get(key);
  if (!map) {
    const rows = (await shard<YearRow[]>('y', key)) ?? [];
    map = new Map();
    for (const [a, t, y] of rows) {
      const k = trackKey(a, t);
      const prev = map.get(k);
      if (prev === undefined || y < prev) map.set(k, y);
    }
    yearMaps.set(key, map);
  }
  const exact = map.get(trackKey(artist, cleaned));
  if (exact !== undefined) return exact;
  // Same artist, slightly different title spelling.
  const na = normArtist(artist);
  for (const [k, y] of map) {
    const [ka, kt] = k.split('|');
    if (ka === na && titleMatches(kt, cleaned, 0.9)) return y;
  }
  return null;
}

type StRow = [string, string, number | null, string[]];

/** True if any credited composer/artist in a multi-artist string matches `artist`. */
function anyArtistMatches(credit: string, artist: string): boolean {
  if (!credit || VARIOUS_ARTISTS_RE.test(credit.trim())) return false;
  if (artistMatches(credit, artist)) return true;
  return credit.split(/\s*(?:,|&|\band\b|feat\.?|ft\.?|featuring)\s*/i).some((part) => part.trim() && artistMatches(part, artist));
}

/**
 * Original release year for a soundtrack track from the 98k offline soundtrack (`s/`) and
 * 35k composer (`c/`) shards. Requires composer match so licensed pop songs on "Various Artists"
 * soundtracks are never misdated to the movie/game's year.
 */
async function localSoundtrackYearRaw(
  artist: string,
  title: string,
  opts: { work?: string; album?: string } = {},
): Promise<number | null | undefined> {
  if (!(await mbIndex())) return undefined;
  const candidates = [...new Set([opts.work, opts.album ? workFromAlbum(opts.album) : '', opts.album].map((s) => s?.trim() ?? '').filter((s) => s.length >= 2))];
  if (!candidates.length) return null;

  const cleaned = cleanTrackTitle(title);
  const allowRework = candidates.some((c) => REWORK_RE.test(c));
  const shardKeys = [...new Set(candidates.map(shardOf))];
  const shardLists = await Promise.all(shardKeys.map((k) => shard<StRow[]>('s', k)));

  const trackHits: number[] = [];
  const albumHits: number[] = [];
  for (const rows of shardLists) {
    if (!rows) continue;
    for (const [stTitle, stArtist, stYear, stTracks] of rows) {
      if (typeof stYear !== 'number') continue;
      if (!allowRework && REWORK_RE.test(stTitle)) continue;
      if (!anyArtistMatches(stArtist, artist)) continue;
      if (!candidates.some((c) => albumMatchesWork(stTitle, c))) continue;
      if (stTracks.some((tr) => titleMatches(tr, cleaned, 0.85))) trackHits.push(stYear);
      else albumHits.push(stYear);
    }
  }
  if (trackHits.length) return Math.min(...trackHits);
  if (albumHits.length) return Math.min(...albumHits);

  // Fallback: check composer's soundtrack list (`c/` shard) for matching work/album.
  const compData = (await shard<ComposerShard>('c', shardOf(artist))) ?? {};
  const compKey = Object.keys(compData).find((k) => anyArtistMatches(k, artist));
  if (compKey) {
    const compYears = compData[compKey]
      .filter(([albTitle, y]) => typeof y === 'number' && (allowRework || !REWORK_RE.test(albTitle)) && candidates.some((c) => albumMatchesWork(albTitle, c)))
      .map(([, y]) => y as number);
    if (compYears.length) return Math.min(...compYears);
  }
  return null;
}


/** Official soundtrack album + tracklist for a work, from the index. */
async function localSoundtrackRaw(work: string, composers: string[] = [], type?: Medium, workYear?: number | null): Promise<LocalSoundtrack | null | undefined> {
  if (!(await mbIndex())) return undefined;
  const placeholder = /^\s*(\[.*\]|track\s*\d+|untitled|\d+)\s*$/i;
  const rows = ((await shard<StRow[]>('s', shardOf(work))) ?? []).map((r): StRow => [r[0], r[1], r[2], r[3].filter((t) => !placeholder.test(t))]);
  const byComposer = (r: StRow) => composers.some((c) => artistMatches(r[1], c));
  const best = rows
    .filter((r) => albumMatchesWork(r[0], work) && albumFitsMedium(r[0], type) && (!REWORK_RE.test(r[0]) || REWORK_RE.test(work)) && r[3].length > 0)
    // e.g. "Volume Alpha" 2011 for Minecraft 2011, not "Volume Beta" 2013.
    .sort((a, b) => compareSoundtrackAlbums({ title: a[0], byComposer: byComposer(a), year: a[2], extra: a[3].length }, { title: b[0], byComposer: byComposer(b), year: b[2], extra: b[3].length }, workYear))[0];
  if (!best) return null;
  const [title, artist, year, tracks] = best;
  return { id: '', title, artist, year, tracks: tracks.map((t) => ({ title: t, artist })) };
}

type ComposerShard = Record<string, [string, number | null][]>;

/** A composer's soundtrack albums from the index. */
async function localComposerRaw(name: string): Promise<{ artist: string; albums: { title: string; year: number | null }[] } | null | undefined> {
  if (!(await mbIndex())) return undefined;
  const data = (await shard<ComposerShard>('c', shardOf(name))) ?? {};
  const keys = Object.keys(data);
  const key = keys.find((k) => normArtist(k) === normArtist(name)) ?? keys.find((k) => artistMatches(k, name));
  if (!key) return null;
  return {
    artist: key,
    albums: data[key].map(([title, year]) => ({ title, year })).sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999)),
  };
}

// ---- traced exports (build log) ----
export const localYear = (...args: Parameters<typeof localYearRaw>): ReturnType<typeof localYearRaw> =>
  traced('mb-index', 'original year', { artist: args[0], title: args[1] }, () => localYearRaw(...args)) as ReturnType<typeof localYearRaw>;

export const localSoundtrackYear = (...args: Parameters<typeof localSoundtrackYearRaw>): ReturnType<typeof localSoundtrackYearRaw> =>
  traced('mb-index', 'soundtrack year', { artist: args[0], title: args[1], ...args[2] }, () => localSoundtrackYearRaw(...args)) as ReturnType<typeof localSoundtrackYearRaw>;

export const localSoundtrack = (...args: Parameters<typeof localSoundtrackRaw>): ReturnType<typeof localSoundtrackRaw> =>
  traced('mb-index', 'soundtrack tracklist', { work: args[0], composers: args[1], type: args[2], year: args[3] }, () => localSoundtrackRaw(...args), { summarize: (r) => (r ? { album: r.title, artist: r.artist, year: r.year, tracks: r.tracks.length, first: r.tracks.slice(0, 10).map((t) => t.title) } : r) }) as ReturnType<typeof localSoundtrackRaw>;

export const localComposer = (...args: Parameters<typeof localComposerRaw>): ReturnType<typeof localComposerRaw> =>
  traced('mb-index', "composer's soundtracks", { name: args[0] }, () => localComposerRaw(...args), { summarize: (r) => (r ? { artist: r.artist, albums: r.albums.map((a) => `${a.title}${a.year ? ` (${a.year})` : ''}`) } : r) }) as ReturnType<typeof localComposerRaw>;
