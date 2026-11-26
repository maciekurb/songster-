/**
 * MusicBrainz metadata lookups backed exclusively by the local MusicBrainz database shards
 * (public/mbdata/, built from the official CC0 dump by scripts/build-mb-index.py).
 * Never calls the rate-limited live musicbrainz.org HTTP API.
 */
import { traced } from '../services/trace';
import { localComposer, localSoundtrack, localSoundtrackYear, localYear } from './mbLocal';
import { cleanTrackTitle, type Medium } from '../lib/normalize';

/** Titles like "Power Sector (A Locksmith's Folly)" or "Song - 2011 Remaster" normalize cleaner without the suffix. */
export function queryTitle(title: string): string {
  return title.replace(/\s*[([].*?[)\]]/g, '').replace(/\s+-\s+.*$/, '').trim() || title;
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

/**
 * Earliest first-release year per song from the local MusicBrainz database shards
 * (songs table `y/`, then soundtrack `s/` and composer `c/` shards when work/album is present).
 */
export async function firstReleaseYears(
  items: { artist: string; title: string; work?: string; album?: string }[],
  onEach?: (done: number) => void,
  signal?: AbortSignal,
): Promise<(number | null)[]> {
  const out: (number | null)[] = new Array(items.length).fill(null);
  if (!items.length) return out;

  const cleanedItems = items.map((it) => ({ ...it, title: cleanTrackTitle(it.title) }));
  let done = 0;

  // Lookup in modest batches so progress updates smoothly and abort is respected.
  const BATCH = 25;
  for (let start = 0; start < cleanedItems.length; start += BATCH) {
    if (signal?.aborted) break;
    const slice = cleanedItems.slice(start, start + BATCH);
    const results = await Promise.all(
      slice.map(async (it) => {
        const y = await localYear(it.artist, it.title).catch(() => undefined);
        if (typeof y === 'number') return y;
        if (it.work || it.album) {
          const sy = await localSoundtrackYear(it.artist, it.title, { work: it.work, album: it.album }).catch(() => undefined);
          if (typeof sy === 'number') return sy;
        }
        return null;
      }),
    );
    for (let j = 0; j < results.length; j++) {
      out[start + j] = results[j];
    }
    done += results.length;
    onEach?.(done);
  }
  return out;
}

export interface MbSoundtrack {
  id: string;
  title: string;
  artist: string;
  year: number | null;
  tracks: { title: string; artist: string }[];
}

/** Official soundtrack album and tracklist for a work (film / game / series), from local MusicBrainz shards. */
async function soundtrackTracklistRaw(work: string, composers: string[] = [], type?: Medium, year?: number | null): Promise<MbSoundtrack | null> {
  const local = await localSoundtrack(work, composers, type, year).catch(() => undefined);
  return local ?? null;
}

/** Soundtrack albums by a composer (e.g. "Kai Rosenkranz" → Gothic, Gothic II, Gothic 3, Risen…), from local shards. */
async function composerSoundtracksRaw(name: string): Promise<{ artist: string; albums: { title: string; year: number | null }[] } | null> {
  const local = await localComposer(name).catch(() => undefined);
  return local ?? null;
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
