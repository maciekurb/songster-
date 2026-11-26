import { jsonp, rateLimiter } from '../lib/net';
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
  picture_small?: string;
  picture_medium?: string;
  user?: { name: string };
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

export async function searchPlaylists(query: string, max = 15): Promise<DzPlaylist[]> {
  const r = await call<DzList<DzPlaylist>>(`/search/playlist?q=${q(query)}&limit=${max}`);
  return (r.data ?? []).filter((p) => typeof p?.id === 'number' && typeof p?.title === 'string');
}

export async function getPlaylist(id: number): Promise<DzPlaylist | null> {
  try {
    const p = await call<DzPlaylist>(`/playlist/${id}`);
    return typeof p?.id === 'number' && typeof p?.title === 'string' ? p : null;
  } catch {
    return null;
  }
}

export async function playlistTracks(id: number, max = 200): Promise<DzTrack[]> {
  const r = await call<DzList<DzTrack>>(`/playlist/${id}/tracks?limit=${max}`);
  return (r.data ?? []).filter(isValidTrack);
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
