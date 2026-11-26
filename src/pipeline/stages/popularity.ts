import { pageviews } from '../../search/pageviews';
import { findArtist } from '../../sources/deezer';
import { imdbVotes } from '../../sources/imdbLocal';
import { artistPopularity } from '../../sources/listenbrainz';
import { steamStats } from '../../sources/steamLocal';
import { pool } from '../util';
import type { Ctx, Entity } from '../types';

export interface Signal<T> {
  key: string;
  weight: number;
  get: (x: T) => number | null | undefined;
}

/**
 * Popularity as a weighted mean of percentile ranks, so sources with different scales (views,
 * votes, fans) mix fairly. A missing signal is left out of an item's mean instead of counting as 0;
 * items backed by few signals are pulled down a little (coverage factor) so one lucky signal
 * doesn't beat broad evidence.
 */
export function mixScores<T>(items: T[], signals: Signal<T>[]): number[] {
  const totalW = signals.reduce((a, s) => a + s.weight, 0) || 1;
  const pct = signals.map((s) => {
    const vals = items.map((x) => s.get(x)).map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null));
    const present = vals.filter((v): v is number => v !== null).sort((a, b) => a - b);
    return vals.map((v) => {
      if (v === null || !present.length) return null;
      if (present.length === 1) return 1;
      // Average rank of ties, scaled to 0..1.
      const lo = present.findIndex((p) => p >= v);
      let hi = lo;
      while (hi + 1 < present.length && present[hi + 1] === v) hi++;
      return (lo + hi) / 2 / (present.length - 1);
    });
  });
  return items.map((_, i) => {
    let sum = 0, w = 0;
    signals.forEach((s, j) => {
      const p = pct[j][i];
      if (p === null) return;
      sum += p * s.weight;
      w += s.weight;
    });
    if (!w) return 0;
    return (sum / w) * (0.5 + 0.5 * (w / totalW));
  });
}

async function views(e: Entity, lang: string): Promise<number | null> {
  if (!e.wiki) return null;
  const langs = [...new Set([lang, 'en'])].filter((l) => e.wiki![l]);
  if (!langs.length) return null;
  const v = await Promise.all(langs.map((l) => pageviews(e.wiki![l], l).catch(() => null)));
  const ok = v.filter((x): x is number => typeof x === 'number');
  return ok.length ? ok.reduce((a, b) => a + b, 0) : null;
}

/** Step 4: collect popularity signals and score every entity. Mutates `score` / `signals`, returns sorted. */
export async function rankByPopularity(ctx: Ctx, entities: Entity[]): Promise<Entity[]> {
  const { intent, signal } = ctx;
  if (entities.length <= 1) return entities;
  const isWork = intent.mode === 'works' || intent.mode === 'single_work';
  // Rough pre-order so the network budget is spent on the likelier entities.
  const pre = [...entities].sort((a, b) => b.sitelinks + hitsOf(b) * 5 - (a.sitelinks + hitsOf(a) * 5));
  const focus = pre.slice(0, 200);

  await pool(focus, 4, async (e) => {
    if (signal?.aborted) return;
    const s: Record<string, number | null | undefined> = { sitelinks: e.sitelinks || null };
    s.views = await views(e, intent.lang);
    if (isWork) {
      const game = intent.workType === 'video game';
      if (e.imdb && !game) s.imdbVotes = (await imdbVotes(e.imdb).catch(() => undefined))?.votes;
      if (e.steam && game) {
        const st = await steamStats(e.steam).catch(() => undefined);
        s.steamOwners = st?.owners;
        s.steamReviews = st ? st.positive + st.negative : undefined;
      }
    } else {
      if (!e.dzArtistId) {
        const a = await findArtist(e.title).catch(() => null);
        if (a) {
          e.dzArtistId = a.id;
          e.fans = a.nb_fan;
        }
      }
      s.fans = e.fans;
      s.hits = hitsOf(e) || null;
    }
    e.signals = s;
  });
  if (!isWork) {
    const mbids = focus.map((e) => e.mbid).filter((m): m is string => !!m);
    const lb = mbids.length ? await artistPopularity(mbids).catch(() => new Map()) : new Map();
    focus.forEach((e) => e.signals && e.mbid && (e.signals.listens = lb.get(e.mbid)?.listens));
  }

  const game = intent.workType === 'video game';
  const workSignals: Signal<Entity>[] = [
    { key: 'views', weight: 3, get: (e) => e.signals?.views },
    { key: 'sitelinks', weight: 2, get: (e) => e.signals?.sitelinks },
    { key: 'imdbVotes', weight: game ? 0 : 3, get: (e) => e.signals?.imdbVotes },
    { key: 'steamOwners', weight: game ? 2 : 0, get: (e) => e.signals?.steamOwners },
    { key: 'steamReviews', weight: game ? 1 : 0, get: (e) => e.signals?.steamReviews },
  ];
  const artistSignals: Signal<Entity>[] = [
    { key: 'fans', weight: 3, get: (e) => e.signals?.fans },
    { key: 'listens', weight: 2, get: (e) => e.signals?.listens },
    { key: 'sitelinks', weight: 1, get: (e) => e.signals?.sitelinks },
    { key: 'views', weight: 1, get: (e) => e.signals?.views },
    { key: 'hits', weight: 1, get: (e) => e.signals?.hits },
  ];
  const signals = (isWork ? workSignals : artistSignals).filter((s) => s.weight > 0);
  const scores = mixScores(focus, signals);
  focus.forEach((e, i) => (e.score = scores[i]));
  const rest = pre.slice(200);
  rest.forEach((e) => (e.score = -1));
  const ranked = [...focus.sort((a, b) => (b.score ?? 0) - (a.score ?? 0)), ...rest];
  ctx.tracer.decision('popularity ranking', {
    source: 'app',
    input: { signals: signals.map((s) => `${s.key}×${s.weight}`) },
    output: ranked.slice(0, 60).map((e, i) => `${i + 1}. ${e.title}${e.year ? ` (${e.year})` : ''} — ${(e.score ?? 0).toFixed(2)} ${fmtSignals(e.signals)}`),
  });
  return ranked;
}

const hitsOf = (e: Entity) => e.songs.reduce((a, s) => a + s.hits, 0);

function fmtSignals(s?: Record<string, number | null | undefined>): string {
  if (!s) return '';
  return Object.entries(s)
    .filter(([, v]) => typeof v === 'number')
    .map(([k, v]) => `${k}=${v}`)
    .join(' ');
}
