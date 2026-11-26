/**
 * ListenBrainz popularity (CC0): listen and listener counts by MusicBrainz id. Some endpoints have
 * started to require a token; on 401 / 403 / 429 the client switches itself off for the session
 * and returns empty results, so it can never break a build.
 */
import { cached } from '../db/schema';
import { rateLimiter } from '../lib/net';
import { traced } from '../services/trace';

const API = 'https://api.listenbrainz.org/1/popularity';
const limit = rateLimiter(300, 1);
const BATCH = 100;

export interface Popularity {
  listens: number;
  listeners: number;
}

let disabled = false;

/** Tests only. */
export function resetListenBrainz() {
  disabled = false;
}

async function post<T>(path: string, body: unknown): Promise<T | null> {
  if (disabled) return null;
  try {
    const res = await limit(() => fetch(`${API}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) }));
    if (res.status === 401 || res.status === 403 || res.status === 429) {
      disabled = true;
      return null;
    }
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

type Row = Record<string, unknown> & { total_listen_count?: number | null; total_user_count?: number | null };

async function popularityOf(kind: 'artist' | 'recording', mbids: string[]): Promise<Map<string, Popularity>> {
  const out = new Map<string, Popularity>();
  const ids = [...new Set(mbids)];
  for (let i = 0; i < ids.length && !disabled; i += BATCH) {
    const chunk = ids.slice(i, i + BATCH);
    const rows = await cached(`lb:${kind}:${chunk.join(',')}`, 7 * 864e5, async () => {
      const r = await post<Row[]>(kind, { [`${kind}_mbids`]: chunk });
      if (!r) throw new Error('unavailable'); // not cached
      return r;
    }).catch(() => [] as Row[]);
    for (const r of rows) {
      const id = String(r[`${kind}_mbid`] ?? '');
      if (id) out.set(id, { listens: r.total_listen_count ?? 0, listeners: r.total_user_count ?? 0 });
    }
  }
  return out;
}

export const artistPopularity = (mbids: string[]): Promise<Map<string, Popularity>> =>
  traced('listenbrainz', 'artist popularity', { count: mbids.length }, () => popularityOf('artist', mbids), { summarize: (m) => ({ found: m.size, disabled }) });

export const recordingPopularity = (mbids: string[]): Promise<Map<string, Popularity>> =>
  traced('listenbrainz', 'recording popularity', { count: mbids.length }, () => popularityOf('recording', mbids), { summarize: (m) => ({ found: m.size, disabled }) });

export interface FreshRelease {
  artist: string;
  title: string;
  year: number | null;
}

/** Keyless CORS fresh releases feed (`/1/explore/fresh-releases/`) for current-year hits. */
async function freshReleasesRaw(days = 14): Promise<FreshRelease[]> {
  if (disabled) return [];
  return cached(`lb:fresh:${days}`, 12 * 3600e3, async () => {
    const res = await limit(() =>
      fetch(`https://api.listenbrainz.org/1/explore/fresh-releases/?days=${days}&sort=release_date&past=true&future=false`, {
        signal: AbortSignal.timeout(12_000),
      }),
    );
    if (res.status === 401 || res.status === 403 || res.status === 429) {
      disabled = true;
      return [];
    }
    if (!res.ok) return [];
    const j = (await res.json()) as {
      payload?: { releases?: { artist_credit_name?: string; release_name?: string; release_date?: string }[] };
    };
    const out: FreshRelease[] = [];
    for (const r of j.payload?.releases ?? []) {
      if (!r.artist_credit_name || !r.release_name) continue;
      const y = r.release_date ? Number(r.release_date.slice(0, 4)) : NaN;
      out.push({ artist: r.artist_credit_name, title: r.release_name, year: Number.isFinite(y) ? y : null });
    }
    return out;
  }).catch(() => []);
}

export const freshReleases = (days = 14): Promise<FreshRelease[]> =>
  traced('listenbrainz', 'fresh releases', { days }, () => freshReleasesRaw(days), {
    summarize: (rows) => ({ count: rows.length }),
  });
