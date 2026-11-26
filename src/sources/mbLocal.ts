/**
 * Local MusicBrainz database index (public/mbdata, built by scripts/build-mb-index.py from the CC0 dump).
 * Small JSON shards are fetched on demand and cached (service worker + memory).
 *
 * Supports v2 (grouped hash-bucketed y/<hex>.json: {artistKey: {titleKey: year}})
 * and legacy v1 (flat prefix-sharded y/<xx>.json: [[artist, title, year], ...]).
 */
import { traced } from '../services/trace';
import { fetchLocalIndexJson, resetLocalHostState } from './localIndex';
import {
  REWORK_RE,
  VARIOUS_ARTISTS_RE,
  albumFitsMedium,
  albumMatchesWork,
  artistMatches,
  cleanTrackTitle,
  cleanWorkTitle,
  compareSoundtrackAlbums,
  isGenericScoreTitle,
  normArtist,
  normTitle,
  similarity,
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
  yBuckets?: number;
  minCount?: number;
}

export interface LocalSoundtrack {
  id: string;
  title: string;
  artist: string;
  year: number | null;
  tracks: { title: string; artist: string }[];
}

const BASE = `${import.meta.env.BASE_URL ?? './'}mbdata`;
const hasOwn = Object.prototype.hasOwnProperty;
const utf8 = new TextEncoder();

const FEAT_SPLIT_RE = /\s+(?:feat\.?|ft\.?|featuring|&|and|x|with|,)\s+/i;
const TITLE_PARENS_RE = /\s*[([].*?(?:remaster|version|edit|mix|mono|stereo|live|from|feat|ft\.|theme|soundtrack|ost|deluxe|anniversary).*?[)\]]/gi;
const TITLE_DASH_RE = /\s+-\s+.*(?:remaster|version|edit|mix|live|mono|stereo).*$/i;

function stripUnicode(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Normalized artist key for v2 y/ shards. Must match artist_key() in scripts/build-mb-index.py. */
export function artistKey(s: string): string {
  const k = normArtist(s);
  if (k) return k;
  const primary = s.split(FEAT_SPLIT_RE)[0] ?? s;
  return stripUnicode(primary);
}

/** Normalized title key for v2 y/ shards. Must match title_key() in scripts/build-mb-index.py. */
export function titleKey(s: string): string {
  const cleaned = cleanTrackTitle(s);
  const k = normTitle(cleaned);
  if (k) return k;
  const stripped = cleaned.replace(TITLE_PARENS_RE, '').replace(TITLE_DASH_RE, '');
  return stripUnicode(stripped);
}

/** 32-bit FNV-1a hash over UTF-8 bytes. Must match fnv1a32() in scripts/build-mb-index.py. */
export function fnv1a32(s: string): number {
  let h = 0x811c9dc5;
  for (const b of utf8.encode(s)) {
    h ^= b;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Uniform hash shard filename for v2 y/ shards. Must match y_shard_name(y_bucket_of(...)) in Python. */
export function yShardOf(artist: string, buckets = 2048): string {
  const key = artistKey(artist);
  const bucket = fnv1a32(key) % buckets;
  const width = Math.max(2, (buckets - 1).toString(16).length);
  return bucket.toString(16).padStart(width, '0');
}

/** Prefix shard name for s/ and c/ (and legacy v1 y/). Must match shard_of() in scripts/build-mb-index.py. */
export function shardOf(s: string): string {
  const t = s.toLowerCase().normalize('NFD').replace(/ł/g, 'l').replace(/[\u0300-\u036f]/g, '').trim().replace(/^the\s+/, '');
  const latin = t.replace(/[^a-z0-9]/g, '');
  if (latin) return (latin + '_').slice(0, 2);
  const first = [...t].find((c) => !/\s/.test(c));
  return first ? `x${first.codePointAt(0)! % 97}` : '__';
}

let manifestP: Promise<MbIndexManifest | null> | null = null;
export function mbIndex(): Promise<MbIndexManifest | null> {
  if (!manifestP) {
    const p = fetchLocalIndexJson<MbIndexManifest>(`${BASE}/manifest.json`).then((res) => {
      if (res.status === 'unreachable') {
        if (manifestP === p) manifestP = null;
        return null;
      }
      return res.status === 'ok' && (res.data.version === 2 || res.data.version === 1) ? res.data : null;
    });
    manifestP = p;
  }
  return manifestP;
}

const shards = new Map<string, Promise<unknown>>();
function shard<T>(kind: 'y' | 's' | 'c', key: string): Promise<T | null> {
  const k = `${kind}/${key}`;
  if (!shards.has(k)) {
    const p = fetchLocalIndexJson<T>(`${BASE}/${k}.json`).then((res) => {
      if (res.status === 'unreachable') {
        if (shards.get(k) === p) shards.delete(k);
        return null;
      }
      return res.status === 'ok' ? res.data : null;
    });
    shards.set(k, p);
  }
  return shards.get(k) as Promise<T | null>;
}

/** Reset cached manifest, shards, and host reachability state (for tests). */
export function resetMbLocalCache(): void {
  manifestP = null;
  shards.clear();
  yearMapsV1.clear();
  resetLocalHostState();
}

type YearRowV1 = [string, string, number];
type YearShardV2 = Record<string, Record<string, number>>;
const yearMapsV1 = new Map<string, Map<string, number>>();

function stripTitleSuffix(title: string): string {
  return title.replace(/\s*[([].*?[)\]]/g, '').replace(/\s+-\s+.*$/, '').trim() || title;
}

/** Original release year from the local database: number, null (not in index), undefined (no index). */
async function localYearRaw(artist: string, title: string): Promise<number | null | undefined> {
  const manifest = await mbIndex();
  if (!manifest) return undefined;
  const cleaned = cleanTrackTitle(title);

  if (manifest.version >= 2) {
    const akey = artistKey(artist);
    if (!akey) return null;
    const buckets = manifest.yBuckets ?? 2048;
    const data = await shard<YearShardV2>('y', yShardOf(artist, buckets));
    if (!data || !hasOwn.call(data, akey)) return null;
    const titles = data[akey];

    const nt = titleKey(cleaned);
    if (nt && hasOwn.call(titles, nt)) return titles[nt];

    // Also try without arbitrary parenthetical/dash subtitle, e.g. "Power Sector (A Locksmith's Folly)".
    const bare = stripTitleSuffix(cleaned);
    const nBare = bare !== cleaned ? titleKey(bare) : '';
    if (nBare && hasOwn.call(titles, nBare)) return titles[nBare];

    // Slightly different spelling among this artist's songs only.
    for (const [kt, y] of Object.entries(titles)) {
      if (titleMatches(kt, cleaned, 0.9) || (nBare && titleMatches(kt, bare, 0.9)) || (nt && similarity(kt, nt) >= 0.9)) {
        return y;
      }
    }
    return null;
  }

  // Legacy v1 flat prefix-sharded format.
  const key = shardOf(artist);
  let map = yearMapsV1.get(key);
  if (!map) {
    const rows = (await shard<YearRowV1[]>('y', key)) ?? [];
    map = new Map();
    for (const [a, t, y] of rows) {
      const k = trackKey(a, t);
      const prev = map.get(k);
      if (prev === undefined || y < prev) map.set(k, y);
    }
    yearMapsV1.set(key, map);
  }
  const exact = map.get(trackKey(artist, cleaned));
  if (exact !== undefined) return exact;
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

export interface LocalSoundtrackMatch {
  /** Clean game / movie / TV series title for card display. */
  work: string;
  /** Matched soundtrack album title from MusicBrainz. */
  album: string;
  /** Credited soundtrack artist / composer. */
  artist: string;
  /** Earliest release year of the matching soundtrack in MusicBrainz, or null. */
  year: number | null;
  /** How the match was established. */
  matchedBy: 'album+track' | 'album' | 'composer-album' | 'composer-tracklist';
  /** True when the matched album is a "Various Artists" compilation (licensed pop songs, not original composer score). */
  variousArtists?: boolean;
}

/**
 * Match a track against the offline soundtrack (`s/`) and composer (`c/`) shards.
 * Works even when Deezer's album title omits "Soundtrack" / "OST" (e.g. "Minecraft - Volume Alpha",
 * "The Witcher 3: Wild Hunt", "Hollow Knight", "Interstellar").
 * Also identifies "Various Artists" soundtrack compilations (with `year: null` and `variousArtists: true`)
 * so callers never misdate or mis-tag pre-existing licensed pop songs.
 */
async function localSoundtrackMatchRaw(
  artist: string,
  title: string,
  opts: { work?: string; album?: string } = {},
): Promise<LocalSoundtrackMatch | null | undefined> {
  if (!(await mbIndex())) return undefined;
  const cleaned = cleanTrackTitle(title);
  const candidates = [
    ...new Set(
      [opts.work, opts.album ? workFromAlbum(opts.album) : '', opts.album ? cleanWorkTitle(opts.album) : '', opts.album]
        .map((s) => s?.trim() ?? '')
        .filter((s) => s.length >= 2),
    ),
  ];

  if (candidates.length) {
    const allowRework = candidates.some((c) => REWORK_RE.test(c));
    const shardKeys = [...new Set(candidates.map(shardOf))];
    const shardLists = await Promise.all(shardKeys.map((k) => shard<StRow[]>('s', k)));

    const trackHits: StRow[] = [];
    const albumHits: StRow[] = [];
    let vaHit: StRow | null = null;
    for (const rows of shardLists) {
      if (!rows) continue;
      for (const row of rows) {
        const [stTitle, stArtist, , stTracks] = row;
        if (!allowRework && REWORK_RE.test(stTitle)) continue;
        if (!candidates.some((c) => albumMatchesWork(stTitle, c))) continue;
        if (anyArtistMatches(stArtist, artist)) {
          if (stTracks.some((tr) => titleMatches(tr, cleaned, 0.85))) trackHits.push(row);
          else albumHits.push(row);
        } else if (VARIOUS_ARTISTS_RE.test(stArtist.trim())) {
          if (!vaHit || (typeof row[2] === 'number' && (typeof vaHit[2] !== 'number' || row[2] < vaHit[2]))) {
            vaHit = row;
          }
        }
      }
    }

    const pickEarliest = (list: StRow[]) => {
      const dated = list.filter((r) => typeof r[2] === 'number');
      const sorted = (dated.length ? dated : list).sort((a, b) => (a[2] ?? 9999) - (b[2] ?? 9999) || a[0].length - b[0].length);
      return sorted[0];
    };

    if (trackHits.length) {
      const best = pickEarliest(trackHits);
      return { work: cleanWorkTitle(best[0]), album: best[0], artist: best[1], year: best[2], matchedBy: 'album+track' };
    }
    if (albumHits.length) {
      const best = pickEarliest(albumHits);
      return { work: cleanWorkTitle(best[0]), album: best[0], artist: best[1], year: best[2], matchedBy: 'album' };
    }

    // Fallback: check composer's soundtrack list (`c/` shard) for matching work/album.
    const compData = (await shard<ComposerShard>('c', shardOf(artist))) ?? {};
    const compKey = Object.keys(compData).find((k) => anyArtistMatches(k, artist));
    if (compKey) {
      const matching = compData[compKey]
        .filter(([albTitle]) => (allowRework || !REWORK_RE.test(albTitle)) && candidates.some((c) => albumMatchesWork(albTitle, c)))
        .sort((a, b) => (a[1] ?? 9999) - (b[1] ?? 9999) || a[0].length - b[0].length);
      if (matching.length) {
        const [albTitle, y] = matching[0];
        return { work: cleanWorkTitle(albTitle), album: albTitle, artist: compKey, year: y, matchedBy: 'composer-album' };
      }
    }

    if (vaHit) {
      return { work: cleanWorkTitle(vaHit[0]), album: vaHit[0], artist: vaHit[1], year: null, matchedBy: 'album', variousArtists: true };
    }
  }

  // Reverse lookup for tracks on generic compilations / singles: if the artist is a known soundtrack
  // composer in `c/`, check their soundtracks in `s/` for an unambiguous tracklist match.
  if (!isGenericScoreTitle(cleaned)) {
    const compData = (await shard<ComposerShard>('c', shardOf(artist))) ?? {};
    const compKey = Object.keys(compData).find((k) => anyArtistMatches(k, artist));
    if (compKey) {
      const compAlbums = compData[compKey].filter(([albTitle]) => !REWORK_RE.test(albTitle)).slice(0, 30);
      const sKeys = [...new Set(compAlbums.map(([albTitle]) => shardOf(albTitle)))];
      const sLists = await Promise.all(sKeys.map((k) => shard<StRow[]>('s', k)));
      const byWork = new Map<string, StRow[]>();
      for (const rows of sLists) {
        if (!rows) continue;
        for (const row of rows) {
          const [stTitle, stArtist, , stTracks] = row;
          if (REWORK_RE.test(stTitle)) continue;
          if (!anyArtistMatches(stArtist, artist)) continue;
          if (!stTracks.some((tr) => titleMatches(tr, cleaned, 0.88))) continue;
          const wk = normTitle(cleanWorkTitle(stTitle));
          if (!wk) continue;
          const bucket = byWork.get(wk);
          if (bucket) bucket.push(row);
          else byWork.set(wk, [row]);
        }
      }
      // Only attach when unambiguously linked to a single work.
      if (byWork.size === 1) {
        const hits = [...byWork.values()][0].sort((a, b) => (a[2] ?? 9999) - (b[2] ?? 9999) || a[0].length - b[0].length);
        const best = hits[0];
        return { work: cleanWorkTitle(best[0]), album: best[0], artist: best[1], year: best[2], matchedBy: 'composer-tracklist' };
      }
    }
  }

  return null;
}

/** True when `artist` appears as a soundtrack composer in the offline `c/` shard. */
export async function isKnownComposer(artist: string): Promise<boolean> {
  if (!(await mbIndex())) return false;
  const compData = (await shard<ComposerShard>('c', shardOf(artist))) ?? {};
  return Object.keys(compData).some((k) => anyArtistMatches(k, artist));
}

/**
 * Original release year for a soundtrack track from the offline soundtrack (`s/`) and
 * composer (`c/`) shards. Requires composer match so licensed pop songs on "Various Artists"
 * soundtracks are never misdated to the movie/game's year.
 */
async function localSoundtrackYearRaw(
  artist: string,
  title: string,
  opts: { work?: string; album?: string } = {},
): Promise<number | null | undefined> {
  const m = await localSoundtrackMatchRaw(artist, title, opts);
  if (m === undefined) return undefined;
  if (!m || m.variousArtists) return null;
  return m.year;
}

/** Official soundtrack album + tracklist for a work, from the local index. */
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

/** A composer's soundtrack albums from the local index. */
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

export const localSoundtrackMatch = (...args: Parameters<typeof localSoundtrackMatchRaw>): ReturnType<typeof localSoundtrackMatchRaw> =>
  traced('mb-index', 'soundtrack match', { artist: args[0], title: args[1], ...args[2] }, () => localSoundtrackMatchRaw(...args)) as ReturnType<typeof localSoundtrackMatchRaw>;

export const localSoundtrackYear = (...args: Parameters<typeof localSoundtrackYearRaw>): ReturnType<typeof localSoundtrackYearRaw> =>
  traced('mb-index', 'soundtrack year', { artist: args[0], title: args[1], ...args[2] }, () => localSoundtrackYearRaw(...args)) as ReturnType<typeof localSoundtrackYearRaw>;

export const localSoundtrack = (...args: Parameters<typeof localSoundtrackRaw>): ReturnType<typeof localSoundtrackRaw> =>
  traced('mb-index', 'soundtrack tracklist', { work: args[0], composers: args[1], type: args[2], year: args[3] }, () => localSoundtrackRaw(...args), { summarize: (r) => (r ? { album: r.title, artist: r.artist, year: r.year, tracks: r.tracks.length, first: r.tracks.slice(0, 10).map((t) => t.title) } : r) }) as ReturnType<typeof localSoundtrackRaw>;

export const localComposer = (...args: Parameters<typeof localComposerRaw>): ReturnType<typeof localComposerRaw> =>
  traced('mb-index', "composer's soundtracks", { name: args[0] }, () => localComposerRaw(...args), { summarize: (r) => (r ? { artist: r.artist, albums: r.albums.map((a) => `${a.title}${a.year ? ` (${a.year})` : ''}`) } : r) }) as ReturnType<typeof localComposerRaw>;
