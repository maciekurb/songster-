/**
 * Offline IMDb votes index (public/imdb, built by scripts/build-imdb-index.py from the IMDb
 * non-commercial datasets). Joined to works through Wikidata's IMDb id (P345).
 */
import { traced } from '../services/trace';
import { shardIndex } from './localIndex';

type Row = { v: number; r: number; y: number | null; t: string };
const index = shardIndex<Row>('imdb');

/** Must match shard_of() in scripts/build-imdb-index.py: the last two digits of the id. */
export function imdbShard(tconst: string): string {
  return tconst.replace(/\D/g, '').slice(-2).padStart(2, '0');
}

export const imdbIndex = () => index.manifest();

async function imdbVotesRaw(tconst: string): Promise<{ votes: number; rating: number; year: number | null } | null | undefined> {
  if (!/^tt\d+$/.test(tconst)) return null;
  const r = await index.get(imdbShard(tconst), tconst);
  return r ? { votes: r.v, rating: r.r, year: r.y } : r;
}

export const imdbVotes = (tconst: string): ReturnType<typeof imdbVotesRaw> => traced('imdb-index', 'votes', { tconst }, () => imdbVotesRaw(tconst));
