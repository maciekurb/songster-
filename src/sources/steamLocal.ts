/**
 * Offline Steam index (public/steam, built by scripts/build-steam-index.py from SteamSpy):
 * owner estimates and review counts per app. Joined to games through Wikidata's Steam id (P1733).
 */
import { traced } from '../services/trace';
import { shardIndex } from './localIndex';

type Row = { o: number; p: number; n: number; c: number };
const index = shardIndex<Row>('steam');

/** Must match shard_of() in scripts/build-steam-index.py. */
export function steamShard(appid: number): string {
  return String(appid % 100).padStart(2, '0');
}

export const steamIndex = () => index.manifest();

async function steamStatsRaw(appid: number): Promise<{ owners: number; positive: number; negative: number; ccu: number } | null | undefined> {
  const r = await index.get(steamShard(appid), String(appid));
  return r ? { owners: r.o, positive: r.p, negative: r.n, ccu: r.c } : r;
}

export const steamStats = (appid: number): ReturnType<typeof steamStatsRaw> => traced('steam-index', 'owners and reviews', { appid }, () => steamStatsRaw(appid));
