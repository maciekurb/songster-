import { Cancelled } from '../lib/net';
import { normArtist, normTitle, trackKey } from '../lib/normalize';
import type { Candidate, Entity } from './types';

/** Run `fn` over items with `n` workers. Only cancellation stops the pool; other errors are swallowed per item. */
export async function pool<T>(items: T[], n: number, fn: (x: T, i: number) => Promise<void>, stop?: () => boolean): Promise<void> {
  let i = 0;
  let cancelled: unknown = null;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length && !cancelled && !stop?.()) {
        const at = i++;
        try {
          await fn(items[at], at);
        } catch (e) {
          if (e instanceof Cancelled) cancelled = e;
        }
      }
    }),
  );
  if (cancelled) throw cancelled;
}

/** The first word of a source ("billboard 1985" → "billboard"): sources of one kind count once. */
export function sourceGroup(source: string): string {
  return source.split(/[ :]/)[0];
}

/** Songs keyed by artist + title; a song named by several independent sources gains hits. */
export class SongPool {
  readonly map = new Map<string, Candidate>();

  add(c: Omit<Candidate, 'hits'> & { hits?: number }): boolean {
    if (!c.artist?.trim() || !c.title?.trim()) return false;
    const k = trackKey(c.artist, c.title);
    const prev = this.map.get(k);
    if (prev) {
      if (sourceGroup(prev.source) !== sourceGroup(c.source)) prev.hits++;
      if (!prev.strongYear && c.strongYear) Object.assign(prev, { strongYear: c.strongYear, strongSource: c.strongSource });
      if (c.chartYear && (!prev.chartYear || c.chartYear < prev.chartYear)) prev.chartYear = c.chartYear;
      if (!prev.dz && c.dz) prev.dz = c.dz;
      return false;
    }
    this.map.set(k, { ...c, hits: c.hits ?? 1 });
    return true;
  }

  get size() {
    return this.map.size;
  }

  values(): Candidate[] {
    return [...this.map.values()];
  }
}

/** Entities keyed by normalized title (works) or artist name; merges facts from several sources. */
export class EntityPool {
  readonly map = new Map<string, Entity>();

  static key(kind: Entity['kind'], title: string): string {
    return kind === 'artist' ? normArtist(title) : normTitle(title);
  }

  add(e: Omit<Entity, 'key'>): Entity | null {
    const key = EntityPool.key(e.kind, e.title);
    if (!key) return null;
    const prev = this.map.get(key);
    if (!prev) {
      const fresh = { ...e, key };
      this.map.set(key, fresh);
      return fresh;
    }
    prev.qid ||= e.qid;
    prev.year ??= e.year;
    if (!prev.composers.length) prev.composers = e.composers;
    prev.developers ??= e.developers;
    prev.sitelinks = Math.max(prev.sitelinks, e.sitelinks);
    prev.mbid ??= e.mbid;
    prev.songs.push(...e.songs);
    return prev;
  }

  get size() {
    return this.map.size;
  }

  values(): Entity[] {
    return [...this.map.values()];
  }
}
