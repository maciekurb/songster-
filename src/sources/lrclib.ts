/**
 * LRCLIB (https://lrclib.net/api/) — free, keyless, CORS-enabled lyrics API.
 * Used on-demand for optional "Lyric hint" lines during gameplay, with automatic redaction
 * of lines containing the song title or artist name so hints don't spoil the answer.
 */
import { cached } from '../db/schema';
import { traced } from '../services/trace';

const API = 'https://lrclib.net/api/get';

export interface LrcResponse {
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

const NON_LYRIC = /^\[.*\]$|^\(.*\)$|^(verse|chorus|bridge|intro|outro|refren|zwrotka|instrumental)\b/i;

/** Pick up to `maxLines` memorable non-spoiler lines from plain or LRC-synced lyrics. */
export function pickLyricHint(data: LrcResponse | null, artist: string, title: string, maxLines = 2): string[] {
  const raw = data?.plainLyrics || data?.syncedLyrics?.replace(/^\[\d{2}:\d{2}(?:\.\d{1,3})?\]\s*/gm, '') || '';
  if (!raw.trim()) return [];
  const cleanTitle = title.replace(/\s*[([].*?[)\]]/g, '').trim().toLowerCase();
  const titleWords = cleanTitle.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4);
  const artistWords = artist.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4);

  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 16 && l.length <= 110 && !NON_LYRIC.test(l));

  const safe = lines.filter((line) => {
    const low = line.toLowerCase();
    if (cleanTitle.length >= 4 && low.includes(cleanTitle)) return false;
    if (titleWords.length >= 2 && titleWords.every((w) => low.includes(w))) return false;
    if (artistWords.some((w) => low.includes(w))) return false;
    return true;
  });

  const pool = safe.length >= maxLines ? safe : lines;
  if (!pool.length) return [];
  // Skip opening filler when enough lines exist; take a contiguous pair from ~25% into the song.
  const start = pool.length > 6 ? Math.floor(pool.length * 0.25) : 0;
  return pool.slice(start, start + maxLines);
}

async function fetchLyricsRaw(artist: string, title: string): Promise<LrcResponse | null> {
  const key = `lrclib:${artist.toLowerCase()}|${title.toLowerCase()}`;
  return cached(key, 30 * 864e5, async () => {
    const qs = new URLSearchParams({ artist_name: artist, track_name: title });
    const res = await fetch(`${API}?${qs}`, { signal: AbortSignal.timeout(10_000) });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`LRCLIB HTTP ${res.status}`);
    return (await res.json()) as LrcResponse;
  }).catch(() => null);
}

export async function getLyricHint(artist: string, title: string): Promise<string[]> {
  const data = await traced('lrclib', 'get lyrics', { artist, title }, () => fetchLyricsRaw(artist, title), {
    summarize: (r) => (r?.plainLyrics || r?.syncedLyrics ? 'found' : 'none'),
  });
  return pickLyricHint(data, artist, title);
}
