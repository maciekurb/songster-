import { cached } from '../db/schema';
import { checkAbort, jsonp, rateLimiter } from '../lib/net';
import { traced } from '../services/trace';
import { artistMatches, titleMatches } from '../lib/normalize';

// Deezer allows ~50 requests / 5 s per client.
const limit = rateLimiter(120, 4);
const API = 'https://api.deezer.com';

export interface DzTrack {
  id: number;
  title: string;
  title_short?: string;
  preview: string;
  rank?: number;
  readable?: boolean;
  release_date?: string;
  isrc?: string;
  artist: { id: number; name: string };
  album?: { id: number; title: string; cover_medium?: string; release_date?: string };
}

export interface DzPlaylist {
  id: number;
  title: string;
  nb_tracks: number;
  fans?: number;
  description?: string;
  picture_small?: string;
  picture_medium?: string;
  user?: { name: string };
  /** Top tracks returned by `/playlist/:id` for instant peek & inside-playlist fuzzy filtering. */
  sampleTracks?: DzTrack[];
  /** True once `/playlist/:id` metadata (`fans`, `sampleTracks`) has been loaded. */
  hydrated?: boolean;
}

export interface DzArtist {
  id: number;
  name: string;
  nb_fan?: number;
}

export interface DzAlbum {
  id: number;
  title: string;
  record_type?: string;
  cover_medium?: string;
  release_date?: string;
  artist: { id: number; name: string };
  nb_tracks?: number;
}

interface DzList<T> {
  data?: T[];
  total?: number;
  next?: string;
  error?: { message: string };
}

/** Short, readable summary of a Deezer response for the build log. */
function summarizeDz(r: unknown): unknown {
  const o = r as { data?: unknown[]; total?: number; title?: string; artist?: { name: string }; preview?: string };
  const item = (x: unknown) => {
    const d = x as { title?: string; name?: string; artist?: { name: string }; nb_tracks?: number; preview?: string };
    return `${d.artist?.name ? `${d.artist.name} – ` : ''}${d.title ?? d.name ?? '?'}${d.nb_tracks ? ` (${d.nb_tracks} tracks)` : ''}${d.preview === '' ? ' [no preview]' : ''}`;
  };
  if (Array.isArray(o?.data)) return { count: o.data.length, total: o.total, items: o.data.slice(0, 10).map(item) };
  return o?.title ? item(o) : o;
}

function call<T>(path: string): Promise<T> {
  const endpoint = path.split('?')[0].replace(/\/\d+/g, '/:id');
  const query = Object.fromEntries(new URLSearchParams(path.split('?')[1] ?? ''));
  return traced('deezer', endpoint, { path: path.split('?')[0], ...query }, () => rawCall<T>(path), { summarize: summarizeDz });
}

function rawCall<T>(path: string): Promise<T> {
  return limit(async () => {
    const res = await jsonp<T & { error?: { message?: string; code?: number } }>(`${API}${path}${path.includes('?') ? '&' : '?'}output=jsonp`);
    if (res && typeof res === 'object' && 'error' in res && res.error) {
      // Quota exceeded: retry once after a pause.
      if (res.error.code === 4) {
        await new Promise((r) => setTimeout(r, 5000));
        return jsonp<T>(`${API}${path}${path.includes('?') ? '&' : '?'}output=jsonp`);
      }
      throw new Error(`Deezer: ${res.error.message ?? 'error'}`);
    }
    return res;
  });
}

const q = encodeURIComponent;

export async function searchTracks(query: string, max = 10): Promise<DzTrack[]> {
  const r = await call<DzList<DzTrack>>(`/search?q=${q(query)}&limit=${max}`);
  return (r.data ?? []).filter(isValidTrack);
}

export async function searchPlaylistsPage(query: string, limit = 50, index = 0): Promise<{ items: DzPlaylist[]; total: number }> {
  const r = await call<DzList<DzPlaylist>>(`/search/playlist?q=${q(query)}&limit=${limit}&index=${index}`);
  const items = (r.data ?? []).filter((p) => typeof p?.id === 'number' && typeof p?.title === 'string');
  return { items, total: typeof r.total === 'number' ? r.total : items.length };
}

export async function searchPlaylists(query: string, max = 50): Promise<DzPlaylist[]> {
  return (await searchPlaylistsPage(query, max, 0)).items;
}

/**
 * Fetch playlist details (including real `fans` likes count and up to 60 sample tracks).
 * Cached in IndexedDB for 24 h so repeat searches and peeks are instant.
 */
export async function getPlaylist(id: number): Promise<DzPlaylist | null> {
  try {
    return await cached(`dzpl2:${id}`, 24 * 864e5, async () => {
      const p = await call<DzPlaylist & { tracks?: { data?: DzTrack[] } }>(`/playlist/${id}`);
      if (typeof p?.id !== 'number' || typeof p?.title !== 'string') return null;
      return {
        id: p.id,
        title: p.title,
        nb_tracks: p.nb_tracks,
        fans: typeof p.fans === 'number' ? p.fans : 0,
        description: typeof p.description === 'string' ? p.description : undefined,
        picture_small: p.picture_small,
        picture_medium: p.picture_medium,
        user: p.user ? { name: p.user.name } : undefined,
        sampleTracks: (p.tracks?.data ?? []).filter(isValidTrack).slice(0, 60),
        hydrated: true,
      };
    });
  } catch {
    return null;
  }
}

const QUERY_FILLER_RE = /\b(best|top|most|popular|greatest|famous|ultimate|epic|classic|mix|songs?|music|tracks?|playlist|soundtracks?|ost|themes?)\b/gi;

/**
 * Rich playlist search for the human-curated UI:
 * - fetches up to 100 playlists (2 pages of 50) + broader fallback if few hits
 * - emits results immediately, then progressively hydrates `/playlist/:id` in batches
 *   to load real `fans` (likes) and inside-playlist track previews
 */
export async function searchPlaylistsRich(
  query: string,
  opts: {
    startIndex?: number;
    pages?: number;
    enrichLimit?: number;
    signal?: AbortSignal;
    onUpdate?: (items: DzPlaylist[], meta: { total: number; hydratedCount: number; enrichTotal: number }) => void;
  } = {},
): Promise<{ items: DzPlaylist[]; total: number }> {
  const startIndex = opts.startIndex ?? 0;
  const pages = opts.pages ?? 2;
  const seen = new Map<number, DzPlaylist>();
  let total = 0;

  for (let p = 0; p < pages; p++) {
    if (opts.signal?.aborted) return { items: [], total: 0 };
    const idx = startIndex + p * 50;
    const page = await searchPlaylistsPage(query, 50, idx);
    total = Math.max(total, page.total);
    for (const pl of page.items) {
      if (pl.nb_tracks >= 3 && !seen.has(pl.id)) seen.set(pl.id, pl);
    }
    if (page.items.length < 50 || idx + 50 >= total) break;
  }

  // Fuzzy fallback: if a specific multi-word query returned < 20 playlists, broaden by stripping filler words.
  if (startIndex === 0 && seen.size < 20 && !opts.signal?.aborted) {
    const core = query.replace(QUERY_FILLER_RE, ' ').replace(/\s+/g, ' ').trim();
    if (core.length >= 3 && core.toLowerCase() !== query.trim().toLowerCase()) {
      const extra = await searchPlaylistsPage(core, 50, 0).catch(() => ({ items: [] as DzPlaylist[], total: 0 }));
      total = Math.max(total, extra.total);
      for (const pl of extra.items) {
        if (pl.nb_tracks >= 3 && !seen.has(pl.id)) seen.set(pl.id, pl);
      }
    }
  }

  const list = [...seen.values()];
  const enrichLimit = Math.min(list.length, opts.enrichLimit ?? 40);
  opts.onUpdate?.([...list], { total, hydratedCount: 0, enrichTotal: enrichLimit });

  // Hydrate fans & sample tracks in small concurrent batches so the UI updates live.
  let hydratedCount = 0;
  for (let i = 0; i < enrichLimit; i += 4) {
    if (opts.signal?.aborted) break;
    const slice = list.slice(i, Math.min(enrichLimit, i + 4));
    const details = await Promise.all(slice.map((pl) => getPlaylist(pl.id)));
    details.forEach((d, j) => {
      if (d) list[i + j] = { ...list[i + j], ...d };
    });
    hydratedCount = Math.min(enrichLimit, i + slice.length);
    if (!opts.signal?.aborted) {
      opts.onUpdate?.([...list], { total, hydratedCount, enrichTotal: enrichLimit });
    }
  }

  return { items: list, total };
}

const PLAYLIST_TRACKS_PAGE_SIZE = 200;

export async function playlistTracks(
  id: number,
  max: number = Infinity,
  opts?: { signal?: AbortSignal; onPage?: (loaded: number, total?: number) => void },
): Promise<DzTrack[]> {
  const out: DzTrack[] = [];
  const seen = new Set<number>();
  let index = 0;

  while (out.length < max) {
    checkAbort(opts?.signal);
    const remaining = Number.isFinite(max) ? max - out.length : PLAYLIST_TRACKS_PAGE_SIZE;
    const pageLimit = Math.max(1, Math.min(PLAYLIST_TRACKS_PAGE_SIZE, remaining));
    const query = index > 0 ? `limit=${pageLimit}&index=${index}` : `limit=${pageLimit}`;
    const r = await call<DzList<DzTrack>>(`/playlist/${id}/tracks?${query}`);
    const raw = r.data ?? [];
    if (!raw.length) break;

    for (const item of raw) {
      if (!isValidTrack(item) || seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
      if (out.length >= max) break;
    }

    index += raw.length;
    opts?.onPage?.(out.length, typeof r.total === 'number' ? r.total : undefined);

    if (out.length >= max) break;
    if (typeof r.total === 'number' && index >= r.total) break;
    if (!r.next && typeof r.total !== 'number') break;
  }

  return out;
}

export async function searchAlbums(query: string, max = 8): Promise<DzAlbum[]> {
  const r = await call<DzList<DzAlbum>>(`/search/album?q=${q(query)}&limit=${max}`);
  return (r.data ?? []).filter((a) => typeof a?.id === 'number' && typeof a?.title === 'string');
}

export async function albumTracks(id: number): Promise<DzTrack[]> {
  const r = await call<DzList<DzTrack>>(`/album/${id}/tracks?limit=100`);
  return (r.data ?? []).filter(isValidTrack);
}

export async function searchArtists(query: string, max = 5): Promise<DzArtist[]> {
  const r = await call<DzList<DzArtist>>(`/search/artist?q=${q(query)}&limit=${max}`);
  return (r.data ?? []).filter((a) => typeof a?.id === 'number' && typeof a?.name === 'string');
}

/** The artist on Deezer with this name (exact-ish match), most fans first. */
export async function findArtist(name: string): Promise<DzArtist | null> {
  const list = await searchArtists(name, 5).catch(() => []);
  return list.filter((a) => artistMatches(a.name, name)).sort((a, b) => (b.nb_fan ?? 0) - (a.nb_fan ?? 0))[0] ?? null;
}

/** An artist's most popular tracks. */
export async function artistTop(id: number, max = 10): Promise<DzTrack[]> {
  const r = await call<DzList<DzTrack>>(`/artist/${id}/top?limit=${max}`);
  return (r.data ?? []).filter(isValidTrack);
}

export async function getTrack(id: number): Promise<DzTrack | null> {
  try {
    const t = await call<DzTrack>(`/track/${id}`);
    return isValidTrack(t) ? t : null;
  } catch {
    return null;
  }
}

/** Find the best Deezer match for artist + title. */
export async function findTrack(artist: string, title: string): Promise<DzTrack | null> {
  const strict = await searchTracks(`artist:"${artist}" track:"${title}"`, 10).catch(() => []);
  let best = pickBest(strict, artist, title);
  if (!best) {
    const loose = await searchTracks(`${artist} ${title}`, 15).catch(() => []);
    best = pickBest(loose, artist, title);
  }
  return best;
}

function pickBest(list: DzTrack[], artist: string, title: string): DzTrack | null {
  const ok = list.filter((t) => titleMatches(t.title_short ?? t.title, title) && artistMatches(t.artist.name, artist));
  if (!ok.length) return null;
  // Prefer playable, most popular.
  return ok.sort((a, b) => Number(!!b.preview) - Number(!!a.preview) || (b.rank ?? 0) - (a.rank ?? 0))[0];
}

/** Preview URLs are signed and expire; fetch a fresh one right before playing. */
export async function freshPreview(id: number): Promise<string | null> {
  const t = await getTrack(id);
  return t?.preview || null;
}

/** Parse a Deezer playlist link or bare id. */
export function parsePlaylistId(input: string): number | null {
  const m = /playlist\/(\d+)/.exec(input) ?? /^(\d{4,})$/.exec(input.trim());
  return m ? Number(m[1]) : null;
}

function isValidTrack(t: unknown): t is DzTrack {
  const x = t as DzTrack;
  return !!x && typeof x.id === 'number' && typeof x.title === 'string' && typeof x.artist?.name === 'string';
}
